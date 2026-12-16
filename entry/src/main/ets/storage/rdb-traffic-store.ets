import { common } from '@kit.AbilityKit';
import { relationalStore } from '@kit.ArkData';
import type {
  HostSource,
  TrafficAction,
  TrafficAggregateBucket,
  TrafficConnectionRecord,
} from '@hmclash/clash-core';
import {
  DEFAULT_TRAFFIC_RETENTION_DAYS,
  clampRetentionDays,
  type TrafficCategoryTotal,
  type TrafficDayTotal,
  type TrafficHourTotal,
  type TrafficLedgerBatch,
  type TrafficLedgerPort,
  type TrafficLedgerSnapshot,
  type TrafficNodeTotal,
  type TrafficRange,
  type TrafficSessionRow,
  type TrafficTargetTotal,
} from '@hmclash/storage';

const DB_NAME = 'hmclash_traffic.db';
const SCHEMA_VERSION = 1;
const RETENTION_KEY = 'retention_days';

const CREATE_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS traffic_sessions (
    session_id TEXT PRIMARY KEY,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    upload INTEGER NOT NULL DEFAULT 0,
    download INTEGER NOT NULL DEFAULT 0,
    blocked_upload INTEGER NOT NULL DEFAULT 0,
    blocked_download INTEGER NOT NULL DEFAULT 0,
    last_cursor INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS traffic_hourly (
    bucket_start INTEGER NOT NULL,
    day TEXT NOT NULL,
    category TEXT NOT NULL,
    node TEXT NOT NULL,
    target TEXT NOT NULL,
    target_source TEXT NOT NULL,
    app_id TEXT,
    upload INTEGER NOT NULL DEFAULT 0,
    download INTEGER NOT NULL DEFAULT 0,
    blocked_upload INTEGER NOT NULL DEFAULT 0,
    blocked_download INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (bucket_start, day, category, node, target, target_source, app_id)
  )`,
  `CREATE TABLE IF NOT EXISTS traffic_daily (
    day TEXT NOT NULL,
    category TEXT NOT NULL,
    node TEXT NOT NULL,
    target TEXT NOT NULL,
    target_source TEXT NOT NULL,
    app_id TEXT,
    upload INTEGER NOT NULL DEFAULT 0,
    download INTEGER NOT NULL DEFAULT 0,
    blocked_upload INTEGER NOT NULL DEFAULT 0,
    blocked_download INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, category, node, target, target_source, app_id)
  )`,
  `CREATE TABLE IF NOT EXISTS traffic_connections (
    session_id TEXT NOT NULL,
    connection_id TEXT NOT NULL,
    cursor INTEGER NOT NULL,
    closed INTEGER NOT NULL DEFAULT 0,
    network TEXT NOT NULL DEFAULT '',
    authority TEXT NOT NULL DEFAULT '',
    host TEXT NOT NULL DEFAULT '',
    host_source TEXT NOT NULL DEFAULT 'ip',
    dst_ip TEXT NOT NULL DEFAULT '',
    dst_port INTEGER NOT NULL DEFAULT 0,
    leaf TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT 'direct',
    blocked INTEGER NOT NULL DEFAULT 0,
    rule TEXT NOT NULL DEFAULT '',
    rule_payload TEXT NOT NULL DEFAULT '',
    chains TEXT NOT NULL DEFAULT '[]',
    start TEXT NOT NULL DEFAULT '',
    end TEXT NOT NULL DEFAULT '',
    upload INTEGER NOT NULL DEFAULT 0,
    download INTEGER NOT NULL DEFAULT 0,
    app_id TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, connection_id)
  )`,
  `CREATE TABLE IF NOT EXISTS traffic_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];

interface FilterClause {
  where: string;
  params: relationalStore.ValueType[];
}

