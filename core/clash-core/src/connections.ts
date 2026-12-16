/** 内核连接记录的结构化解析与展示标签（纯 TS，可单测）。 */

export interface ConnectionRecord {
  readonly id: string;
  readonly closed: boolean;
  readonly network: string;
  readonly authority: string;
  readonly host: string;
  readonly dstIp: string;
  readonly dstPort: number;
  readonly rule: string;
  readonly rulePayload: string;
  readonly chains: readonly string[];
}

export interface ConnectionSnapshot {
  readonly active: number;
  readonly closed: number;
  readonly records: readonly ConnectionRecord[];
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

function asChains(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const chains: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.length > 0) chains.push(item);
  }
  return chains;
}

function parseRecord(value: unknown): ConnectionRecord | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const host = asString(raw['host']);
  const dstIp = asString(raw['dstIp']);
  const dstPort = asNumber(raw['dstPort']);
  const authority = asString(raw['authority']);
  return {
    id: asString(raw['id']),
    closed: raw['closed'] === true,
    network: asString(raw['network']),
    authority:
      authority.length > 0
        ? authority
        : host.length > 0
          ? `${host}:${dstPort}`
          : dstIp.length > 0
            ? `${dstIp}:${dstPort}`
            : '未知目标',
    host: host,
    dstIp: dstIp,
    dstPort: dstPort,
    rule: asString(raw['rule']),
    rulePayload: asString(raw['rulePayload']),
    chains: asChains(raw['chains']),
  };
}

/** 解析 `hmclash_kernel_connections` 返回的 JSON 摘要；格式非法时抛错。 */
export function parseConnectionRecords(raw: string): ConnectionSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error('解析连接记录失败');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('解析连接记录失败');
  }
  const payload = parsed as Record<string, unknown>;
  const rawRecords = payload['records'];
  if (!Array.isArray(rawRecords)) throw new Error('解析连接记录失败');
  const records: ConnectionRecord[] = [];
  for (const item of rawRecords) {
    const record = parseRecord(item);
    if (record !== null) records.push(record);
  }
  const active = typeof payload['active'] === 'number' ? asNumber(payload['active']) : -1;
  const closed = typeof payload['closed'] === 'number' ? asNumber(payload['closed']) : -1;
  return {
    active: active >= 0 ? active : records.filter((item) => !item.closed).length,
    closed: closed >= 0 ? closed : records.filter((item) => item.closed).length,
    records: records,
  };
}

/** 命中规则摘要：`RULE,payload`；只有规则名时返回规则名，缺失返回「未知规则」。 */
export function connectionRuleLabel(record: ConnectionRecord): string {
  if (record.rule.length === 0) return '未知规则';
  if (record.rulePayload.length === 0) return record.rule;
  return `${record.rule},${record.rulePayload}`;
}

/** 出站链摘要：`PROXY → 节点`；缺失返回「未知出站」。 */
export function connectionChainLabel(record: ConnectionRecord): string {
  if (record.chains.length === 0) return '未知出站';
  return record.chains.join(' → ');
}

export function connectionStatusLabel(record: ConnectionRecord): string {
  return record.closed ? '已关闭' : '活动';
}
