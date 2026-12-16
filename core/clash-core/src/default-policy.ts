/**
 * HMClash 默认网络策略：
 * - 订阅未声明 dns 时，注入自动管理的默认 DNS（国内解析直连，国外解析随代理规则）。
 * - 订阅未声明规则时，注入「国内 DIRECT、其余 PROXY」默认分流；已有规则仅在不破坏显式规则的前提下补 MATCH 兜底。
 * - 订阅明确声明的 DNS 与规则不被覆盖；用户自定义 DNS 作为高级覆盖。
 */
import { parseClashConfig } from './config';
import { validateDnsServers } from './network-settings';
import type { NetworkSettings } from './network-settings';

export interface DefaultPolicyResources {
  readonly mmdb: boolean;
  readonly geosite: boolean;
}

export const DEFAULT_DNS_BLOCK: readonly string[] = [
  'dns:',
  '  enable: true',
  '  listen: 127.0.0.1:1053',
  '  enhanced-mode: fake-ip',
  '  fake-ip-range: 198.18.0.1/16',
  '  respect-rules: true',
  '  default-nameserver:',
  '    - 223.5.5.5',
  '    - 119.29.29.29',
  '  nameserver:',
  '    - https://dns.alidns.com/dns-query',
  '    - https://doh.pub/dns-query',
  '  fallback:',
  '    - https://dns.google/dns-query',
  '    - https://cloudflare-dns.com/dns-query',
];

function defaultDnsLines(resources: DefaultPolicyResources): string[] {
  const block = DEFAULT_DNS_BLOCK.slice();
  if (resources.mmdb) {
    block.push('  fallback-filter:');
    block.push('    geoip: true');
    block.push('    geoip-code: CN');
  }
  return block;
}

function lines(content: string): string[] {
  return content.split(/\r?\n/);
}

function topLevelSectionIndex(input: readonly string[], name: string): number {
  const pattern = new RegExp(`^${name}\\s*:`);
  return input.findIndex((line) => pattern.test(line));
}

function sectionEnd(input: readonly string[], headerIndex: number): number {
  for (let i = headerIndex + 1; i < input.length; i += 1) {
    const line = input[i];
    if (line.trim().length === 0 || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) return i;
  }
  return input.length;
}

function hasNonEmptyRules(input: readonly string[]): boolean {
  const header = topLevelSectionIndex(input, 'rules');
  if (header < 0) return false;
  const text = input[header].trim();
  if (/^rules\s*:\s*\[[^\]]+\]/.test(text)) return true;
  const end = sectionEnd(input, header);
  for (let i = header + 1; i < end; i += 1) {
    const trimmed = input[i].trim();
    if (trimmed.startsWith('-') && !trimmed.startsWith('-#')) return true;
  }
  return false;
}

function hasMatchRule(input: readonly string[]): boolean {
  for (const line of input) {
    if (/^\s*-\s*['"]?MATCH\s*,/i.test(line)) return true;
  }
  const rulesLine = input.find((line) => /^rules\s*:\s*\[/.test(line.trim()));
  return rulesLine !== undefined && /['"]?MATCH\s*,/i.test(rulesLine);
}

function defaultProxyTarget(content: string): string {
  const config = parseClashConfig(content);
  for (const group of config.proxyGroups) {
    if (group.name.toUpperCase() === 'PROXY') return group.name;
  }
  if (config.proxyGroups.length > 0) return config.proxyGroups[0].name;
  if (config.proxies.length > 0) return config.proxies[0].name;
  return 'DIRECT';
}

function defaultRules(
  content: string,
  resources: DefaultPolicyResources,
): string[] {
  const target = defaultProxyTarget(content);
  const rules: string[] = [
    'rules:',
    '  - DOMAIN-SUFFIX,cn,DIRECT',
  ];
  if (resources.geosite) rules.push('  - GEOSITE,cn,DIRECT');
  if (resources.mmdb) rules.push('  - GEOIP,CN,DIRECT');
  rules.push(`  - MATCH,${target}`);
  return rules;
}

function hasExplicitDns(input: readonly string[]): boolean {
  const header = topLevelSectionIndex(input, 'dns');
  if (header < 0) return false;
  const inline = input[header].trim();
  if (!/^dns\s*:\s*(?:#.*)?$/.test(inline)) return true;
  const end = sectionEnd(input, header);
  for (let i = header + 1; i < end; i += 1) {
    if (input[i].trim().length > 0 && !input[i].trim().startsWith('#')) return true;
  }
  return false;
}

function appendMatchRule(input: readonly string[], target: string): string[] {
  const header = topLevelSectionIndex(input, 'rules');
  if (header < 0) return input.slice();
  const output = input.slice();
  const inline = output[header].trim();
  if (/^rules\s*:\s*\[/.test(inline)) {
    // 行内规则列表：展开为块状规则并补 MATCH。
    const inner = inline.replace(/^rules\s*:\s*\[/, '').replace(/\]\s*$/, '');
    const items = inner.split(',').map((item) => item.trim()).filter((item) => item.length > 0);
    output.splice(header, 1, 'rules:', ...items.map((item) => `  - ${item}`), `  - MATCH,${target}`);
    return output;
  }
  const end = sectionEnd(output, header);
  output.splice(end, 0, `  - MATCH,${target}`);
  return output;
}

/** 应用默认 DNS 与国内外分流策略；返回值可直接交给内核。 */
export function applyDefaultNetworkPolicy(
  content: string,
  settings: NetworkSettings,
  resources: DefaultPolicyResources,
): string {
  let input = lines(content);
  const customServers = validateDnsServers(settings.customDns).servers;

  // DNS：订阅已有声明或用户已填自定义 DNS 时不注入默认 DNS。
  if (!hasExplicitDns(input) && customServers.length === 0) {
    const firstSection = input.findIndex(
      (line) => line.trim().length > 0 && !line.trimStart().startsWith('#') && !/^\s/.test(line),
    );
    const insertAt = firstSection < 0 ? input.length : firstSection;
    input = input.slice(0, insertAt)
      .concat(defaultDnsLines(resources))
      .concat(input.slice(insertAt));
  }

  // 规则：订阅没有非空 rules 时注入默认国内外分流；已有规则保留，只补 MATCH 兜底。
  if (!hasNonEmptyRules(input)) {
    const header = topLevelSectionIndex(input, 'rules');
    const defaults = defaultRules(content, resources);
    if (header >= 0) {
      const end = sectionEnd(input, header);
      // 替换空 rules 行（可能为内联空列表 `rules: []`）。
      input = input.slice(0, header).concat(defaults).concat(input.slice(end));
    } else {
      input = input.concat(defaults);
    }
  } else if (!hasMatchRule(input)) {
    input = appendMatchRule(input, defaultProxyTarget(content));
  }
  return input.join('\n');
}
