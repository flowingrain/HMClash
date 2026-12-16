//! 内核侧连接流量采集器。
//!
//! 每 100 ms 采样一次 meow-rs `Statistics` 的活动连接与最近关闭记录，
//! 维护自己的连接表与单调游标；活动连接实时读取累计字节，连接关闭后保留
//! 最终值，不依赖 `hmclash_kernel_connections` 的 50/256 截断摘要。

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use meow_common::{ConnType, Metadata};
use meow_tunnel::statistics::{ConnectionDetail, ConnectionInfo};

use crate::diagnostics;

/// 单会话保留的已关闭连接上限；活动连接不计入该上限。
pub const MAX_CLOSED_RECORDS: usize = 4096;

static SESSION_SEQ: AtomicU64 = AtomicU64::new(0);

fn next_session_id() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{:x}-{:x}", millis, seq)
}

fn is_ip_literal(host: &str) -> bool {
    host.parse::<IpAddr>().is_ok()
}

fn host_source(metadata: &Metadata) -> &'static str {
    let host = metadata.host.as_str();
    if host.is_empty() || is_ip_literal(host) {
        return "ip";
    }
    if !metadata.sniff_host.is_empty() {
        let a = host.trim_end_matches('.');
        let b = metadata.sniff_host.trim_end_matches('.');
        if a == b {
            return "sni";
        }
    }
    if matches!(metadata.conn_type, ConnType::Http | ConnType::Https) {
        return "http_host";
    }
    "dns"
}

fn authority_of(metadata: &Metadata) -> String {
    let host = metadata.host.as_str();
    if !host.is_empty() && !is_ip_literal(host) {
        return format!("{}:{}", host, metadata.dst_port);
    }
    if let Some(ip) = metadata.dst_ip {
        return format!("{ip}:{}", metadata.dst_port);
    }
    if !host.is_empty() {
        return format!("{}:{}", host, metadata.dst_port);
    }
    String::new()
}

fn action_of(leaf: &str) -> &'static str {
    let upper = leaf.to_ascii_uppercase();
    if upper.starts_with("REJECT") {
        "reject"
    } else if upper.is_empty() || matches!(upper.as_str(), "DIRECT" | "COMPATIBLE" | "PASS") {
        "direct"
    } else {
        "proxy"
    }
}

#[derive(Clone, PartialEq, Eq)]
struct RecordView {
    closed: bool,
    network: String,
    authority: String,
    host: String,
    host_source: String,
    dst_ip: String,
    dst_port: u16,
    leaf: String,
    action: String,
    blocked: bool,
    rule: String,
    rule_payload: String,
    chains: Vec<String>,
    start: String,
    end: Option<String>,
    upload: u64,
    download: u64,
    notes: serde_json::Value,
}

impl RecordView {
    fn from_info(info: &ConnectionInfo, closed: bool, end: Option<String>) -> Self {
        let metadata = &info.metadata;
        let chains: Vec<String> = info.chains.iter().map(|name| name.to_string()).collect();
        let leaf = chains.first().cloned().unwrap_or_default();
        let action = action_of(&leaf).to_string();
        let blocked = action == "reject";
        let upload = u64::try_from(info.counters.upload_bytes()).unwrap_or(0);
        let download = u64::try_from(info.counters.download_bytes()).unwrap_or(0);
        let notes = match info.counters.notes() {
            Some(notes) => {
                serde_json::to_value(notes).unwrap_or_else(|_| serde_json::Value::Array(Vec::new()))
            }
            None => serde_json::Value::Array(Vec::new()),
        };
        Self {
            closed,
            network: metadata.network.to_string(),
            authority: authority_of(metadata),
            host: metadata.host.to_string(),
            host_source: host_source(metadata).to_string(),
            dst_ip: metadata
                .dst_ip
                .map(|ip| ip.to_string())
                .unwrap_or_default(),
            dst_port: metadata.dst_port,
            leaf,
            action,
            blocked,
            rule: info.rule.to_string(),
            rule_payload: info.rule_payload.to_string(),
            chains,
            start: info.start.to_string(),
            end,
            upload,
            download,
            notes: notes,
        }
    }
}

struct RecordState {
    info: ConnectionInfo,
    view: RecordView,
    cursor: u64,
}

pub struct TrafficCollector {
    session_id: String,
    next_cursor: u64,
    records: HashMap<String, RecordState>,
}

impl TrafficCollector {
    pub fn new() -> Self {
        Self {
            session_id: next_session_id(),
            next_cursor: 0,
            records: HashMap::new(),
        }
    }

    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    fn bump(&mut self) -> u64 {
        self.next_cursor = self.next_cursor.saturating_add(1);
        self.next_cursor
    }

