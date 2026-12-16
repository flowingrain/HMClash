/** 流量统计引擎（纯 TS）：把内核增量采集转换为幂等、可聚合的统计结果。 */

import type {
  HostSource,
  TrafficAction,
  TrafficCollectionSnapshot,
  TrafficConnectionRecord,
} from './traffic';

export type TrafficCategory = 'proxy' | 'direct' | 'reject' | 'blocked';

export interface TrafficDelta {
  readonly sessionId: string;
  readonly connectionId: string;
  readonly cursor: number;
  readonly action: TrafficAction;
  /** action=reject 记账为 blocked；proxy/direct 记账为对应类别。 */
  readonly category: TrafficCategory;
  readonly network: string;
  readonly node: string;
  readonly target: string;
  readonly targetSource: HostSource;
  readonly host: string;
  readonly authority: string;
  readonly rule: string;
  readonly rulePayload: string;
  readonly chains: readonly string[];
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
  readonly closed: boolean;
  readonly timestamp: number;
}

export interface TrafficTotals {
  readonly totalUpload: number;
  readonly totalDownload: number;
  readonly proxyUpload: number;
  readonly proxyDownload: number;
  readonly directUpload: number;
  readonly directDownload: number;
  readonly rejectUpload: number;
  readonly rejectDownload: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
}

export interface TrafficAggregateBucket {
  readonly hourStart: number;
  readonly day: string;
  readonly category: TrafficCategory;
  readonly node: string;
  readonly target: string;
  readonly targetSource: HostSource;
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
}

export interface TrafficTarget {
  readonly name: string;
  readonly kind: 'domain' | 'ip';
  readonly source: HostSource;
}

interface ConnectionState {
  readonly sessionId: string;
  readonly connectionId: string;
  cursor: number;
  upload: number;
  download: number;
  closed: boolean;
  record: TrafficConnectionRecord;
}

function isIpLiteral(value: string): boolean {
  const trimmed = value.trim();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(trimmed)) return true;
  return trimmed.includes(':') && /^[0-9a-fA-F:]+$/.test(trimmed);
}

function safeBytes(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.trunc(value);
}

/** 目标归一化：有可靠域名时用域名，否则保留 IP 并标明来源，不把 IP 冒充网站。 */
export function resolveTrafficTarget(record: {
  host: string;
  hostSource: HostSource;
  dstIp: string;
  authority: string;
}): TrafficTarget {
  const host = record.host.trim();
  if (record.hostSource !== 'ip' && host.length > 0 && !isIpLiteral(host)) {
    return { name: host, kind: 'domain', source: record.hostSource };
  }
  const dstIp = record.dstIp.trim();
  if (dstIp.length > 0) return { name: dstIp, kind: 'ip', source: 'ip' };
  if (host.length > 0) return { name: host, kind: 'ip', source: 'ip' };
  const authority = record.authority.trim();
  if (authority.length > 0) return { name: authority, kind: 'ip', source: 'ip' };
  return { name: '未知目标', kind: 'ip', source: 'ip' };
}

function sessionKey(sessionId: string, connectionId: string): string {
  return `${sessionId}\u0000${connectionId}`;
}

function dayOf(timestamp: number): string {
  const ms = Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : 0;
  return new Date(ms).toISOString().slice(0, 10);
}

function hourOf(timestamp: number): number {
  const ms = Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : 0;
  return Math.floor(ms / 3_600_000) * 3_600_000;
}

/**
 * 增量账本状态机：
 * - 同一连接按 cursor 递增处理，重复快照与旧游标重放不重复记账；
 * - `delta = B_t - B_{t-1}`，累计值回退视为计数器重置（从 0 重新计）；
 * - 新会话（VPN 重启）按 (session_id, connection_id) 独立记账。
 */
export class TrafficStatsEngine {
  private readonly states = new Map<string, ConnectionState>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  processSnapshot(snapshot: TrafficCollectionSnapshot): TrafficDelta[] {
    const deltas: TrafficDelta[] = [];
    const timestamp = this.now();
    for (const record of snapshot.records) {
      const delta = this.processRecord(record, timestamp);
      if (delta !== null) deltas.push(delta);
    }
    return deltas;
  }

  private processRecord(record: TrafficConnectionRecord, timestamp: number): TrafficDelta | null {
    const sessionId = record.sessionId.trim();
    const connectionId = record.connectionId.trim();
    if (sessionId.length === 0 || connectionId.length === 0) return null;
    const key = sessionKey(sessionId, connectionId);
    const previous = this.states.get(key);
    const cursor = safeBytes(record.cursor);
    const currentUpload = safeBytes(record.upload);
    const currentDownload = safeBytes(record.download);

    if (previous !== undefined) {
      if (cursor <= previous.cursor) return null;
      const uploadDelta =
        currentUpload >= previous.upload ? currentUpload - previous.upload : currentUpload;
      const downloadDelta =
        currentDownload >= previous.download
          ? currentDownload - previous.download
          : currentDownload;
      previous.cursor = cursor;
      previous.upload = currentUpload;
      previous.download = currentDownload;
      previous.closed = record.closed;
      previous.record = record;
      return this.buildDelta(record, uploadDelta, downloadDelta, timestamp);
    }

    this.states.set(key, {
      sessionId: sessionId,
      connectionId: connectionId,
      cursor: cursor,
      upload: currentUpload,
      download: currentDownload,
      closed: record.closed,
      record: record,
    });
    return this.buildDelta(record, currentUpload, currentDownload, timestamp);
  }

