import type { ClashConfig } from './types';

/** 节点选择界面的一行可选项。 */
export interface SelectionOption {
  readonly name: string;
  readonly detail: string;
  /** 是否可交给内核做延迟测速（内置策略与未知成员不测）。 */
  readonly testable: boolean;
}

/** 一个可手动选择的策略组及其当前选择。 */
export interface SelectionGroup {
  readonly name: string;
  readonly options: readonly SelectionOption[];
  readonly selected: string;
}

const BUILTIN_POLICIES = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']);

function optionDetail(config: ClashConfig, name: string): string {
  const proxy = config.proxies.find((item) => item.name === name);
  if (proxy !== undefined) {
    const server = proxy.server.length > 0 ? proxy.server : '未知地址';
    const port = proxy.port > 0 ? `:${proxy.port}` : '';
    return `${proxy.type} · ${server}${port}`;
  }
  if (BUILTIN_POLICIES.has(name)) return '内置策略';
  const group = config.proxyGroups.find((item) => item.name === name);
  if (group !== undefined) return `策略组 · ${group.type}`;
  return '策略';
}

/**
 * 从配置中提取可手动选择的策略组（type: select），并把已保存的选择
 * 归一化为合法成员；保存值缺失或不在成员列表时回退到第一个成员，
 * 与内核 SelectorGroup 的默认行为一致。
 */
function optionTestable(config: ClashConfig, name: string): boolean {
  if (BUILTIN_POLICIES.has(name)) return false;
  return (
    config.proxies.some((item) => item.name === name) ||
    config.proxyGroups.some((item) => item.name === name)
  );
}

export function selectionGroups(
  config: ClashConfig,
  selections: Readonly<Record<string, string>> = {},
): SelectionGroup[] {
  const result: SelectionGroup[] = [];
  for (const group of config.proxyGroups) {
    if (group.type.toLowerCase() !== 'select') continue;
    const names: string[] = [];
    for (const item of group.proxies) {
      if (item.length > 0 && !names.includes(item)) names.push(item);
    }
    if (names.length === 0) continue;
    const stored = selections[group.name];
    const selected = typeof stored === 'string' && names.includes(stored) ? stored : names[0];
    const options: SelectionOption[] = names.map((name) => ({
      name,
      detail: optionDetail(config, name),
      testable: optionTestable(config, name),
    }));
    result.push({ name: group.name, options, selected });
  }
  return result;
}

export interface SelectionFallback {
  readonly group: string;
  readonly from: string;
  readonly to: string;
  readonly reason: string;
}

export interface SelectionNormalization {
  /** 只包含当前配置中合法可选的策略组成员，可直接下发给内核。 */
  readonly selections: Record<string, string>;
  readonly changed: boolean;
  readonly fallbacks: readonly SelectionFallback[];
}

/**
 * 把持久化选择归一为当前配置（含 provider 展开结果）下的合法值：
 * 失效选择回退到首个成员并记录可见原因，未知策略组不再下发给内核。
 */
export function normalizeSelections(
  config: ClashConfig,
  stored: Readonly<Record<string, string>> = {},
): SelectionNormalization {
  const selections: Record<string, string> = {};
  const fallbacks: SelectionFallback[] = [];
  let changed = false;
  const selectNames = new Set<string>();

  for (const group of config.proxyGroups) {
    if (group.type.toLowerCase() !== 'select') continue;
    const names: string[] = [];
    for (const item of group.proxies) {
      if (item.length > 0 && !names.includes(item)) names.push(item);
    }
    if (names.length === 0) continue;
    selectNames.add(group.name);
    const raw = stored[group.name];
    if (raw === undefined) continue;
    if (typeof raw === 'string' && names.includes(raw)) {
      selections[group.name] = raw;
      continue;
    }
    changed = true;
    selections[group.name] = names[0];
    fallbacks.push({
      group: group.name,
      from: typeof raw === 'string' ? raw : String(raw),
      to: names[0],
      reason: `策略组 ${group.name} 的已保存选择不在当前成员中，已回退为 ${names[0]}`,
    });
  }

  for (const key of Object.keys(stored)) {
    if (selectNames.has(key)) continue;
    if (stored[key] !== undefined) changed = true;
  }
  return { selections, changed, fallbacks };
}
