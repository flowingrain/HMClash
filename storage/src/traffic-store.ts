/** 流量历史账本端口（纯 TS 端口定义；RDB 实现在 entry 层）。 */

import type {
  HostSource,
  TrafficAction,
  TrafficAggregateBucket,
  TrafficConnectionRecord,
} from '@hmclash/clash-core';

export const DEFAULT_TRAFFIC_RETENTION_DAYS = 30;
export const MIN_TRAFFIC_RETENTION_DAYS = 1;
export const MAX_TRAFFIC_RETENTION_DAYS = 365;

export interface TrafficLedgerBatch {
  readonly sessionId: string;
  /** 该批次对应的内核采集快照游标；<= 已写入游标时整批跳过（幂等）。 */
  readonly cursor: number;
  readonly startedAt: number;
  readonly endedAt?: number;
  /** 本批次增量汇总（实际流量与 blocked 分开）。 */
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
  readonly buckets: readonly TrafficAggregateBucket[];
  readonly connections: readonly TrafficConnectionRecord[];
  /** 批次写入时间（毫秒）。 */
  readonly timestamp: number;
}

export interface TrafficSessionRow {
  readonly sessionId: string;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
  readonly lastCursor: number;
  readonly updatedAt: number;
}

export interface TrafficRange {
  readonly fromMs?: number;
  readonly toMs?: number;
}

export interface TrafficCategoryTotal {
  readonly category: string;
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
}

export interface TrafficNodeTotal {
  readonly node: string;
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
}

export interface TrafficTargetTotal {
  readonly target: string;
  readonly targetSource: HostSource;
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
}

export interface TrafficHourTotal {
  readonly hourStart: number;
  readonly day: string;
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
}

export interface TrafficDayTotal {
  readonly day: string;
  readonly upload: number;
  readonly download: number;
  readonly blockedUpload: number;
  readonly blockedDownload: number;
}

export interface TrafficLedgerSnapshot {
  readonly categories: readonly TrafficCategoryTotal[];
  readonly nodes: readonly TrafficNodeTotal[];
  readonly targets: readonly TrafficTargetTotal[];
  readonly hourly: readonly TrafficHourTotal[];
  readonly daily: readonly TrafficDayTotal[];
  readonly sessions: readonly TrafficSessionRow[];
}

