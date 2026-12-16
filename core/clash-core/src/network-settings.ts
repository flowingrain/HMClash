/** DNS / IPv6 设置：校验并真实改写下发给内核的配置文本。 */

export interface NetworkSettings {
  /** true 强制启用 IPv6；false 关闭；null 沿用订阅配置。 */
  readonly ipv6: boolean | null;
  /** 自定义 DNS 服务器（逗号/空格/换行分隔）；空串沿用订阅配置。 */
  readonly customDns: string;
}

export interface DnsValidation {
  readonly servers: readonly string[];
  readonly error: string;
}

export const DEFAULT_NETWORK_SETTINGS: NetworkSettings = { ipv6: null, customDns: '' };

const DNS_SERVER = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-fA-F:]+\]|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)(?::\d{1,5})?$|^(?:https|tls|quic|udp|tcp):\/\/[^\s'"]+$/i;

export function validateDnsServers(text: string): DnsValidation {
  const tokens = text.split(/[\s,;]+/).map((item) => item.trim()).filter((item) => item.length > 0);
  for (const server of tokens) {
    if (!DNS_SERVER.test(server)) {
      return { servers: [], error: `无效的 DNS 服务器：${server}` };
    }
  }
  return { servers: tokens, error: '' };
}

function setTopLevelLine(lines: string[], key: string, value: string): string[] {
  const pattern = new RegExp(`^${key}\\s*:`);
  const output: string[] = [];
  let replaced = false;
  for (const line of lines) {
    if (pattern.test(line)) {
      if (!replaced) output.push(`${key}: ${value}`);
      replaced = true;
    } else {
      output.push(line);
    }
  }
  if (!replaced) {
    output.push(`${key}: ${value}`);
  }
  return output;
}

function applyCustomDns(lines: string[], servers: readonly string[]): string[] {
  if (servers.length === 0) return lines;
  const dnsIndex = lines.findIndex((line) => /^dns:\s*(?:#.*)?$/.test(line));
  const block = ['  enable: true', '  nameserver:'].concat(servers.map((server) => `    - ${server}`));
  if (dnsIndex < 0) {
    return ['dns:'].concat(block).concat(lines);
  }
  const output: string[] = [];
  let index = 0;
  while (index < lines.length) {
    output.push(lines[index]);
    if (index === dnsIndex) {
      // 跳过旧 nameserver 段并插入新列表；保留 dns 下其它字段。
      let cursor = index + 1;
      while (cursor < lines.length) {
        const line = lines[cursor];
        if (line.trim().length > 0 && !/^\s/.test(line)) break;
        if (/^\s+nameserver:\s*$/.test(line)) {
          cursor += 1;
          while (cursor < lines.length) {
            const child = lines[cursor];
            if (child.trim().length === 0 || /^\s+-/.test(child)) {
              cursor += 1;
              continue;
            }
            break;
          }
          continue;
        }
        output.push(line);
        cursor += 1;
      }
      for (const item of block) {
        if (item.trim() === 'enable: true') {
          const hasEnable = lines.some((line) => /^\s+enable\s*:/.test(line));
          if (!hasEnable) output.push(item);
          continue;
        }
        output.push(item);
      }
      index = cursor;
      continue;
    }
    index += 1;
  }
  return output;
}

/** 把应用设置写入 Clash YAML；未设置的字段沿用订阅原值。 */
export function applyNetworkSettings(content: string, settings: NetworkSettings): string {
  let lines = content.split(/\r?\n/);
  if (settings.ipv6 !== null) {
    lines = setTopLevelLine(lines, 'ipv6', settings.ipv6 ? 'true' : 'false');
  }
  const validation = validateDnsServers(settings.customDns);
  if (validation.error.length > 0) throw new Error(validation.error);
  lines = applyCustomDns(lines, validation.servers);
  return lines.join('\n');
}
