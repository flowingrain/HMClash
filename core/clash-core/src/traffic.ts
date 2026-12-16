/** 内核连接流量采集契约：会话、游标、累计字节、实际出站与目标来源。 */

export type TrafficAction = 'proxy' | 'direct' | 'reject';

export type HostSource = 'sni' | 'http_host' | 'dns' | 'ip';

export interface TrafficConnectionNote {
  readonly time: string;
  readonly kind: string;
  readonly text: string;
}

export interface KernelLogEntry {
  readonly seq: number;
  readonly at: number;
  readonly level: string;
  readonly target: string;
  readonly message: string;
}

export interface TrafficConnectionRecord {
  readonly sessionId: string;
  readonly connectionId: string;
  readonly cursor: number;
  readonly closed: boolean;
  readonly network: string;
  readonly authority: string;
  readonly host: string;
  readonly hostSource: HostSource;
  readonly dstIp: string;
  readonly dstPort: number;
  readonly leaf: string;
  readonly action: TrafficAction;
  readonly blocked: boolean;
  readonly rule: string;
  readonly rulePayload: string;
  readonly chains: readonly string[];
  readonly start: string;
  readonly end: string;
  readonly upload: number;
  readonly download: number;
  readonly notes: readonly TrafficConnectionNote[];
}

export interface TrafficCollectionSnapshot {
  readonly sessionId: string;
  readonly cursor: number;
  readonly records: readonly TrafficConnectionRecord[];
  readonly logs: readonly KernelLogEntry[];
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asNonNegInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.max(0, Math.trunc(value));
}

function asStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') result.push(item);
  }
  return result;
}

function parseNotes(value: unknown): TrafficConnectionNote[] {
  if (!Array.isArray(value)) return [];
  const notes: TrafficConnectionNote[] = [];
  for (const item of value) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    notes.push({
      time: asString(raw['time']),
      kind: asString(raw['kind']),
      text: asString(raw['text']),
    });
  }
  return notes;
}

function parseLogs(value: unknown): KernelLogEntry[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [];
  const raw = value as Record<string, unknown>;
  const entries = raw['entries'];
  if (!Array.isArray(entries)) return [];
  const logs: KernelLogEntry[] = [];
  for (const item of entries) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const seq = asNonNegInt(row['seq']);
    logs.push({
      seq: seq,
      at: asNonNegInt(row['at']),
      level: asString(row['level']),
      target: asString(row['target']),
      message: asString(row['message']),
    });
  }
  return logs;
}

function normalizeHostSource(raw: string, host: string): HostSource {
  if (raw === 'sni' || raw === 'http_host' || raw === 'dns' || raw === 'ip') return raw;
  const trimmed = host.trim();
  if (trimmed.length === 0) return 'ip';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(trimmed) || trimmed.includes(':')) return 'ip';
  return 'dns';
}

function isIpLiteral(value: string): boolean {
  const trimmed = value.trim();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(trimmed)) return true;
  return trimmed.includes(':') && /^[0-9a-fA-F:]+$/.test(trimmed);
}

function parseRecord(
  value: unknown,
  fallbackSessionId: string,
): TrafficConnectionRecord | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const connectionId = asString(raw['connectionId']);
  if (connectionId.length === 0) return null;
  const sessionId = asString(raw['sessionId']);
  const actionRaw = asString(raw['action']);
  if (actionRaw !== 'proxy' && actionRaw !== 'direct' && actionRaw !== 'reject') return null;
  const host = asString(raw['host']);
  if (isIpLiteral(host)) {
    // 没有可靠域名：保留 IP，来源标为 ip，不冒充网站。
  }
  const hostSource = normalizeHostSource(asString(raw['hostSource']), host);
  const upload = asNonNegInt(raw['upload']);
  const download = asNonNegInt(raw['download']);
  return {
    sessionId: sessionId.length > 0 ? sessionId : fallbackSessionId,
    connectionId: connectionId,
    cursor: asNonNegInt(raw['cursor']),
    closed: raw['closed'] === true,
    network: asString(raw['network']),
    authority: asString(raw['authority']),
    host: host,
    hostSource: hostSource,
    dstIp: asString(raw['dstIp']),
    dstPort: asNonNegInt(raw['dstPort']),
    leaf: asString(raw['leaf']),
    action: actionRaw,
    blocked: raw['blocked'] === true || actionRaw === 'reject',
    rule: asString(raw['rule']),
    rulePayload: asString(raw['rulePayload']),
    chains: asStrings(raw['chains']),
    start: asString(raw['start']),
    end: asString(raw['end']),
    upload: upload,
    download: download,
    notes: parseNotes(raw['notes']),
  };
}

/** 解析 `hmclash_kernel_traffic_collect` 返回的 JSON 快照；非法顶层结构抛错。 */
export function parseTrafficCollection(raw: string): TrafficCollectionSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error('解析流量采集快照失败');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('解析流量采集快照失败');
  }
  const payload = parsed as Record<string, unknown>;
  const sessionId = asString(payload['sessionId']);
  if (sessionId.length === 0) throw new Error('解析流量采集快照失败');
  const rawRecords = payload['records'];
  if (!Array.isArray(rawRecords)) throw new Error('解析流量采集快照失败');
  const records: TrafficConnectionRecord[] = [];
  for (const item of rawRecords) {
    const record = parseRecord(item, sessionId);
    if (record !== null) records.push(record);
  }
  return {
    sessionId: sessionId,
    cursor: asNonNegInt(payload['cursor']),
    records: records,
    logs: parseLogs(payload['logs']),
  };
}
