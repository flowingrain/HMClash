/** 连接模式语义：GLOBAL 策略组构建、显式全局出站与无可用代理判定。 */
import type { ClashConfig, ClashMode, ProxyGroup } from './types';

export const GLOBAL_GROUP = 'GLOBAL';

const CONTROL_NAMES = new Set(['REJECT-DROP', 'PASS', 'COMPATIBLE']);

function usableNames(config: ClashConfig): string[] {
  const names = new Set<string>(['DIRECT', 'REJECT']);
  config.proxies.forEach((proxy) => names.add(proxy.name));
  config.proxyGroups.forEach((group) => {
    if (group.name !== GLOBAL_GROUP) names.add(group.name);
  });
  return [...names].filter((name) => !CONTROL_NAMES.has(name));
}

function isUsableTarget(config: ClashConfig, name: string): boolean {
  if (name.length === 0 || CONTROL_NAMES.has(name)) return false;
  if (name === 'DIRECT' || name === 'REJECT') return false;
  return (
    config.proxies.some((node) => node.name === name) ||
    config.proxyGroups.some((group) => group.name === name && group.name !== GLOBAL_GROUP)
  );
}

/** 与内核一致的 GLOBAL 默认出站：最后一条 MATCH 目标、首个策略组、首个节点。 */
export function globalPrimaryTarget(config: ClashConfig): string | null {
  for (let i = config.rules.length - 1; i >= 0; i -= 1) {
    const rule = config.rules[i];
    if (rule.type === 'MATCH' && isUsableTarget(config, rule.policy)) return rule.policy;
  }
  for (const group of config.proxyGroups) {
    if (group.name !== GLOBAL_GROUP && isUsableTarget(config, group.name)) return group.name;
  }
  for (const proxy of config.proxies) {
    if (isUsableTarget(config, proxy.name)) return proxy.name;
  }
  return null;
}

export function declaredGlobalGroup(config: ClashConfig): ProxyGroup | null {
  for (const group of config.proxyGroups) {
    if (group.name === GLOBAL_GROUP) return group;
  }
  return null;
}

/**
 * 构建与内核自动创建的 GLOBAL 选择器等价的策略组：
 * 成员覆盖全部节点、策略组与内置 DIRECT/REJECT，默认成员优先取主出站。
 */
export function buildGlobalGroup(config: ClashConfig): ProxyGroup {
  const names = usableNames(config).sort();
  const primary = globalPrimaryTarget(config);
  if (primary !== null) {
    const index = names.indexOf(primary);
    if (index > 0) {
      names.splice(index, 1);
      names.unshift(primary);
    } else if (index < 0) {
      names.unshift(primary);
    }
  }
  return {
    name: GLOBAL_GROUP,
    type: 'select',
    proxies: names,
    raw: { name: GLOBAL_GROUP, type: 'select', proxies: names },
  };
}

/** 若配置未声明 GLOBAL 则补入自动构建的 GLOBAL 策略组。 */
export function withGlobalGroup(config: ClashConfig): ClashConfig {
  if (declaredGlobalGroup(config) !== null) return config;
  return { ...config, proxyGroups: [...config.proxyGroups, buildGlobalGroup(config)] };
}

/** 取全局模式当前生效的 GLOBAL 成员；显式选择优先于默认成员。 */
export function effectiveGlobalSelection(
  config: ClashConfig,
  selections: Readonly<Record<string, string>> = {},
): string | null {
  const group = declaredGlobalGroup(config) ?? buildGlobalGroup(config);
  const stored = selections[GLOBAL_GROUP];
  if (typeof stored === 'string' && group.proxies.includes(stored)) return stored;
  return group.proxies.length > 0 ? group.proxies[0] : null;
}

/**
 * 返回全局模式不可连接的原因；null 表示可连接。
 * 无任何可用代理时明确拒绝，显式选择 DIRECT 作为全局出站视为合法。
 */
export function globalModeIssue(
  config: ClashConfig,
  mode: ClashMode,
  selections: Readonly<Record<string, string>> = {},
): string | null {
  if (mode !== 'global') return null;
  const hasProxy = config.proxies.length > 0 || config.proxyGroups.some((group) => group.name !== GLOBAL_GROUP);
  if (!hasProxy) {
    return '全局模式没有可用代理，请导入含节点的配置或切换到直连模式';
  }
  const selected = effectiveGlobalSelection(config, selections);
  if (selected === null) {
    return '全局模式没有可用出站，请检查 GLOBAL 策略组';
  }
  if (selected === 'REJECT') {
    return '全局模式当前出站为 REJECT，所有流量将被拒绝';
  }
  if (selected === 'DIRECT') {
    const group = declaredGlobalGroup(config) ?? buildGlobalGroup(config);
    const onlyControl = group.proxies.every((name) => name === 'DIRECT' || name === 'REJECT');
    if (onlyControl) {
      return '全局模式没有可用代理，请导入含节点的配置或切换到直连模式';
    }
  }
  return null;
}

/** 全局模式出站提示：显式 DIRECT 时在界面标出实际行为。 */
export function globalModeNotice(
  config: ClashConfig,
  mode: ClashMode,
  selections: Readonly<Record<string, string>> = {},
): string {
  if (mode !== 'global') return '';
  const selected = effectiveGlobalSelection(config, selections);
  if (selected === 'DIRECT') return '全局模式当前显式走 DIRECT（流量直连）';
  if (selected === 'REJECT') return '全局模式当前显式走 REJECT（流量被拒绝）';
  return selected === null ? '' : `全局模式出站：${selected}`;
}