export interface TrafficLedgerTotals {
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

/** 由同一账本快照计算标签汇总；总流量仅含 proxy+direct，拒绝/blocked 单列。 */
export function summarizeTrafficLedger(snapshot: TrafficLedgerSnapshot): TrafficLedgerTotals {
  let proxyUpload = 0;
  let proxyDownload = 0;
  let directUpload = 0;
  let directDownload = 0;
  let blockedUpload = 0;
  let blockedDownload = 0;
  for (const row of snapshot.categories) {
    if (row.category === 'proxy') {
      proxyUpload += row.upload;
      proxyDownload += row.download;
    } else if (row.category === 'direct') {
      directUpload += row.upload;
      directDownload += row.download;
    } else if (row.category === 'reject' || row.category === 'blocked') {
      blockedUpload += row.blockedUpload + row.upload;
      blockedDownload += row.blockedDownload + row.download;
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

export interface TrafficLedgerPort {
  ensureSchema(): Promise<void>;
  /** 幂等批量写入：同 session 下 cursor 不大于已写入值则跳过。 */
  writeBatch(batch: TrafficLedgerBatch): Promise<void>;
  querySnapshot(range?: TrafficRange): Promise<TrafficLedgerSnapshot>;
  listConnections(limit?: number): Promise<TrafficConnectionRecord[]>;
  markSessionEnded(sessionId: string, endedAt: number): Promise<void>;
  prune(cutoffMs: number): Promise<number>;
  clearAll(): Promise<void>;
  getRetentionDays(): Promise<number>;
  setRetentionDays(days: number): Promise<void>;
}

export function clampRetentionDays(days: number): number {
  if (!Number.isFinite(days)) return DEFAULT_TRAFFIC_RETENTION_DAYS;
  const rounded = Math.trunc(days);
  if (rounded < MIN_TRAFFIC_RETENTION_DAYS) return MIN_TRAFFIC_RETENTION_DAYS;
  if (rounded > MAX_TRAFFIC_RETENTION_DAYS) return MAX_TRAFFIC_RETENTION_DAYS;
  return rounded;
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

interface StoredConnection {
  record: TrafficConnectionRecord;
  updatedAt: number;
}

function connectionKey(sessionId: string, connectionId: string): string {
  return `${sessionId}\u0000${connectionId}`;
}

function addTotals(
  base: { upload: number; download: number; blockedUpload: number; blockedDownload: number },
  add: { upload: number; download: number; blockedUpload: number; blockedDownload: number },
): { upload: number; download: number; blockedUpload: number; blockedDownload: number } {
  return {
    upload: base.upload + add.upload,
    download: base.download + add.download,
    blockedUpload: base.blockedUpload + add.blockedUpload,
    blockedDownload: base.blockedDownload + add.blockedDownload,
  };
}

interface BucketAccumulator {
  hourStart: number;
  day: string;
  category: string;
  node: string;
  target: string;
  targetSource: HostSource;
  upload: number;
  download: number;
  blockedUpload: number;
  blockedDownload: number;
}

function bucketKey(bucket: {
  hourStart: number;
  day: string;
  category: string;
  node: string;
  target: string;
  targetSource: string;
}): string {
  return [
    String(bucket.hourStart),
    bucket.day,
    bucket.category,
    bucket.node,
    bucket.target,
    bucket.targetSource,
  ].join('\u0000');
}

/** 纯内存实现，用于纯 TS 单测与本地验证；RDB 实现位于 entry 层。 */
export class MemoryTrafficLedger implements TrafficLedgerPort {
  private readonly sessions = new Map<string, TrafficSessionRow>();
  private readonly hourly = new Map<string, BucketAccumulator>();
  private readonly daily = new Map<string, BucketAccumulator>();
  private readonly connections = new Map<string, StoredConnection>();
  private retentionDays = DEFAULT_TRAFFIC_RETENTION_DAYS;
  private connected = false;

  async ensureSchema(): Promise<void> {
    this.connected = true;
  }

  async writeBatch(batch: TrafficLedgerBatch): Promise<void> {
    this.connected = true;
    const existing = this.sessions.get(batch.sessionId);
    if (existing !== undefined && batch.cursor <= existing.lastCursor) return;
    const session: TrafficSessionRow = {
      sessionId: batch.sessionId,
      startedAt: existing !== undefined ? Math.min(existing.startedAt, batch.startedAt) : batch.startedAt,
      endedAt: batch.endedAt ?? existing?.endedAt,
      upload: (existing?.upload ?? 0) + batch.upload,
      download: (existing?.download ?? 0) + batch.download,
      blockedUpload: (existing?.blockedUpload ?? 0) + batch.blockedUpload,
      blockedDownload: (existing?.blockedDownload ?? 0) + batch.blockedDownload,
      lastCursor: batch.cursor,
      updatedAt: batch.timestamp,
    };
    this.sessions.set(batch.sessionId, session);
    for (const bucket of batch.buckets) {
      this.mergeBucket(this.hourly, bucket, true);
      this.mergeBucket(this.daily, bucket, false);
    }
    for (const record of batch.connections) {
      this.connections.set(connectionKey(record.sessionId, record.connectionId), {
        record: record,
        updatedAt: batch.timestamp,
      });
    }
  }

  private mergeBucket(
    target: Map<string, BucketAccumulator>,
    bucket: TrafficAggregateBucket,
    hourly: boolean,
  ): void {
    const key = hourly
      ? bucketKey(bucket)
      : [bucket.day, bucket.category, bucket.node, bucket.target, bucket.targetSource].join('\u0000');
    const existing = target.get(key);
    if (existing === undefined) {
      target.set(key, {
        hourStart: bucket.hourStart,
        day: bucket.day,
        category: bucket.category,
        node: bucket.node,
        target: bucket.target,
        targetSource: bucket.targetSource,
        upload: bucket.upload,
        download: bucket.download,
        blockedUpload: bucket.blockedUpload,
        blockedDownload: bucket.blockedDownload,
      });
      return;
    }
    const summed = addTotals(existing, bucket);
    existing.upload = summed.upload;
    existing.download = summed.download;
    existing.blockedUpload = summed.blockedUpload;
    existing.blockedDownload = summed.blockedDownload;
  }

  async querySnapshot(range: TrafficRange = {}): Promise<TrafficLedgerSnapshot> {
    const fromDay = range.fromMs !== undefined ? utcDay(range.fromMs) : '';
    const toDay = range.toMs !== undefined ? utcDay(range.toMs) : '';
    const buckets: BucketAccumulator[] = [];
    for (const bucket of this.hourly.values()) {
      if (range.fromMs !== undefined && bucket.hourStart < range.fromMs) continue;
      if (range.toMs !== undefined && bucket.hourStart > range.toMs) continue;
      buckets.push(bucket);
    }
    const categoryMap = new Map<string, TrafficCategoryTotal>();
    const nodeMap = new Map<string, TrafficNodeTotal>();
    const targetMap = new Map<string, TrafficTargetTotal>();
    const hourMap = new Map<number, TrafficHourTotal>();
    for (const bucket of buckets) {
      const category = categoryMap.get(bucket.category);
      categoryMap.set(bucket.category, {
        category: bucket.category,
        ...addTotals(
          category ?? { upload: 0, download: 0, blockedUpload: 0, blockedDownload: 0 },
          bucket,
        ),
      });
      const node = nodeMap.get(bucket.node);
      nodeMap.set(bucket.node, {
        node: bucket.node,
        ...addTotals(node ?? { upload: 0, download: 0, blockedUpload: 0, blockedDownload: 0 }, bucket),
      });
      const targetKey = `${bucket.target}\u0000${bucket.targetSource}`;
      const target = targetMap.get(targetKey);
      targetMap.set(targetKey, {
        target: bucket.target,
        targetSource: bucket.targetSource,
        ...addTotals(
          target ?? { upload: 0, download: 0, blockedUpload: 0, blockedDownload: 0 },
          bucket,
        ),
      });
      const hour = hourMap.get(bucket.hourStart);
      hourMap.set(bucket.hourStart, {
        hourStart: bucket.hourStart,
        day: bucket.day,
        ...addTotals(hour ?? { upload: 0, download: 0, blockedUpload: 0, blockedDownload: 0 }, bucket),
      });
    }
    const dayMap = new Map<string, TrafficDayTotal>();
    for (const bucket of this.daily.values()) {
      if (fromDay.length > 0 && bucket.day < fromDay) continue;
      if (toDay.length > 0 && bucket.day > toDay) continue;
      const day = dayMap.get(bucket.day);
      dayMap.set(bucket.day, {
        day: bucket.day,
        ...addTotals(day ?? { upload: 0, download: 0, blockedUpload: 0, blockedDownload: 0 }, bucket),
      });
    }
    const sortByTraffic = <T extends { upload: number; download: number }>(items: T[]): T[] =>
      items.sort((a, b) => b.upload + b.download - (a.upload + a.download));
    return {
      categories: sortByTraffic([...categoryMap.values()]),
      nodes: sortByTraffic([...nodeMap.values()]),
      targets: sortByTraffic([...targetMap.values()]),
      hourly: [...hourMap.values()].sort((a, b) => a.hourStart - b.hourStart),
      daily: [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
      sessions: [...this.sessions.values()].sort((a, b) => b.startedAt - a.startedAt),
    };
  }

  async listConnections(limit: number = 200): Promise<TrafficConnectionRecord[]> {
    const entries = [...this.connections.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    const max = Math.max(0, Math.trunc(limit));
    return entries.slice(0, max).map((entry) => entry.record);
  }

  async markSessionEnded(sessionId: string, endedAt: number): Promise<void> {
    const existing = this.sessions.get(sessionId);
    if (existing === undefined) return;
    this.sessions.set(sessionId, {
      ...existing,
      endedAt: endedAt,
      updatedAt: Math.max(existing.updatedAt, endedAt),
    });
  }

  async prune(cutoffMs: number): Promise<number> {
    let removed = 0;
    const cutoffDay = utcDay(cutoffMs);
    for (const [key, bucket] of [...this.hourly.entries()]) {
      if (bucket.hourStart < cutoffMs) {
        this.hourly.delete(key);
        removed += 1;
      }
    }
    for (const [key, bucket] of [...this.daily.entries()]) {
      if (bucket.day < cutoffDay) {
        this.daily.delete(key);
        removed += 1;
      }
    }
    for (const [key, entry] of [...this.connections.entries()]) {
      if (entry.updatedAt < cutoffMs) {
        this.connections.delete(key);
        removed += 1;
      }
    }
    for (const [key, session] of [...this.sessions.entries()]) {
      if (session.endedAt !== undefined && session.updatedAt < cutoffMs) {
        this.sessions.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  async clearAll(): Promise<void> {
    this.sessions.clear();
    this.hourly.clear();
    this.daily.clear();
    this.connections.clear();
  }

  async getRetentionDays(): Promise<number> {
    return this.retentionDays;
  }

  async setRetentionDays(days: number): Promise<void> {
    this.retentionDays = clampRetentionDays(days);
  }
}

export type { HostSource, TrafficAction };