    fn touch(&mut self, info: ConnectionInfo, closed: bool, end: Option<String>) {
        let key = info.id.to_string();
        let view = RecordView::from_info(&info, closed, end);
        if let Some(existing) = self.records.get_mut(&key) {
            if existing.view != view {
                let cursor = self.next_cursor.saturating_add(1);
                self.next_cursor = cursor;
                existing.view = view;
                existing.cursor = cursor;
            }
            existing.info = info;
            return;
        }
        let cursor = self.bump();
        self.records.insert(
            key,
            RecordState {
                info,
                view,
                cursor,
            },
        );
    }

    /// 合并一次采样：活动连接、最近关闭记录与上一轮追踪到的活动连接。
    pub fn observe(&mut self, active: Vec<ConnectionInfo>, closed: Vec<ConnectionDetail>) {
        let mut active_ids: HashSet<String> = HashSet::new();
        for info in active {
            active_ids.insert(info.id.to_string());
            self.touch(info, false, None);
        }
        for detail in closed {
            let end = detail.end.as_ref().map(|value| value.to_string());
            self.touch(detail.info, true, end);
        }
        // 上一轮还在追踪、这一轮已不在活动表：标记关闭并保留累计值。
        let disappeared: Vec<String> = self
            .records
            .iter()
            .filter(|(key, record)| !record.view.closed && !active_ids.contains(*key))
            .map(|(key, _)| key.clone())
            .collect();
        for key in disappeared {
            if let Some(record) = self.records.get_mut(&key) {
                let mut view = record.view.clone();
                view.closed = true;
                if view != record.view {
                    let cursor = self.next_cursor.saturating_add(1);
                    self.next_cursor = cursor;
                    record.view = view;
                    record.cursor = cursor;
                }
            }
        }
        // 已关闭连接在采样后仍可能有最后几次字节累加；读共享计数器补记。
        let mut updates: Vec<(String, u64, u64)> = Vec::new();
        for (key, record) in &self.records {
            let upload = u64::try_from(record.info.counters.upload_bytes()).unwrap_or(0);
            let download = u64::try_from(record.info.counters.download_bytes()).unwrap_or(0);
            if upload != record.view.upload || download != record.view.download {
                updates.push((key.clone(), upload, download));
            }
        }
        for (key, upload, download) in updates {
            if let Some(record) = self.records.get_mut(&key) {
                if record.view.upload != upload || record.view.download != download {
                    let cursor = self.next_cursor.saturating_add(1);
                    self.next_cursor = cursor;
                    record.view.upload = upload;
                    record.view.download = download;
                    record.cursor = cursor;
                }
            }
        }
        self.evict_closed();
    }

    fn evict_closed(&mut self) {
        let closed_count = self.records.values().filter(|r| r.view.closed).count();
        if closed_count <= MAX_CLOSED_RECORDS {
            return;
        }
        let mut closed_keys: Vec<(u64, String)> = self
            .records
            .iter()
            .filter(|(_, record)| record.view.closed)
            .map(|(key, record)| (record.cursor, key.clone()))
            .collect();
        closed_keys.sort_by_key(|(cursor, _)| *cursor);
        let remove_count = closed_count - MAX_CLOSED_RECORDS;
        for (_, key) in closed_keys.into_iter().take(remove_count) {
            self.records.remove(&key);
        }
    }

    /// 返回 `cursor > after_cursor` 的记录（按 cursor 升序），附带当前最新游标。
    pub fn snapshot_json(&self, after_cursor: u64) -> String {
        let mut selected: Vec<&RecordState> = self
            .records
            .values()
            .filter(|record| record.cursor > after_cursor)
            .collect();
        selected.sort_by_key(|record| record.cursor);
        let records: Vec<serde_json::Value> = selected
            .into_iter()
            .map(|record| {
                let view = &record.view;
                serde_json::json!({
                    "sessionId": self.session_id,
                    "connectionId": record.info.id.to_string(),
                    "cursor": record.cursor,
                    "closed": view.closed,
                    "network": view.network,
                    "authority": view.authority,
                    "host": view.host,
                    "hostSource": view.host_source,
                    "dstIp": view.dst_ip,
                    "dstPort": view.dst_port,
                    "leaf": view.leaf,
                    "action": view.action,
                    "blocked": view.blocked,
                    "rule": view.rule,
                    "rulePayload": view.rule_payload,
                    "chains": view.chains,
                    "start": view.start,
                    "end": view.end,
                    "upload": view.upload,
                    "download": view.download,
                    "notes": view.notes,
                })
            })
            .collect();
        serde_json::json!({
            "sessionId": self.session_id,
            "cursor": self.next_cursor,
            "records": records,
            "logs": diagnostics::snapshot_json(),
        })
        .to_string()
    }
}

impl Default for TrafficCollector {
    fn default() -> Self {
        Self::new()
    }
}
