/** `proxy-providers` 解析、成员展开与失效回退（纯 TS，不依赖平台 API）。 */
import { normalizeSubscription } from './config';
import { asArray, asNumber, asRecord, asString, parseYaml } from './yaml';
import type { ClashConfig, ProxyGroup, ProxyNode, ProxyProviderDefinition } from './types';

export interface ProviderExpansionStatus {
  readonly name: string;
  readonly ok: boolean;
  readonly members: number;
  readonly error?: string;
}

export interface ProxyProviderExpansion {
  readonly config: ClashConfig;
  readonly statuses: readonly ProviderExpansionStatus[];
  /** provider 成员重名或与内联节点重名时被去重的数量。 */
  readonly duplicates: number;
}

function parseNode(value: unknown, index: number): ProxyNode | null {
  const raw = asRecord(value);
  const name = asString(raw['name']).trim();
  if (name.length === 0) return null;
  return {
    name,
    type: asString(raw['type']) || `node-${index + 1}`,
    server: asString(raw['server']),
    port: asNumber(raw['port']),
    raw,
  };
}

/** 解析 provider 返回的节点列表；支持 `{proxies: [...]}`、顶层列表与 base64 订阅。 */
export function parseProviderPayload(content: string): ProxyNode[] {
  const normalized = normalizeSubscription(content);
  if (normalized.trim().length === 0) return [];
  let parsed: unknown;
  try {
    parsed = parseYaml(normalized);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed) ? parsed : asArray(asRecord(parsed)['proxies']);
  const nodes: ProxyNode[] = [];
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const node = parseNode(item, index);
    if (node === null || seen.has(node.name)) return;
    seen.add(node.name);
    nodes.push(node);
  });
  return nodes;
}

function applyFilters(
  nodes: readonly ProxyNode[],
  definition: ProxyProviderDefinition,
): ProxyNode[] {
  let result = nodes.slice();
  if (definition.filter !== undefined && definition.filter.length > 0) {
    try {
      const include = new RegExp(definition.filter);
      result = result.filter((node) => include.test(node.name));
    } catch {
      // 非法正则不阻断 provider 加载，按未过滤处理。
    }
  }
  if (definition.excludeFilter !== undefined && definition.excludeFilter.length > 0) {
    try {
      const exclude = new RegExp(definition.excludeFilter);
      result = result.filter((node) => !exclude.test(node.name));
    } catch {
      // 同上。
    }
  }
  return result;
}

function collectGroupMembers(
  group: ProxyGroup,
  providerMembers: ReadonlyMap<string, readonly string[]>,
  allMembers: readonly string[],
): string[] {
  const names: string[] = [];
  const push = (name: string): void => {
    if (name.length > 0 && !names.includes(name)) names.push(name);
  };
  for (const name of group.proxies) push(name);
  if (group.includeAll === true) {
    for (const name of allMembers) push(name);
  }
  for (const providerName of group.use ?? []) {
    for (const name of providerMembers.get(providerName) ?? []) push(name);
  }
  return names;
}

/**
 * 把已获取的 provider 内容展开进配置：追加唯一节点、把策略组的 `use` /
 * `include-all` 展开为具体成员；任何 provider 失败只跳过该 provider 并记录状态。
 */
export function expandProxyProviders(
  config: ClashConfig,
  payloads: Readonly<Record<string, string>>,
): ProxyProviderExpansion {
  const nodes: ProxyNode[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const node of config.proxies) {
    if (seen.has(node.name)) {
      duplicates += 1;
      continue;
    }
    seen.add(node.name);
    nodes.push(node);
  }

  const providerMembers = new Map<string, string[]>();
  const statuses: ProviderExpansionStatus[] = [];
  for (const provider of config.proxyProviders ?? []) {
    const payload = payloads[provider.name];
    if (payload === undefined) {
      providerMembers.set(provider.name, []);
      statuses.push({ name: provider.name, ok: false, members: 0, error: 'provider 内容尚未获取' });
      continue;
    }
    try {
      const parsed = applyFilters(parseProviderPayload(payload), provider);
      if (parsed.length === 0) {
        providerMembers.set(provider.name, []);
        statuses.push({ name: provider.name, ok: false, members: 0, error: 'provider 未解析出节点' });
        continue;
      }
      const members: string[] = [];
      for (const node of parsed) {
        if (seen.has(node.name)) {
          duplicates += 1;
          continue;
        }
        seen.add(node.name);
        nodes.push(node);
        members.push(node.name);
      }
      providerMembers.set(provider.name, members);
      statuses.push({ name: provider.name, ok: true, members: members.length });
    } catch (error) {
      providerMembers.set(provider.name, []);
      statuses.push({
        name: provider.name,
        ok: false,
        members: 0,
        error: error instanceof Error ? error.message : 'provider 解析失败',
      });
    }
  }

  const allMembers = nodes.map((node) => node.name);
  const proxyGroups = config.proxyGroups.map((group) => ({
    ...group,
    proxies: collectGroupMembers(group, providerMembers, allMembers),
  }));
  return {
    config: { ...config, proxies: nodes, proxyGroups },
    statuses,
    duplicates,
  };
}

/** 读取一组 provider 定义中用于更新刷新的名字。 */
export function proxyProviderNames(config: ClashConfig): string[] {
  return (config.proxyProviders ?? []).map((provider) => provider.name);
}
