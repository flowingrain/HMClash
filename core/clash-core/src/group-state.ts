/** 运行中内核策略组快照解析与嵌套出口追踪。 */

export interface KernelGroupMemberState {
  readonly name: string;
  readonly alive: boolean;
  readonly delay: number;
}

export interface KernelGroupInfo {
  readonly name: string;
  readonly type: string;
  readonly current: string;
  readonly members: readonly string[];
  readonly alive: boolean;
  readonly delay: number;
  readonly testUrl: string;
  readonly memberStates: readonly KernelGroupMemberState[];
}

export interface EffectiveOutbound {
  readonly kind: 'node' | 'builtin' | 'multi' | 'unknown';
  readonly outbound: string;
  readonly chain: readonly string[];
  readonly reason: string;
}

export function parseKernelGroups(raw: string): KernelGroupInfo[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('解析策略组快照失败');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('解析策略组快照失败');
  }
  const payload = parsed as Record<string, unknown>;
  const rawGroups = payload['groups'];
  if (!Array.isArray(rawGroups)) throw new Error('解析策略组快照失败');
  const groups: KernelGroupInfo[] = [];
  for (const item of rawGroups) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const name = typeof row['name'] === 'string' ? row['name'] : '';
    if (name.length === 0) continue;
    const members = Array.isArray(row['members'])
      ? row['members'].filter((entry): entry is string => typeof entry === 'string')
      : [];
    const rawStates = Array.isArray(row['memberStates']) ? row['memberStates'] : [];
    const memberStates: KernelGroupMemberState[] = [];
    for (const state of rawStates) {
      if (state === null || typeof state !== 'object' || Array.isArray(state)) continue;
      const entry = state as Record<string, unknown>;
      const memberName = typeof entry['name'] === 'string' ? entry['name'] : '';
      if (memberName.length === 0) continue;
      memberStates.push({
        name: memberName,
        alive: entry['alive'] === true,
        delay: typeof entry['delay'] === 'number' && Number.isFinite(entry['delay'])
          ? Math.max(0, Math.trunc(entry['delay']))
          : 0,
      });
    }
    groups.push({
      name,
      type: typeof row['type'] === 'string' ? row['type'] : 'Group',
      current: typeof row['current'] === 'string' ? row['current'] : '',
      members,
      alive: row['alive'] === true,
      delay: typeof row['delay'] === 'number' && Number.isFinite(row['delay'])
        ? Math.max(0, Math.trunc(row['delay']))
        : 0,
      testUrl: typeof row['testUrl'] === 'string' ? row['testUrl'] : '',
      memberStates,
    });
  }
  return groups;
}

/** 从指定策略组沿 `current` 追踪最终出口；循环/缺失时返回 unknown，不伪造节点。 */
export function resolveEffectiveOutbound(
  groups: readonly KernelGroupInfo[],
  startGroup: string,
): EffectiveOutbound {
  const byName = new Map<string, KernelGroupInfo>();
  for (const group of groups) byName.set(group.name, group);
  if (!byName.has(startGroup)) {
    return { kind: 'unknown', outbound: '', chain: [startGroup], reason: '未找到策略组运行状态' };
  }
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = startGroup;
  while (true) {
    if (seen.has(current)) {
      return { kind: 'unknown', outbound: '', chain: chain.concat(current), reason: '策略组存在循环引用' };
    }
    seen.add(current);
    chain.push(current);
    const group = byName.get(current);
    if (group === undefined) {
      if (current === 'DIRECT' || current === 'REJECT' || current.startsWith('REJECT')) {
        return { kind: 'builtin', outbound: current, chain, reason: '' };
      }
      return { kind: 'node', outbound: current, chain, reason: '' };
    }
    if (group.type === 'LoadBalance') {
      return {
        kind: 'multi',
        outbound: '负载均衡',
        chain,
        reason: '负载均衡组按连接分配出口，不存在唯一当前节点',
      };
    }
    const next = group.current.length > 0 ? group.current : (group.members.length > 0 ? group.members[0] : '');
    if (next.length === 0) {
      return { kind: 'unknown', outbound: '', chain, reason: '策略组没有可用成员' };
    }
    current = next;
  }
}
