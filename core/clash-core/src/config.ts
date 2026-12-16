import {
  asArray,
  asNumber,
  asRecord,
  asString,
  parseYaml,
} from './yaml';
import {
  DEFAULT_MODE,
  type ClashConfig,
  type ClashMode,
  type ClashProfile,
  type ProxyGroup,
  type ProxyNode,
  type ProxyProviderDefinition,
  type ClashRule,
} from './types';

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';

/** 纯 TS base64 解码，避免依赖 Node Buffer 或平台 API。 */
export function decodeBase64(input: string): string {
  const clean = input.replace(/\s/g, '');
  if (clean.length === 0 || clean.length % 4 !== 0) return input;
  if (!/^[A-Za-z0-9+/=]+$/.test(clean)) return input;

  let output = '';
  for (let i = 0; i < clean.length; i += 4) {
    const a = BASE64_CHARS.indexOf(clean[i]);
    const b = BASE64_CHARS.indexOf(clean[i + 1]);
    const c = BASE64_CHARS.indexOf(clean[i + 2]);
    const d = BASE64_CHARS.indexOf(clean[i + 3]);
    if (a < 0 || b < 0 || c < 0 || d < 0) return input;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    output += String.fromCharCode((n >> 16) & 0xff);
    if (clean[i + 2] !== '=') output += String.fromCharCode((n >> 8) & 0xff);
    if (clean[i + 3] !== '=') output += String.fromCharCode(n & 0xff);
  }
  return output;
}

/** 订阅内容可能是 YAML 明文或 base64 编码的 YAML。 */
export function normalizeSubscription(content: string): string {
  const trimmed = content.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.includes(':') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return content;
  }
  const decoded = decodeBase64(trimmed);
  return decoded === trimmed ? content : decoded;
}

function parseProxyNode(value: unknown, index: number): ProxyNode {
  const raw = asRecord(value);
  const name = asString(raw['name']) || `PROXY-${index + 1}`;
  return {
    name,
    type: asString(raw['type']) || 'http',
    server: asString(raw['server']),
    port: asNumber(raw['port']),
    raw,
  };
}

function parseProxyGroup(value: unknown, index: number): ProxyGroup {
  const raw = asRecord(value);
  const name = asString(raw['name']) || `GROUP-${index + 1}`;
  const use = asArray(raw['use']).map((item) => asString(item)).filter((item) => item.length > 0);
  const hasUse = Object.prototype.hasOwnProperty.call(raw, 'use');
  const includeAllRaw = raw['include-all'];
  const includeAll = includeAllRaw === true;
  const group: ProxyGroup = {
    name,
    type: asString(raw['type']) || 'select',
    proxies: asArray(raw['proxies']).map((item) => asString(item)).filter((item) => item.length > 0),
    raw,
  };
  if (hasUse) (group as { use?: readonly string[] }).use = use;
  if (includeAll) (group as { includeAll?: boolean }).includeAll = true;
  const url = asString(raw['url']);
  if (url.length > 0) (group as { url?: string }).url = url;
  const interval = asNumber(raw['interval']);
  if (interval > 0) (group as { interval?: number }).interval = interval;
  return group;
}

function parseProxyProvider(
  name: string,
  value: unknown,
): ProxyProviderDefinition {
  const raw = asRecord(value);
  const provider: ProxyProviderDefinition = {
    name,
    type: asString(raw['type']).toLowerCase() || 'http',
    raw,
  };
  const url = asString(raw['url']);
  if (url.length > 0) (provider as { url?: string }).url = url;
  const path = asString(raw['path']);
  if (path.length > 0) (provider as { path?: string }).path = path;
  const interval = asNumber(raw['interval']);
  if (interval > 0) (provider as { interval?: number }).interval = interval;
  const proxy = asString(raw['proxy']);
  if (proxy.length > 0) (provider as { proxy?: string }).proxy = proxy;
  const filter = asString(raw['filter']);
  if (filter.length > 0) (provider as { filter?: string }).filter = filter;
  const excludeFilter = asString(raw['exclude-filter']);
  if (excludeFilter.length > 0) {
    (provider as { excludeFilter?: string }).excludeFilter = excludeFilter;
  }
  return provider;
}

export function parseRule(raw: string): ClashRule | null {
  const fields = raw.split(',').map((item) => item.trim());
  const noResolve = fields.some((item) => item.toUpperCase() === 'NO-RESOLVE');
  const parts = fields.filter((item) => item.length > 0 && item.toUpperCase() !== 'NO-RESOLVE');
  if (parts.length < 2) return null;
  const type = parts[0].toUpperCase();
  const value = parts.slice(1, parts.length - 1).join(',');
  const policy = parts[parts.length - 1];
  return { type, value, policy, noResolve, raw };
}

function parseMode(value: unknown): ClashMode {
  const mode = asString(value).toLowerCase();
  if (mode === 'global' || mode === 'direct') return mode;
  return DEFAULT_MODE;
}

/** 把订阅文本解析成最小领域模型；解析失败返回空配置，不抛异常。 */
export function parseClashConfig(content: string): ClashConfig {
  const normalized = normalizeSubscription(content);
  let raw: Record<string, unknown>;
  try {
    raw = asRecord(parseYaml(normalized));
  } catch {
    return { mode: DEFAULT_MODE, proxies: [], proxyGroups: [], proxyProviders: [], rules: [], raw: {} };
  }

  const proxies = asArray(raw['proxies']).map(parseProxyNode);
  const proxyGroups = asArray(raw['proxy-groups']).map(parseProxyGroup);
  const providerRecord = asRecord(raw['proxy-providers']);
  const proxyProviders = Object.keys(providerRecord).map((name) =>
    parseProxyProvider(name, providerRecord[name]),
  );
  const rules = asArray(raw['rules'])
    .map((item) => parseRule(asString(item)))
    .filter((item): item is ClashRule => item !== null);

  return {
    mode: parseMode(raw['mode']),
    proxies,
    proxyGroups,
    proxyProviders,
    rules,
    raw,
  };
}

export function selectablePolicies(config: ClashConfig): string[] {
  const names = new Set<string>(['DIRECT', 'REJECT']);
  config.proxyGroups.forEach((group) => names.add(group.name));
  config.proxies.forEach((proxy) => names.add(proxy.name));
  return [...names];
}

export function newProfile(
  name: string,
  source: string,
  content: string,
  url?: string,
): ClashProfile {
  const now = Date.now();
  const id = `${now}_${Math.floor(Math.random() * 1_000_000)}`;
  if (url !== undefined && url.length > 0) {
    return { id, name, source, content, createdAt: now, url, updatedAt: now };
  }
  return { id, name, source, content, createdAt: now };
}
