/**
 * 节点分享链接解析：把 vless:// / vmess:// / trojan:// / ss:// 列表转换为
 * Clash YAML 配置（proxies + select 策略组 + MATCH 规则），供 UI 与内核共用。
 */

type YamlValue =
  | string
  | number
  | boolean
  | null
  | YamlValue[]
  | { [key: string]: YamlValue | undefined };

export interface ShareLinkConversion {
  readonly yaml: string;
  readonly parsed: number;
  readonly skipped: readonly string[];
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const SHARE_LINK_RE =
  /^(?:ss|ssr|vmess|vless|trojan|hysteria|hysteria2|hy2|tuic|socks|socks5|http|https|wireguard|wg|snell|anytls):\/\//i;

function decodeBase64Bytes(input: string): number[] | null {
  let clean = input.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (clean.length === 0) return null;
  while (clean.length % 4 !== 0) clean += '=';
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) return null;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = BASE64_ALPHABET.indexOf(clean[i]);
    const b = BASE64_ALPHABET.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? 0 : BASE64_ALPHABET.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? 0 : BASE64_ALPHABET.indexOf(clean[i + 3]);
    if (a < 0 || b < 0 || c < 0 || d < 0) return null;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    bytes.push((n >> 16) & 0xff);
    if (clean[i + 2] !== '=') bytes.push((n >> 8) & 0xff);
    if (clean[i + 3] !== '=') bytes.push(n & 0xff);
  }
  return bytes;
}

function utf8Decode(bytes: readonly number[]): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if (b0 >= 0xc0 && b0 < 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i + 1];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
      i += 2;
    } else if (b0 >= 0xe0 && b0 < 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
      i += 3;
    } else if (b0 >= 0xf0 && b0 < 0xf8 && i + 3 < bytes.length) {
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      const b3 = bytes[i + 3];
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      const offset = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
      i += 4;
    } else {
      out += '\ufffd';
      i += 1;
    }
  }
  return out;
}

function decodeBase64Text(input: string): string | null {
  const bytes = decodeBase64Bytes(input);
  return bytes === null ? null : utf8Decode(bytes);
}

function normalizeShareLinkText(content: string): string {
  const trimmed = content.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.includes('://')) return content;
  const decoded = decodeBase64Text(trimmed);
  return decoded !== null && decoded.includes('://') ? decoded : content;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseQuery(query: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (query.length === 0) return result;
  for (const part of query.split('&')) {
    if (part.length === 0) continue;
    const eq = part.indexOf('=');
    const key = safeDecode(eq >= 0 ? part.slice(0, eq) : part);
    const value = safeDecode(eq >= 0 ? part.slice(eq + 1) : '');
    if (key.length > 0) result[key] = value;
  }
  return result;
}

function parseHostPort(value: string): { host: string; port: number } | null {
  let text = value.trim();
  if (text.endsWith('/')) text = text.slice(0, -1);
  let host = '';
  let portText = '';
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    if (end < 0 || text[end + 1] !== ':') return null;
    host = text.slice(1, end);
    portText = text.slice(end + 2);
  } else {
    const index = text.lastIndexOf(':');
    if (index <= 0) return null;
    host = text.slice(0, index);
    portText = text.slice(index + 1);
  }
  host = safeDecode(host);
  const port = Number.parseInt(portText, 10);
  if (host.length === 0 || !Number.isFinite(port) || port <= 0 || port > 65535) return null;
  return { host, port };
}

function splitParts(rest: string): {
  body: string;
  query: Record<string, string>;
  fragment: string;
} {
  let work = rest;
  let fragment = '';
  const hash = work.indexOf('#');
  if (hash >= 0) {
    fragment = safeDecode(work.slice(hash + 1));
    work = work.slice(0, hash);
  }
  let queryText = '';
  const question = work.indexOf('?');
  if (question >= 0) {
    queryText = work.slice(question + 1);
    work = work.slice(0, question);
  }
  return { body: work, query: parseQuery(queryText), fragment };
}

