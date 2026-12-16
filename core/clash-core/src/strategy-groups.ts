/** 全部策略组的统一视图：区分可手动操作与只读观察，并解析嵌套最终出口。 */
import type { ClashConfig } from './types';
import type { KernelGroupInfo, KernelGroupMemberState, EffectiveOutbound } from './group-state';
import { resolveEffectiveOutbound } from './group-state';

export interface StrategyGroupView {
  readonly name: string;
  readonly type: string;
  readonly selectable: boolean;
  readonly members: readonly string[];
  readonly selected: string;
  readonly current: string;
  readonly alive: boolean;
  readonly delay: number;
  readonly testUrl: string;
  readonly memberStates: readonly KernelGroupMemberState[];
  readonly hasKernelState: boolean;
  readonly effective: EffectiveOutbound;
}

function offlineEffective(
  config: ClashConfig,
  selections: Readonly<Record<string, string>>,
  startGroup: string,
): EffectiveOutbound {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = startGroup;
  while (true) {
    if (seen.has(current)) {
      return { kind: 'unknown', outbound: '', chain: chain.concat(current), reason: '策略组存在循环引用' };
    }
    seen.add(current);
    chain.push(current);
    const group = config.proxyGroups.find((item) => item.name === current);
    if (group === undefined) {
      if (current === 'DIRECT' || current === 'REJECT' || current.startsWith('REJECT')) {
        return { kind: 'builtin', outbound: current, chain, reason: '' };
      }
      return { kind: 'node', outbound: current, chain, reason: '' };
    }
    const type = group.type.toLowerCase();
    if (type === 'load-balance') {
      return { kind: 'multi', outbound: '负载均衡', chain, reason: '负载均衡组按连接分配出口，不存在唯一当前节点' };
    }
    if (type === 'select') {
      const stored = selections[group.name];
      const next = typeof stored === 'string' && group.proxies.includes(stored)
        ? stored
        : group.proxies.length > 0 ? group.proxies[0] : '';
      if (next.length === 0) return { kind: 'unknown', outbound: '', chain, reason: '策略组没有可用成员' };
      current = next;
      continue;
    }
    if (type === 'relay') {
      const members = group.proxies.join(' → ');
      return { kind: 'multi', outbound: members, chain, reason: '链式中转组由多个出站串联' };
    }
    // url-test / fallback 等自动组离线状态下没有唯一选择，连接后由内核给出。
    return { kind: 'unknown', outbound: '', chain, reason: '自动策略组当前出口需连接后由内核快照确认' };
  }
}

export function buildStrategyGroupViews(
  config: ClashConfig,
  selections: Readonly<Record<string, string>>,
  kernelGroups: readonly KernelGroupInfo[] = [],
): StrategyGroupView[] {
  const byName = new Map<string, KernelGroupInfo>();
  for (const group of kernelGroups) byName.set(group.name, group);
  const views: StrategyGroupView[] = [];
  for (const group of config.proxyGroups) {
    const snapshot = byName.get(group.name);
    const type = group.type || 'select';
    const selectable = type.toLowerCase() === 'select';
    const stored = selections[group.name] ?? '';
    const selected = selectable && group.proxies.includes(stored)
      ? stored
      : selectable && group.proxies.length > 0 ? group.proxies[0] : stored;
    const effective = snapshot !== undefined
      ? resolveEffectiveOutbound(kernelGroups, group.name)
      : offlineEffective(config, selections, group.name);
    views.push({
      name: group.name,
      type,
      selectable,
      members: group.proxies,
      selected,
      current: snapshot !== undefined ? snapshot.current : '',
      alive: snapshot !== undefined ? snapshot.alive : false,
      delay: snapshot !== undefined ? snapshot.delay : 0,
      testUrl: snapshot !== undefined ? snapshot.testUrl : '',
      memberStates: snapshot !== undefined ? snapshot.memberStates : [],
      hasKernelState: snapshot !== undefined,
      effective,
    });
  }
  return views;
}

/** 当前策略组优先取当前激活/首个 select 组；全局模式取 GLOBAL。 */
export function primaryGroupName(
  views: readonly StrategyGroupView[],
  mode: string,
  activeGroup: string = '',
): string {
  if (mode === 'global') return 'GLOBAL';
  for (const view of views) {
    if (view.name === activeGroup) return view.name;
  }
  for (const view of views) {
    if (view.selectable) return view.name;
  }
  return views.length > 0 ? views[0].name : '';
}
