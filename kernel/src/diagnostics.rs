//! 内核诊断日志：把 tracing 事件写入内存环形缓冲，供 C ABI 快照读取。

use std::collections::VecDeque;
use std::fmt;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use tracing::field::{Field, Visit};
use tracing::span::{Attributes, Id, Record};
use tracing::{Event, Metadata, Subscriber};

const MAX_LOG_ENTRIES: usize = 256;

#[derive(Clone)]
pub struct LogEntry {
    pub seq: u64,
    pub at_ms: u64,
    pub level: String,
    pub target: String,
    pub message: String,
}

#[derive(Default)]
pub struct DiagnosticLog {
    entries: VecDeque<LogEntry>,
    next_seq: u64,
}

impl DiagnosticLog {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }

    fn push(&mut self, entry: LogEntry) {
        self.next_seq = self.next_seq.saturating_add(1);
        let mut entry = entry;
        entry.seq = self.next_seq;
        if self.entries.len() == MAX_LOG_ENTRIES {
            self.entries.pop_front();
        }
        self.entries.push_back(entry);
    }

    pub fn snapshot_json(&self) -> serde_json::Value {
        let entries: Vec<serde_json::Value> = self
            .entries
            .iter()
            .map(|entry| {
                serde_json::json!({
                    "seq": entry.seq,
                    "at": entry.at_ms,
                    "level": entry.level,
                    "target": entry.target,
                    "message": entry.message,
                })
            })
            .collect();
        serde_json::json!({
            "seq": self.next_seq,
            "entries": entries,
        })
    }
}

static LOG: OnceLock<Arc<Mutex<DiagnosticLog>>> = OnceLock::new();

pub fn log_buffer() -> Arc<Mutex<DiagnosticLog>> {
    LOG.get_or_init(|| Arc::new(Mutex::new(DiagnosticLog::new())))
        .clone()
}

pub fn clear_logs() {
    if let Ok(mut guard) = log_buffer().lock() {
        guard.clear();
    }
}

pub fn snapshot_json() -> serde_json::Value {
    match log_buffer().lock() {
        Ok(guard) => guard.snapshot_json(),
        Err(_) => serde_json::json!({ "seq": 0, "entries": [] }),
    }
}

#[derive(Default)]
struct MessageVisitor {
    message: String,
}

impl Visit for MessageVisitor {
    fn record_debug(&mut self, field: &Field, value: &dyn fmt::Debug) {
        if field.name() == "message" {
            self.message = format!("{value:?}");
        }
    }

    fn record_str(&mut self, field: &Field, value: &str) {
        if field.name() == "message" {
            self.message = value.to_string();
        }
    }
}

#[derive(Clone)]
pub struct LogSubscriber {
    logs: Arc<Mutex<DiagnosticLog>>,
}

impl LogSubscriber {
    pub fn new(logs: Arc<Mutex<DiagnosticLog>>) -> Self {
        Self { logs: logs }
    }
}

impl Subscriber for LogSubscriber {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        matches!(
            *metadata.level(),
            tracing::Level::ERROR
                | tracing::Level::WARN
                | tracing::Level::INFO
                | tracing::Level::DEBUG
        )
    }

    fn new_span(&self, _attrs: &Attributes<'_>) -> Id {
        Id::from_u64(1)
    }

    fn record(&self, _span: &Id, _values: &Record<'_>) {}

    fn record_follows_from(&self, _span: &Id, _follows: &Id) {}

    fn event(&self, event: &Event<'_>) {
        let mut visitor = MessageVisitor::default();
        event.record(&mut visitor);
        let metadata = event.metadata();
        let at_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if let Ok(mut guard) = self.logs.lock() {
            guard.push(LogEntry {
                seq: 0,
                at_ms: at_ms,
                level: metadata.level().to_string(),
                target: metadata.target().to_string(),
                message: visitor.message,
            });
        }
    }

    fn enter(&self, _span: &Id) {}

    fn exit(&self, _span: &Id) {}
}