function mapNetwork(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (value.length === 0 || value === 'tcp' || value === 'raw') return 'tcp';
  if (value === 'ws' || value === 'websocket') return 'ws';
  if (value === 'grpc') return 'grpc';
  if (value === 'h2' || value === 'http') return 'h2';
  if (value === 'httpupgrade') return 'httpupgrade';
  if (value === 'xhttp' || value === 'splithttp') return 'xhttp';
  return null;
}

function parseBooleanFlag(value: string | undefined): boolean {
  if (value === undefined) return false;
  const lowered = value.trim().toLowerCase();
  return lowered === '1' || lowered === 'true';
}

function splitAlpn(value: string | undefined): string[] {
  if (value === undefined || value.trim().length === 0) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseVless(rest: string): Record<string, YamlValue> | null {
  const { body, query, fragment } = splitParts(rest);
  const at = body.lastIndexOf('@');
  if (at <= 0) return null;
  const uuid = safeDecode(body.slice(0, at));
  const hostPort = parseHostPort(body.slice(at + 1));
  if (uuid.length === 0 || hostPort === null) return null;
  const security = (query['security'] ?? '').toLowerCase();
  const isReality = security === 'reality';
  const isTls = security === 'tls' || isReality || parseBooleanFlag(query['tls']);
  const network = mapNetwork(query['type'] ?? query['network'] ?? 'tcp');
  if (network === null) return null;
  const name = fragment.length > 0 ? fragment : `${hostPort.host}:${hostPort.port}`;
  const proxy: Record<string, YamlValue> = {
    name,
    type: 'vless',
    server: hostPort.host,
    port: hostPort.port,
    uuid,
    udp: true,
    tls: isTls,
  };
  const sni = query['sni'] ?? query['servername'] ?? query['peer'] ?? '';
  if (sni.length > 0) proxy['servername'] = sni;
  const flow = query['flow'] ?? '';
  if (flow.length > 0) proxy['flow'] = flow;
  const encryption = query['encryption'] ?? '';
  if (encryption.length > 0 && encryption !== 'none') proxy['encryption'] = encryption;
  const fingerprint = query['fp'] ?? query['fingerprint'] ?? '';
  if (fingerprint.length > 0) {
    proxy['client-fingerprint'] = fingerprint;
  } else if (isReality) {
    proxy['client-fingerprint'] = 'chrome';
  }
  if (isReality) {
    const publicKey = query['pbk'] ?? query['public-key'] ?? '';
    if (publicKey.length === 0) return null;
    const realityOpts: Record<string, YamlValue> = { 'public-key': publicKey };
    const shortId = query['sid'] ?? query['short-id'];
    if (shortId !== undefined) realityOpts['short-id'] = shortId;
    proxy['reality-opts'] = realityOpts;
  }
  if (parseBooleanFlag(query['allowInsecure']) || parseBooleanFlag(query['insecure'])) {
    proxy['skip-cert-verify'] = true;
  }
  if (network !== 'tcp') proxy['network'] = network;
  if (network === 'ws') {
    const wsOpts: Record<string, YamlValue> = { path: query['path'] ?? '/' };
    const host = query['host'] ?? '';
    if (host.length > 0) wsOpts['headers'] = { Host: host };
    proxy['ws-opts'] = wsOpts;
  } else if (network === 'grpc') {
    const serviceName = query['serviceName'] ?? query['path'] ?? '';
    if (serviceName.length > 0) proxy['grpc-opts'] = { 'grpc-service-name': serviceName };
  } else if (network === 'h2') {
    const h2Opts: Record<string, YamlValue> = { path: query['path'] ?? '/' };
    const host = query['host'] ?? '';
    if (host.length > 0) h2Opts['host'] = [host];
    proxy['h2-opts'] = h2Opts;
  } else if (network === 'httpupgrade') {
    const path = query['path'] ?? '/';
    const host = query['host'] ?? '';
    const huOpts: Record<string, YamlValue> = { path };
    if (host.length > 0) huOpts['host'] = host;
    proxy['http-upgrade-opts'] = huOpts;
  }
  const alpn = splitAlpn(query['alpn']);
  if (alpn.length > 0) proxy['alpn'] = alpn;
  return proxy;
}

function jsonString(record: Record<string, unknown>, key: string, fallback: string = ''): string {
  const value = record[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function parseVmess(rest: string): Record<string, YamlValue> | null {
  const { body, fragment } = splitParts(rest);
  const decoded = decodeBase64Text(body.trim());
  if (decoded === null) return null;
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(decoded);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    data = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const server = jsonString(data, 'add');
  const port = Number.parseInt(jsonString(data, 'port'), 10);
  const uuid = jsonString(data, 'id');
  if (server.length === 0 || uuid.length === 0 || !Number.isFinite(port) || port <= 0 || port > 65535) {
    return null;
  }
  const networkRaw = jsonString(data, 'net', 'tcp').toLowerCase();
  const headerType = jsonString(data, 'type', '').toLowerCase();
  let network = 'tcp';
  if (networkRaw === '' || networkRaw === 'tcp') {
    if (headerType.length > 0 && headerType !== 'none' && headerType !== 'http') return null;
    network = 'tcp';
  } else if (networkRaw === 'ws') {
    network = 'ws';
  } else {
    return null;
  }
  const tlsText = jsonString(data, 'tls', '').toLowerCase();
  if (tlsText === 'reality') return null;
  const tls = tlsText === 'tls' || tlsText === 'true' || tlsText === '1';
  const rawCipher = jsonString(data, 'scy', 'auto').toLowerCase();
  const cipher =
    rawCipher === 'aes-128-gcm' || rawCipher === 'chacha20-poly1305' || rawCipher === 'none'
      ? rawCipher
      : 'auto';
  const alterIdRaw = Number.parseInt(jsonString(data, 'aid', '0'), 10);
  const alterId = Number.isFinite(alterIdRaw) && alterIdRaw > 0 ? alterIdRaw : 0;
  const remark = jsonString(data, 'ps');
  const name = remark.length > 0 ? remark : `${server}:${port}`;
  const proxy: Record<string, YamlValue> = {
    name,
    type: 'vmess',
    server,
    port,
    uuid,
    alterId,
    cipher,
    udp: true,
    tls,
  };
  const sni = jsonString(data, 'sni');
  if (tls && sni.length > 0) proxy['servername'] = sni;
  const fingerprint = jsonString(data, 'fp');
  if (fingerprint.length > 0) proxy['client-fingerprint'] = fingerprint;
  if (network === 'ws') {
    proxy['network'] = 'ws';
    const path = jsonString(data, 'path', '/');
    const host = jsonString(data, 'host');
    const wsOpts: Record<string, YamlValue> = { path: path.length > 0 ? path : '/' };
    if (host.length > 0) wsOpts['headers'] = { Host: host };
    proxy['ws-opts'] = wsOpts;
  }
  const alpn = splitAlpn(jsonString(data, 'alpn'));
  if (alpn.length > 0) proxy['alpn'] = alpn;
  if (parseBooleanFlag(jsonString(data, 'allowInsecure'))) proxy['skip-cert-verify'] = true;
  return proxy;
}

function parseTrojan(rest: string): Record<string, YamlValue> | null {
  const { body, query, fragment } = splitParts(rest);
  const at = body.lastIndexOf('@');
  if (at <= 0) return null;
  const password = safeDecode(body.slice(0, at));
  const hostPort = parseHostPort(body.slice(at + 1));
  if (password.length === 0 || hostPort === null) return null;
  const network = mapNetwork(query['type'] ?? query['network'] ?? 'tcp');
  if (network !== 'tcp' && network !== 'ws') return null;
  const name = fragment.length > 0 ? fragment : `${hostPort.host}:${hostPort.port}`;
  const proxy: Record<string, YamlValue> = {
    name,
    type: 'trojan',
    server: hostPort.host,
    port: hostPort.port,
    password,
    udp: true,
  };
  const sni = query['sni'] ?? query['peer'] ?? '';
  if (sni.length > 0) proxy['sni'] = sni;
  if (parseBooleanFlag(query['allowInsecure']) || parseBooleanFlag(query['insecure'])) {
    proxy['skip-cert-verify'] = true;
  }
  if (network === 'ws') {
    proxy['network'] = 'ws';
    const wsOpts: Record<string, YamlValue> = { path: query['path'] ?? '/' };
    const host = query['host'] ?? '';
    if (host.length > 0) wsOpts['headers'] = { Host: host };
    proxy['ws-opts'] = wsOpts;
  }
  const alpn = splitAlpn(query['alpn']);
  if (alpn.length > 0) proxy['alpn'] = alpn;
  return proxy;
}

function parseShadowsocks(rest: string): Record<string, YamlValue> | null {
  const { body, query, fragment } = splitParts(rest);
  if ((query['plugin'] ?? '').length > 0) return null;
  let userInfo = '';
  let hostPortText = '';
  const at = body.lastIndexOf('@');
  if (at > 0) {
    userInfo = body.slice(0, at);
    hostPortText = body.slice(at + 1);
  } else {
    const decoded = decodeBase64Text(body);
    if (decoded === null) return null;
    const innerAt = decoded.lastIndexOf('@');
    if (innerAt <= 0) return null;
    userInfo = decoded.slice(0, innerAt);
    hostPortText = decoded.slice(innerAt + 1);
  }
  const hostPort = parseHostPort(hostPortText);
  if (hostPort === null) return null;
  let method = '';
  let password = '';
  const colon = userInfo.indexOf(':');
  if (colon > 0) {
    method = safeDecode(userInfo.slice(0, colon));
    password = safeDecode(userInfo.slice(colon + 1));
  } else {
    const decoded = decodeBase64Text(userInfo);
    if (decoded === null) return null;
    const innerColon = decoded.indexOf(':');
    if (innerColon <= 0) return null;
    method = decoded.slice(0, innerColon);
    password = decoded.slice(innerColon + 1);
  }
  if (method.length === 0 || password.length === 0) return null;
  const name = fragment.length > 0 ? fragment : `${hostPort.host}:${hostPort.port}`;
  return {
    name,
    type: 'ss',
    server: hostPort.host,
    port: hostPort.port,
    cipher: method,
    password,
    udp: true,
  };
}

function parseShareLink(line: string): Record<string, YamlValue> | null {
  const index = line.indexOf('://');
  if (index <= 0) return null;
  const scheme = line.slice(0, index).toLowerCase();
  const rest = line.slice(index + 3);
  if (scheme === 'vless') return parseVless(rest);
  if (scheme === 'vmess') return parseVmess(rest);
  if (scheme === 'trojan') return parseTrojan(rest);
  if (scheme === 'ss') return parseShadowsocks(rest);
  return null;
}

function uniqueName(base: string, used: Set<string>): string {
  const trimmed = base.trim();
  const safeBase = trimmed.length > 0 ? trimmed : 'node';
  let candidate = safeBase;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${safeBase} ${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function yamlScalar(value: string | number | boolean | null): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return 'null';
}

function emitEntry(key: string, value: YamlValue | undefined, indent: number, lines: string[]): void {
  if (value === undefined) return;
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) {
      lines.push(`${pad}${key}: []`);
      return;
    }
    lines.push(`${pad}${key}:`);
    emitList(value, indent + 2, lines);
    return;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value).filter((item) => value[item] !== undefined);
    if (entries.length === 0) {
      lines.push(`${pad}${key}: {}`);
      return;
    }
    lines.push(`${pad}${key}:`);
    emitMap(value, indent + 2, lines);
    return;
  }
  lines.push(`${pad}${key}: ${yamlScalar(value as string | number | boolean | null)}`);
}

function emitMap(map: { [key: string]: YamlValue | undefined }, indent: number, lines: string[]): void {
  for (const key of Object.keys(map)) {
    emitEntry(key, map[key], indent, lines);
  }
}

function emitList(list: readonly YamlValue[], indent: number, lines: string[]): void {
  const pad = ' '.repeat(indent);
  for (const item of list) {
    if (Array.isArray(item)) {
      lines.push(`${pad}- `);
      emitList(item, indent + 2, lines);
      continue;
    }
    if (item !== null && typeof item === 'object') {
      const keys = Object.keys(item).filter((key) => item[key] !== undefined);
      if (keys.length === 0) {
        lines.push(`${pad}- {}`);
        continue;
      }
      const first = keys[0];
      const firstValue = item[first];
      if (firstValue !== null && typeof firstValue === 'object') {
        // 本项目解析器不支持单独一行的 `-`，这里用显式首键保证对象从标量开始；
        // 调用方构造的 proxy/group 对象均以字符串 name 开头。
        lines.push(`${pad}- {}`);
        continue;
      }
      lines.push(`${pad}- ${first}: ${yamlScalar(firstValue as string | number | boolean | null)}`);
      for (const key of keys.slice(1)) {
        emitEntry(key, item[key], indent + 2, lines);
      }
      continue;
    }
    lines.push(`${pad}- ${yamlScalar(item as string | number | boolean | null)}`);
  }
}

function emitYamlDocument(document: { [key: string]: YamlValue }): string {
  const lines: string[] = [];
  emitMap(document, 0, lines);
  return `${lines.join('\n')}\n`;
}

/** 判断内容是否以节点分享链接（明文或 base64 包装）为主。 */
export function isShareLinkSubscription(content: string): boolean {
  const normalized = normalizeShareLinkText(content);
  for (const raw of normalized.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (SHARE_LINK_RE.test(line)) return true;
  }
  return false;
}

/**
 * 把分享链接列表转换为 Clash YAML；无可解析节点时返回 null。
 * 无法识别的协议或格式会记录在 skipped 中。
 */
export function convertShareLinksToClashYaml(content: string): ShareLinkConversion | null {
  const normalized = normalizeShareLinkText(content);
  const lines = normalized
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('//'));
  const used = new Set<string>(['PROXY', 'DIRECT', 'REJECT']);
  const proxies: Array<{ [key: string]: YamlValue }> = [];
  const skipped: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(line);
    if (schemeMatch === null) {
      skipped.push(`第 ${i + 1} 行不是分享链接`);
      continue;
    }
    const proxy = parseShareLink(line);
    if (proxy === null) {
      skipped.push(`第 ${i + 1} 行无法解析（${schemeMatch[1].toLowerCase()}://）`);
      continue;
    }
    const rawName = typeof proxy['name'] === 'string' ? proxy['name'] : '';
    const baseName = rawName.length > 0 ? rawName : `${String(proxy['server'])}:${String(proxy['port'])}`;
    proxy['name'] = uniqueName(baseName, used);
    proxies.push(proxy);
  }
  if (proxies.length === 0) return null;
  const nodeNames = proxies.map((proxy) => String(proxy['name']));
  const document: { [key: string]: YamlValue } = {
    mode: 'rule',
    proxies,
    'proxy-groups': [
      {
        name: 'PROXY',
        type: 'select',
        proxies: [...nodeNames, 'DIRECT', 'REJECT'],
      },
    ],
    rules: ['MATCH,PROXY'],
  };
  return { yaml: emitYamlDocument(document), parsed: proxies.length, skipped };
}
