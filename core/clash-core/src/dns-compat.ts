/**
 * mihomo DNS 兼容：把 `https://host/dns-query#DIRECT`、`#RULES` 等后缀转换为
 * meow-rs 的 `?proxy=DIRECT` / 全局 `respect-rules` 语法。
 * meow-rs 把加密 DNS 的 `#` 片段当成 SNI，直接传给它会导致证书主机名不匹配。
 */

const ENCRYPTED_URL = /(?:https|tls|quic):\/\/[^\s'",\]}]+/g;
const PLAIN_RULES_SUFFIX = /#RULES\b/g;
const TARGET_FIELDS = new Set(['nameserver', 'fallback', 'nameserver-policy']);

function indentOf(line: string): number {
  let indent = 0;
  for (const char of line) {
    if (char === ' ') indent += 1;
    else break;
  }
  return indent;
}

function appendParams(url: string, params: string[]): string {
  if (params.length === 0) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}${params.join('&')}`;
}

function hasProxyParam(url: string): boolean {
  return /[?&]proxy=/.test(url);
}

interface UrlTransform {
  readonly url: string;
  readonly usesRules: boolean;
}

function transformEncryptedUrl(raw: string, forceDirect: boolean): UrlTransform {
  const hash = raw.indexOf('#');
  if (hash < 0) {
    if (!forceDirect || hasProxyParam(raw)) return { url: raw, usesRules: false };
    return { url: appendParams(raw, ['proxy=DIRECT']), usesRules: false };
  }
  const base = raw.slice(0, hash);
  const fragment = raw.slice(hash + 1);
  if (fragment.length === 0) {
    const next = forceDirect && !hasProxyParam(base) ? appendParams(base, ['proxy=DIRECT']) : base;
    return { url: next, usesRules: false };
  }
  // 保留 meow-rs 自己的 #SNI 写法（域名或 IPv6 字面量），避免破坏已有配置。
  if (
    !fragment.includes('&') &&
    !fragment.includes('=') &&
    (fragment.includes('.') || fragment.includes(':'))
  ) {
    const next = forceDirect && !hasProxyParam(base) ? appendParams(base, ['proxy=DIRECT']) : base;
    return { url: `${next}#${fragment}`, usesRules: false };
  }
  const params: string[] = [];
  let proxyTag = '';
  let usesRules = false;
  for (const part of fragment.split('&')) {
    const trimmed = part.trim();
    if (trimmed.length === 0) continue;
    const eq = trimmed.indexOf('=');
    if (eq >= 0) {
      const key = trimmed.slice(0, eq).trim().toLowerCase();
      const value = trimmed.slice(eq + 1).trim();
      if (key === 'h3') params.push(`h3=${encodeURIComponent(value)}`);
      continue;
    }
    if (proxyTag.length === 0) proxyTag = trimmed;
  }
  if (proxyTag.length > 0) {
    if (proxyTag.toUpperCase() === 'RULES') {
      usesRules = true;
    } else {
      params.unshift(`proxy=${encodeURIComponent(proxyTag)}`);
    }
  } else if (forceDirect && !hasProxyParam(base)) {
    params.unshift('proxy=DIRECT');
  }
  return { url: appendParams(base, params), usesRules };
}

function lineUsesRules(line: string): boolean {
  const matches = line.match(ENCRYPTED_URL) ?? [];
  for (const raw of matches) {
    if (transformEncryptedUrl(raw, false).usesRules) return true;
  }
  return line.includes('#RULES');
}

function looksLikePlainNameserver(value: string): boolean {
  const v = value.trim();
  if (v.length === 0 || v.includes('#') || hasProxyParam(v)) return false;
  if (/^(?:udp|tcp):\/\//i.test(v)) return true;
  if (v.includes('://')) return false;
  if (/^\[[0-9a-fA-F:]+\](?::\d+)?$/.test(v)) return true;
  return /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*(?::\d+)?$/.test(v);
}

function transformDnsLine(line: string, forceDirect: boolean): string {
  let output = line.replace(ENCRYPTED_URL, (raw: string): string => {
    return transformEncryptedUrl(raw, forceDirect).url;
  });
  if (output.includes('#RULES')) {
    output = output.replace(PLAIN_RULES_SUFFIX, '');
  }
  if (!forceDirect) return output;
  output = output.replace(/(['"])([^'"]*)\1/g, (whole: string, quote: string, value: string): string => {
    if (!looksLikePlainNameserver(value)) return whole;
    return `${quote}${value}#DIRECT${quote}`;
  });
  const item = /^(\s*-\s+)([^'"\s#]+)(\s*(?:#.*)?)$/.exec(output);
  if (item !== null && looksLikePlainNameserver(item[2])) {
    return `${item[1]}${item[2]}#DIRECT${item[3]}`;
  }
  return output;
}

export function normalizeMihomoDnsConfig(content: string): string {
  const lines = content.split(/\r?\n/);
  const dnsStart = lines.findIndex(
    (line: string) => indentOf(line) === 0 && /^dns:\s*(?:#.*)?$/.test(line.trim()),
  );
  if (dnsStart < 0) return content;

  let dnsEnd = lines.length;
  for (let i = dnsStart + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    if (indentOf(lines[i]) === 0) {
      dnsEnd = i;
      break;
    }
  }

  let childIndent = -1;
  for (let i = dnsStart + 1; i < dnsEnd; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const indent = indentOf(lines[i]);
    if (indent > 0) {
      childIndent = indent;
      break;
    }
  }
  if (childIndent < 0) childIndent = 2;

  let respectRulesIndex = -1;
  let originalRespectRules = false;
  let usesRules = false;
  for (let i = dnsStart + 1; i < dnsEnd; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const respect = /^(\s*)respect-rules\s*:\s*(true|false)\b/.exec(line);
    if (respect !== null && indentOf(line) === childIndent) {
      respectRulesIndex = i;
      originalRespectRules = respect[2] === 'true';
    }
    if (lineUsesRules(line)) usesRules = true;
  }

  const enableRespectRules = usesRules && !originalRespectRules;
  let field = '';
  for (let i = dnsStart + 1; i < dnsEnd; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const indent = indentOf(line);
    const keyMatch = /^([A-Za-z0-9_-]+)\s*:/.exec(trimmed);
    if (keyMatch !== null && indent === childIndent) field = keyMatch[1];
    const forceDirect = enableRespectRules && TARGET_FIELDS.has(field);
    lines[i] = transformDnsLine(line, forceDirect);
  }

  if (enableRespectRules) {
    if (respectRulesIndex >= 0) {
      const indent = ' '.repeat(indentOf(lines[respectRulesIndex]));
      lines[respectRulesIndex] = `${indent}respect-rules: true`;
    } else {
      lines.splice(dnsStart + 1, 0, `${' '.repeat(childIndent)}respect-rules: true`);
    }
  }

  return lines.join('\n');
}