  private buildDelta(
    record: TrafficConnectionRecord,
    uploadDelta: number,
    downloadDelta: number,
    timestamp: number,
  ): TrafficDelta | null {
    if (uploadDelta === 0 && downloadDelta === 0) return null;
    const target = resolveTrafficTarget(record);
    const node =
      record.leaf.length > 0
        ? record.leaf
        : record.action === 'direct'
          ? 'DIRECT'
          : record.action === 'reject'
            ? 'REJECT'
            : '未知节点';
    const reject = record.action === 'reject' || record.blocked;
    const category: TrafficCategory = reject
      ? 'blocked'
      : record.action === 'direct'
        ? 'direct'
        : 'proxy';
    return {
      sessionId: record.sessionId,
      connectionId: record.connectionId,
      cursor: record.cursor,
      action: record.action,
      category: category,
      network: record.network,
      node: node,
      target: target.name,
      targetSource: target.source,
      host: record.host,
      authority: record.authority,
      rule: record.rule,
      rulePayload: record.rulePayload,
      chains: record.chains,
      upload: reject ? 0 : uploadDelta,
      download: reject ? 0 : downloadDelta,
      blockedUpload: reject ? uploadDelta : 0,
      blockedDownload: reject ? downloadDelta : 0,
      closed: record.closed,
      timestamp: timestamp,
    };
  }

  /** 当前追踪到的连接最新累计快照（含已关闭连接）。 */
  connections(): TrafficConnectionRecord[] {
    const result: TrafficConnectionRecord[] = [];
    for (const state of this.states.values()) result.push(state.record);
    return result;
  }

  /** 仅返回仍活动的连接。 */
  activeConnections(): TrafficConnectionRecord[] {
    const result: TrafficConnectionRecord[] = [];
    for (const state of this.states.values()) {
      if (!state.closed) result.push(state.record);
    }
    return result;
  }

  /** 清空内存状态（不影响已写入账本的聚合数据）。 */
  reset(): void {
    this.states.clear();
  }
}

/** 按 (小时, 日, 类别, 节点, 目标, 来源) 聚合增量；同输入重复聚合结果一致。 */
export function aggregateTrafficDeltas(
  deltas: readonly TrafficDelta[],
): TrafficAggregateBucket[] {
  const buckets = new Map<string, TrafficAggregateBucket>();
  for (const delta of deltas) {
    const hourStart = hourOf(delta.timestamp);
    const day = dayOf(delta.timestamp);
    const key = [
      String(hourStart),
      day,
      delta.category,
      delta.node,
      delta.target,
      delta.targetSource,
    ].join('\u0000');
    const existing = buckets.get(key);
    if (existing === undefined) {
      buckets.set(key, {
        hourStart: hourStart,
        day: day,
        category: delta.category,
        node: delta.node,
        target: delta.target,
        targetSource: delta.targetSource,
        upload: delta.upload,
        download: delta.download,
        blockedUpload: delta.blockedUpload,
        blockedDownload: delta.blockedDownload,
      });
    } else {
      buckets.set(key, {
        hourStart: existing.hourStart,
        day: existing.day,
        category: existing.category,
        node: existing.node,
        target: existing.target,
        targetSource: existing.targetSource,
        upload: existing.upload + delta.upload,
        download: existing.download + delta.download,
        blockedUpload: existing.blockedUpload + delta.blockedUpload,
        blockedDownload: existing.blockedDownload + delta.blockedDownload,
      });
    }
  }
  return [...buckets.values()];
}

/** 汇总流量分类；总流量只计实际传输（proxy + direct），拒绝/blocked 单列。 */
export function summarizeTrafficDeltas(deltas: readonly TrafficDelta[]): TrafficTotals {
  let proxyUpload = 0;
  let proxyDownload = 0;
  let directUpload = 0;
  let directDownload = 0;
  let blockedUpload = 0;
  let blockedDownload = 0;
  for (const delta of deltas) {
    if (delta.category === 'proxy') {
      proxyUpload += delta.upload;
      proxyDownload += delta.download;
    } else if (delta.category === 'direct') {
      directUpload += delta.upload;
      directDownload += delta.download;
    } else {
      blockedUpload += delta.blockedUpload + delta.upload;
      blockedDownload += delta.blockedDownload + delta.download;
    }
  }
  return {
    totalUpload: proxyUpload + directUpload,
    totalDownload: proxyDownload + directDownload,
    proxyUpload: proxyUpload,
    proxyDownload: proxyDownload,
    directUpload: directUpload,
    directDownload: directDownload,
    rejectUpload: blockedUpload,
    rejectDownload: blockedDownload,
    blockedUpload: blockedUpload,
    blockedDownload: blockedDownload,
  };
}
