/** rule-provider 只读视图：定义解析、状态归并与匹配解释。 */
import { normalizeSubscription } from './config';
import { asArray, asNumber, asRecord, asString, parseYaml } from './yaml';
import type { TrafficConnectionRecord } from './traffic';

export interface RuleProviderDefinition {
  readonly name: string;
  readonly type: string;
  readonly behavior: string;
  readonly format: string;
  readonly url?: string;
  readonly path?: string;
  readonly interval?: number;
  readonly proxy?: string;
}

export interface RuleProviderInfo extends RuleProviderDefinition {
  readonly state: 'updated' | 'pending' | 'failed';
  readonly detail: string;
}

/** 解析 `rule-providers:` 映射；不修改配置、不写本地规则文件。 */
export function parseRuleProviders(content: string): RuleProviderDefinition[] {
  let parsed: unknown;
  try {
    parsed = parseYaml(normalizeSubscription(content));
  } catch {
    return [];
  }
  const raw = asRecord(asRecord(parsed)['rule-providers']);
  const result: RuleProviderDefinition[] = [];
  for (const name of Object.keys(raw)) {
    const entry = asRecord(raw[name]);
    const type = asString(entry['type']).toLowerCase() || 'http';
    const url = asString(entry['url']);
    const path = asString(entry['path']);
    const interval = asNumber(entry['interval']);
    const proxy = asString(entry['proxy']);
    result.push({
      name,
      type,
      behavior: asString(entry['behavior']) || 'classical',
      format: asString(entry['format']) || 'yaml',
      ...(url.length > 0 ? { url } : {}),
      ...(path.length > 0 ? { path } : {}),
      ...(interval > 0 ? { interval } : {}),
      ...(proxy.length > 0 ? { proxy } : {}),
    });
  }
  return result;
}

/** 结合应用侧缓存键（`rule:<name>`）得到状态；未缓存时显示待内核/手动更新。 */
export function ruleProviderStatuses(
  definitions: readonly RuleProviderDefinition[],
  cache: Readonly<Record<string, string>> = {},
  failures: Readonly<Record<string, string>> = {},
): RuleProviderInfo[] {
  return definitions.map((definition) => {
    const key = `rule:${definition.name}`;
    const failure = failures[definition.name];
    if (failure !== undefined && failure.length > 0) {
      return { ...definition, state: 'failed', detail: failure };
    }
    const cached = cache[key];
    if (cached !== undefined && cached.trim().length > 0) {
      return { ...definition, state: 'updated', detail: `已更新，内容 ${cached.length} 字符` };
    }
    return { ...definition, state: 'pending', detail: '尚未手动更新，由内核按配置加载或更新' };
  });
}

/** 基于真实连接记录解释规则命中与出站，不推断未命中规则。 */
export function explainRuleMatch(record: TrafficConnectionRecord): string {
  const rule = record.rule.length > 0
    ? `${record.rule}${record.rulePayload.length > 0 ? `,${record.rulePayload}` : ''}`
    : '未知规则';
  const leaf = record.leaf.length > 0 ? record.leaf : record.chains.length > 0 ? record.chains[0] : '未知出站';
  const action = record.action === 'reject' || record.blocked
    ? '拒绝'
    : record.action === 'direct'
      ? '直连'
      : '代理';
  return `命中 ${rule} → ${action} ${leaf}`;
}

/** 校验并返回规则集内容（只读展示/缓存用），空内容视为失败。 */
export function validateRuleProviderPayload(content: string): string {
  const trimmed = content.trim();
  if (trimmed.length === 0) throw new Error('规则集内容为空');
  if (trimmed.startsWith('<')) throw new Error('规则集返回了非规则内容');
  return content;
}