interface ExistingSession {
  startedAt: number;
  endedAt: number | null;
  upload: number;
  download: number;
  blockedUpload: number;
  blockedDownload: number;
  lastCursor: number;
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function toHostSource(raw: string): HostSource {
  if (raw === 'sni' || raw === 'http_host' || raw === 'dns' || raw === 'ip') return raw;
  return 'ip';
}

function toAction(raw: string): TrafficAction {
  if (raw === 'proxy' || raw === 'direct' || raw === 'reject') return raw;
  return 'direct';
}

function parseChains(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

/** `@kit.ArkData` relationalStore 实现流量历史账本。 */
export class RdbTrafficStore implements TrafficLedgerPort {
  private readonly context: common.Context;
  private storePromise: Promise<relationalStore.RdbStore> | null = null;

  constructor(context: common.Context) {
    this.context = context;
  }

  private store(): Promise<relationalStore.RdbStore> {
    if (this.storePromise === null) {
      this.storePromise = this.openStore();
    }
    return this.storePromise;
  }

  private async openStore(): Promise<relationalStore.RdbStore> {
    const config: relationalStore.StoreConfig = {
      name: DB_NAME,
      securityLevel: relationalStore.SecurityLevel.S1,
    };
    const store = await relationalStore.getRdbStore(this.context, config);
    const current = store.version;
    if (current < SCHEMA_VERSION) {
      // schema 迁移：v1 建表；后续版本在此按 current 递增执行增量迁移。
      for (const sql of CREATE_SQL) {
        await store.executeSql(sql);
      }
      store.version = SCHEMA_VERSION;
    }
    return store;
  }

  async ensureSchema(): Promise<void> {
    await this.store();
  }

  async writeBatch(batch: TrafficLedgerBatch): Promise<void> {
    const store = await this.store();
    let existing: ExistingSession | null = null;
    const rs = await store.querySql(
      'SELECT started_at, ended_at, upload, download, blocked_upload, blocked_download, last_cursor FROM traffic_sessions WHERE session_id = ?',
      [batch.sessionId],
    );
    if (rs.goToNextRow()) {
      existing = {
        startedAt: rs.getLong(rs.getColumnIndex('started_at')),
        endedAt: rs.isColumnNull(rs.getColumnIndex('ended_at'))
          ? null
          : rs.getLong(rs.getColumnIndex('ended_at')),
        upload: rs.getLong(rs.getColumnIndex('upload')),
        download: rs.getLong(rs.getColumnIndex('download')),
        blockedUpload: rs.getLong(rs.getColumnIndex('blocked_upload')),
        blockedDownload: rs.getLong(rs.getColumnIndex('blocked_download')),
        lastCursor: rs.getLong(rs.getColumnIndex('last_cursor')),
      };
    }
    rs.close();
    if (existing !== null && batch.cursor <= existing.lastCursor) return;

    const startedAt =
      existing !== null ? Math.min(existing.startedAt, batch.startedAt) : batch.startedAt;
    let endedAt: number | null = existing !== null ? existing.endedAt : null;
    if (batch.endedAt !== undefined) endedAt = batch.endedAt;
    const upload = (existing !== null ? existing.upload : 0) + batch.upload;
    const download = (existing !== null ? existing.download : 0) + batch.download;
    const blockedUpload =
      (existing !== null ? existing.blockedUpload : 0) + batch.blockedUpload;
    const blockedDownload =
      (existing !== null ? existing.blockedDownload : 0) + batch.blockedDownload;

    await store.executeSql(
      `INSERT INTO traffic_sessions (session_id, started_at, ended_at, upload, download, blocked_upload, blocked_download, last_cursor, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         started_at = excluded.started_at,
         ended_at = excluded.ended_at,
         upload = excluded.upload,
         download = excluded.download,
         blocked_upload = excluded.blocked_upload,
         blocked_download = excluded.blocked_download,
         last_cursor = excluded.last_cursor,
         updated_at = excluded.updated_at`,
      [
        batch.sessionId,
        startedAt,
        endedAt,
        upload,
        download,
        blockedUpload,
        blockedDownload,
        batch.cursor,
        batch.timestamp,
      ],
    );

    for (const bucket of batch.buckets) {
      await this.writeBucket(store, bucket);
    }
    for (const record of batch.connections) {
      await this.writeConnection(store, record, batch.timestamp);
    }
  }

  private async writeBucket(
    store: relationalStore.RdbStore,
    bucket: TrafficAggregateBucket,
  ): Promise<void> {
    await store.executeSql(
      `INSERT INTO traffic_hourly (bucket_start, day, category, node, target, target_source, app_id, upload, download, blocked_upload, blocked_download)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(bucket_start, day, category, node, target, target_source, app_id) DO UPDATE SET
         upload = upload + excluded.upload,
         download = download + excluded.download,
         blocked_upload = blocked_upload + excluded.blocked_upload,
         blocked_download = blocked_download + excluded.blocked_download`,
      [
        bucket.hourStart,
        bucket.day,
        bucket.category,
        bucket.node,
        bucket.target,
        bucket.targetSource,
        '',
        bucket.upload,
        bucket.download,
        bucket.blockedUpload,
        bucket.blockedDownload,
      ],
    );
    await store.executeSql(
      `INSERT INTO traffic_daily (day, category, node, target, target_source, app_id, upload, download, blocked_upload, blocked_download)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(day, category, node, target, target_source, app_id) DO UPDATE SET
         upload = upload + excluded.upload,
         download = download + excluded.download,
         blocked_upload = blocked_upload + excluded.blocked_upload,
         blocked_download = blocked_download + excluded.blocked_download`,
      [
        bucket.day,
        bucket.category,
        bucket.node,
        bucket.target,
        bucket.targetSource,
        '',
        bucket.upload,
        bucket.download,
        bucket.blockedUpload,
        bucket.blockedDownload,
      ],
    );
  }

  private async writeConnection(
    store: relationalStore.RdbStore,
    record: TrafficConnectionRecord,
    updatedAt: number,
  ): Promise<void> {
    await store.executeSql(
      `INSERT INTO traffic_connections (
         session_id, connection_id, cursor, closed, network, authority, host, host_source,
         dst_ip, dst_port, leaf, action, blocked, rule, rule_payload, chains, start, end,
         upload, download, app_id, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, connection_id) DO UPDATE SET
         cursor = excluded.cursor,
         closed = excluded.closed,
         network = excluded.network,
         authority = excluded.authority,
         host = excluded.host,
         host_source = excluded.host_source,
         dst_ip = excluded.dst_ip,
         dst_port = excluded.dst_port,
         leaf = excluded.leaf,
         action = excluded.action,
         blocked = excluded.blocked,
         rule = excluded.rule,
         rule_payload = excluded.rule_payload,
         chains = excluded.chains,
         start = excluded.start,
         end = excluded.end,
         upload = excluded.upload,
         download = excluded.download,
         updated_at = excluded.updated_at`,
      [
        record.sessionId,
        record.connectionId,
        record.cursor,
        record.closed ? 1 : 0,
        record.network,
        record.authority,
        record.host,
        record.hostSource,
        record.dstIp,
        record.dstPort,
        record.leaf,
        record.action,
        record.blocked ? 1 : 0,
        record.rule,
        record.rulePayload,
        JSON.stringify(record.chains),
        record.start,
        record.end,
        record.upload,
        record.download,
        '',
        updatedAt,
      ],
    );
  }

  private hourlyFilter(range: TrafficRange): FilterClause {
    const clauses: string[] = [];
    const params: relationalStore.ValueType[] = [];
    if (range.fromMs !== undefined) {
      clauses.push('bucket_start >= ?');
      params.push(range.fromMs);
    }
    if (range.toMs !== undefined) {
      clauses.push('bucket_start <= ?');
      params.push(range.toMs);
    }
    const result: FilterClause = {
      where: clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '',
      params: params,
    };
    return result;
  }

  private dailyFilter(range: TrafficRange): FilterClause {
    const clauses: string[] = [];
    const params: relationalStore.ValueType[] = [];
    if (range.fromMs !== undefined) {
      clauses.push('day >= ?');
      params.push(utcDay(range.fromMs));
    }
    if (range.toMs !== undefined) {
      clauses.push('day <= ?');
      params.push(utcDay(range.toMs));
    }
    const result: FilterClause = {
      where: clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '',
      params: params,
    };
    return result;
  }

  async querySnapshot(range: TrafficRange = {}): Promise<TrafficLedgerSnapshot> {
    const store = await this.store();
    const hourly = this.hourlyFilter(range);
    const daily = this.dailyFilter(range);
    const categories = await this.queryCategories(store, hourly.where, hourly.params);
    const nodes = await this.queryNodes(store, hourly.where, hourly.params);
    const targets = await this.queryTargets(store, hourly.where, hourly.params);
    const hourlyTotals = await this.queryHourly(store, hourly.where, hourly.params);
    const dailyTotals = await this.queryDaily(store, daily.where, daily.params);
    const sessions = await this.querySessions(store);
    return {
      categories: categories,
      nodes: nodes,
      targets: targets,
      hourly: hourlyTotals,
      daily: dailyTotals,
      sessions: sessions,
    };
  }

  private async queryCategories(
    store: relationalStore.RdbStore,
    where: string,
    params: relationalStore.ValueType[],
  ): Promise<TrafficCategoryTotal[]> {
    const rs = await store.querySql(
      `SELECT category, SUM(upload) AS upload, SUM(download) AS download, SUM(blocked_upload) AS blocked_upload, SUM(blocked_download) AS blocked_download FROM traffic_hourly${where} GROUP BY category`,
      params,
    );
    const rows: TrafficCategoryTotal[] = [];
    while (rs.goToNextRow()) {
      rows.push({
        category: rs.getString(rs.getColumnIndex('category')),
        upload: rs.getLong(rs.getColumnIndex('upload')),
        download: rs.getLong(rs.getColumnIndex('download')),
        blockedUpload: rs.getLong(rs.getColumnIndex('blocked_upload')),
        blockedDownload: rs.getLong(rs.getColumnIndex('blocked_download')),
      });
    }
    rs.close();
    rows.sort((a: TrafficCategoryTotal, b: TrafficCategoryTotal) => b.upload + b.download - (a.upload + a.download));
    return rows;
  }

  private async queryNodes(
    store: relationalStore.RdbStore,
    where: string,
    params: relationalStore.ValueType[],
  ): Promise<TrafficNodeTotal[]> {
    const rs = await store.querySql(
      `SELECT node, SUM(upload) AS upload, SUM(download) AS download, SUM(blocked_upload) AS blocked_upload, SUM(blocked_download) AS blocked_download FROM traffic_hourly${where} GROUP BY node`,
      params,
    );
    const rows: TrafficNodeTotal[] = [];
    while (rs.goToNextRow()) {
      rows.push({
        node: rs.getString(rs.getColumnIndex('node')),
        upload: rs.getLong(rs.getColumnIndex('upload')),
        download: rs.getLong(rs.getColumnIndex('download')),
        blockedUpload: rs.getLong(rs.getColumnIndex('blocked_upload')),
        blockedDownload: rs.getLong(rs.getColumnIndex('blocked_download')),
      });
    }
    rs.close();
    rows.sort((a: TrafficNodeTotal, b: TrafficNodeTotal) => b.upload + b.download - (a.upload + a.download));
    return rows;
  }

  private async queryTargets(
    store: relationalStore.RdbStore,
    where: string,
    params: relationalStore.ValueType[],
  ): Promise<TrafficTargetTotal[]> {
    const rs = await store.querySql(
      `SELECT target, target_source, SUM(upload) AS upload, SUM(download) AS download, SUM(blocked_upload) AS blocked_upload, SUM(blocked_download) AS blocked_download FROM traffic_hourly${where} GROUP BY target, target_source`,
      params,
    );
    const rows: TrafficTargetTotal[] = [];
    while (rs.goToNextRow()) {
      rows.push({
        target: rs.getString(rs.getColumnIndex('target')),
        targetSource: toHostSource(rs.getString(rs.getColumnIndex('target_source'))),
        upload: rs.getLong(rs.getColumnIndex('upload')),
        download: rs.getLong(rs.getColumnIndex('download')),
        blockedUpload: rs.getLong(rs.getColumnIndex('blocked_upload')),
        blockedDownload: rs.getLong(rs.getColumnIndex('blocked_download')),
      });
    }
    rs.close();
    rows.sort((a: TrafficTargetTotal, b: TrafficTargetTotal) => b.upload + b.download - (a.upload + a.download));
    return rows;
  }

  private async queryHourly(
    store: relationalStore.RdbStore,
    where: string,
    params: relationalStore.ValueType[],
  ): Promise<TrafficHourTotal[]> {
    const rs = await store.querySql(
      `SELECT bucket_start, day, SUM(upload) AS upload, SUM(download) AS download, SUM(blocked_upload) AS blocked_upload, SUM(blocked_download) AS blocked_download FROM traffic_hourly${where} GROUP BY bucket_start, day ORDER BY bucket_start`,
      params,
    );
    const rows: TrafficHourTotal[] = [];
    while (rs.goToNextRow()) {
      rows.push({
        hourStart: rs.getLong(rs.getColumnIndex('bucket_start')),
        day: rs.getString(rs.getColumnIndex('day')),
        upload: rs.getLong(rs.getColumnIndex('upload')),
        download: rs.getLong(rs.getColumnIndex('download')),
        blockedUpload: rs.getLong(rs.getColumnIndex('blocked_upload')),
        blockedDownload: rs.getLong(rs.getColumnIndex('blocked_download')),
      });
    }
    rs.close();
    return rows;
  }

  private async queryDaily(
    store: relationalStore.RdbStore,
    where: string,
    params: relationalStore.ValueType[],
  ): Promise<TrafficDayTotal[]> {
    const rs = await store.querySql(
      `SELECT day, SUM(upload) AS upload, SUM(download) AS download, SUM(blocked_upload) AS blocked_upload, SUM(blocked_download) AS blocked_download FROM traffic_daily${where} GROUP BY day ORDER BY day`,
      params,
    );
    const rows: TrafficDayTotal[] = [];
    while (rs.goToNextRow()) {
      rows.push({
        day: rs.getString(rs.getColumnIndex('day')),
        upload: rs.getLong(rs.getColumnIndex('upload')),
        download: rs.getLong(rs.getColumnIndex('download')),
        blockedUpload: rs.getLong(rs.getColumnIndex('blocked_upload')),
        blockedDownload: rs.getLong(rs.getColumnIndex('blocked_download')),
      });
    }
    rs.close();
    return rows;
  }

  private async querySessions(store: relationalStore.RdbStore): Promise<TrafficSessionRow[]> {
    const rs = await store.querySql(
      'SELECT session_id, started_at, ended_at, upload, download, blocked_upload, blocked_download, last_cursor, updated_at FROM traffic_sessions ORDER BY started_at DESC',
    );
    const rows: TrafficSessionRow[] = [];
    while (rs.goToNextRow()) {
      const endedIndex = rs.getColumnIndex('ended_at');
      const endedAt = rs.isColumnNull(endedIndex) ? undefined : rs.getLong(endedIndex);
      const row: TrafficSessionRow = {
        sessionId: rs.getString(rs.getColumnIndex('session_id')),
        startedAt: rs.getLong(rs.getColumnIndex('started_at')),
        upload: rs.getLong(rs.getColumnIndex('upload')),
        download: rs.getLong(rs.getColumnIndex('download')),
        blockedUpload: rs.getLong(rs.getColumnIndex('blocked_upload')),
        blockedDownload: rs.getLong(rs.getColumnIndex('blocked_download')),
        lastCursor: rs.getLong(rs.getColumnIndex('last_cursor')),
        updatedAt: rs.getLong(rs.getColumnIndex('updated_at')),
      };
      if (endedAt !== undefined) {
        rows.push({
          sessionId: row.sessionId,
          startedAt: row.startedAt,
          endedAt: endedAt,
          upload: row.upload,
          download: row.download,
          blockedUpload: row.blockedUpload,
          blockedDownload: row.blockedDownload,
          lastCursor: row.lastCursor,
          updatedAt: row.updatedAt,
        });
      } else {
        rows.push(row);
      }
    }
    rs.close();
    return rows;
  }

  async listConnections(limit: number = 200): Promise<TrafficConnectionRecord[]> {
    const store = await this.store();
    const rs = await store.querySql(
      `SELECT session_id, connection_id, cursor, closed, network, authority, host, host_source,
              dst_ip, dst_port, leaf, action, blocked, rule, rule_payload, chains, start, end,
              upload, download
       FROM traffic_connections ORDER BY updated_at DESC LIMIT ?`,
      [Math.max(0, Math.trunc(limit))],
    );
    const rows: TrafficConnectionRecord[] = [];
    while (rs.goToNextRow()) {
      rows.push({
        sessionId: rs.getString(rs.getColumnIndex('session_id')),
        connectionId: rs.getString(rs.getColumnIndex('connection_id')),
        cursor: rs.getLong(rs.getColumnIndex('cursor')),
        closed: rs.getLong(rs.getColumnIndex('closed')) !== 0,
        network: rs.getString(rs.getColumnIndex('network')),
        authority: rs.getString(rs.getColumnIndex('authority')),
        host: rs.getString(rs.getColumnIndex('host')),
        hostSource: toHostSource(rs.getString(rs.getColumnIndex('host_source'))),
        dstIp: rs.getString(rs.getColumnIndex('dst_ip')),
        dstPort: rs.getLong(rs.getColumnIndex('dst_port')),
        leaf: rs.getString(rs.getColumnIndex('leaf')),
        action: toAction(rs.getString(rs.getColumnIndex('action'))),
        blocked: rs.getLong(rs.getColumnIndex('blocked')) !== 0,
        rule: rs.getString(rs.getColumnIndex('rule')),
        rulePayload: rs.getString(rs.getColumnIndex('rule_payload')),
        chains: parseChains(rs.getString(rs.getColumnIndex('chains'))),
        start: rs.getString(rs.getColumnIndex('start')),
        end: rs.getString(rs.getColumnIndex('end')),
        upload: rs.getLong(rs.getColumnIndex('upload')),
        download: rs.getLong(rs.getColumnIndex('download')),
        // 账本不持久化诊断备注；实时备注由内核游标采集快照提供。
        notes: [],
      });
    }
    rs.close();
    return rows;
  }

  async markSessionEnded(sessionId: string, endedAt: number): Promise<void> {
    const store = await this.store();
    await store.executeSql(
      'UPDATE traffic_sessions SET ended_at = ?, updated_at = ? WHERE session_id = ?',
      [endedAt, endedAt, sessionId],
    );
  }

  private async countRows(
    store: relationalStore.RdbStore,
    sql: string,
    params: relationalStore.ValueType[],
  ): Promise<number> {
    const rs = await store.querySql(sql, params);
    let count = 0;
    if (rs.goToNextRow()) {
      count = rs.getLong(0);
    }
    rs.close();
    return count;
  }

  async prune(cutoffMs: number): Promise<number> {
    const store = await this.store();
    const cutoffDay = utcDay(cutoffMs);
    let removed = 0;
    removed += await this.countRows(
      store,
      'SELECT COUNT(*) AS c FROM traffic_hourly WHERE bucket_start < ?',
      [cutoffMs],
    );
    await store.executeSql('DELETE FROM traffic_hourly WHERE bucket_start < ?', [cutoffMs]);
    removed += await this.countRows(
      store,
      'SELECT COUNT(*) AS c FROM traffic_daily WHERE day < ?',
      [cutoffDay],
    );
    await store.executeSql('DELETE FROM traffic_daily WHERE day < ?', [cutoffDay]);
    removed += await this.countRows(
      store,
      'SELECT COUNT(*) AS c FROM traffic_connections WHERE updated_at < ?',
      [cutoffMs],
    );
    await store.executeSql('DELETE FROM traffic_connections WHERE updated_at < ?', [cutoffMs]);
    removed += await this.countRows(
      store,
      'SELECT COUNT(*) AS c FROM traffic_sessions WHERE ended_at IS NOT NULL AND updated_at < ?',
      [cutoffMs],
    );
    await store.executeSql(
      'DELETE FROM traffic_sessions WHERE ended_at IS NOT NULL AND updated_at < ?',
      [cutoffMs],
    );
    return removed;
  }

  async clearAll(): Promise<void> {
    const store = await this.store();
    await store.executeSql('DELETE FROM traffic_sessions');
    await store.executeSql('DELETE FROM traffic_hourly');
    await store.executeSql('DELETE FROM traffic_daily');
    await store.executeSql('DELETE FROM traffic_connections');
  }

  async getRetentionDays(): Promise<number> {
    const store = await this.store();
    const rs = await store.querySql('SELECT value FROM traffic_meta WHERE key = ?', [RETENTION_KEY]);
    let days = DEFAULT_TRAFFIC_RETENTION_DAYS;
    if (rs.goToNextRow()) {
      const parsed = Number(rs.getString(0));
      days = clampRetentionDays(parsed);
    }
    rs.close();
    return days;
  }

  async setRetentionDays(days: number): Promise<void> {
    const store = await this.store();
    const clamped = clampRetentionDays(days);
    await store.executeSql(
      `INSERT INTO traffic_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [RETENTION_KEY, String(clamped)],
    );
  }
}
