import { describe, expect, it } from 'vitest';
import { applyDefaultNetworkPolicy, DEFAULT_DNS_BLOCK } from '../src/default-policy';
import { parseClashConfig } from '../src/config';

const SETTINGS_AUTO = { ipv6: null, customDns: '' };

describe('默认 DNS 与国内外分流策略', () => {
  it('injects auto-managed DNS and domestic DIRECT/foreign PROXY defaults when subscription lacks them', () => {
    const source = 'mode: rule\nproxies:\n  - name: hk\n    type: ss\n    server: hk.example.com\n    port: 8388\nproxy-groups:\n  - name: PROXY\n    type: select\n    proxies: [hk]\n';
    const result = applyDefaultNetworkPolicy(source, SETTINGS_AUTO, { mmdb: true, geosite: true });
    expect(result).toContain('dns:');
    expect(result).toContain('respect-rules: true');
    expect(result).toContain('https://dns.alidns.com/dns-query');
    expect(result).toContain('https://dns.google/dns-query');
    expect(result).toContain('- DOMAIN-SUFFIX,cn,DIRECT');
    expect(result).toContain('- GEOSITE,cn,DIRECT');
    expect(result).toContain('- GEOIP,CN,DIRECT');
    expect(result).toContain('- MATCH,PROXY');
    expect(DEFAULT_DNS_BLOCK[0]).toBe('dns:');
    const config = parseClashConfig(result);
    expect(config.proxies).toHaveLength(1);
    expect(config.rules.map((rule) => rule.type)).toEqual([
      'DOMAIN-SUFFIX',
      'GEOSITE',
      'GEOIP',
      'MATCH',
    ]);
  });

  it('omits geo rules that need unavailable databases but keeps cn suffix and proxy fallback', () => {
    const source = 'proxies:\n  - {name: node, type: ss, server: a.example.com, port: 8388}\n';
    const result = applyDefaultNetworkPolicy(source, SETTINGS_AUTO, { mmdb: false, geosite: false });
    expect(result).not.toContain('GEOSITE,cn');
    expect(result).not.toContain('GEOIP,CN');
    expect(result).toContain('- DOMAIN-SUFFIX,cn,DIRECT');
    expect(result).toContain('- MATCH,node');
  });

  it('preserves explicit subscription DNS and rules without overriding', () => {
    const source = [
      'dns:',
      '  enable: true',
      '  nameserver:',
      '    - 10.0.0.53',
      'rules:',
      '  - DOMAIN-SUFFIX,corp.internal,DIRECT',
      '  - MATCH,PROXY',
      '',
    ].join('\n');
    const result = applyDefaultNetworkPolicy(source, SETTINGS_AUTO, { mmdb: true, geosite: true });
    expect(result).toBe(source);
    expect(result).toContain('10.0.0.53');
    expect(result).not.toContain('dns.alidns.com');
    expect(result).not.toContain('DOMAIN-SUFFIX,cn');
  });

  it('adds MATCH fallback to explicit rules only when absent, preserving declared rules', () => {
    const source = 'rules:\n  - DOMAIN-SUFFIX,corp.internal,DIRECT\nproxy-groups:\n  - {name: Proxy, type: select, proxies: [DIRECT]}\n';
    const result = applyDefaultNetworkPolicy(source, SETTINGS_AUTO, { mmdb: true, geosite: true });
    expect(result).toContain('- DOMAIN-SUFFIX,corp.internal,DIRECT');
    expect(result).toContain('- MATCH,Proxy');
    expect(result).not.toContain('DOMAIN-SUFFIX,cn');
    // 已有 MATCH 时不重复追加
    const again = applyDefaultNetworkPolicy(result, SETTINGS_AUTO, { mmdb: true, geosite: true });
    expect(again.match(/- MATCH,/g)).toHaveLength(1);
  });

  it('treats custom DNS and IPv6 as advanced overrides instead of injecting defaults', () => {
    const source = 'mode: rule\nproxies: [{name: n, type: ss, server: a.example.com, port: 1}]\n';
    const result = applyDefaultNetworkPolicy(
      'dns:\n  enable: true\n  nameserver:\n    - 9.9.9.9\n'.concat(source),
      { ipv6: true, customDns: '1.1.1.1, 8.8.8.8' },
      { mmdb: true, geosite: true },
    );
    expect(result).toContain('9.9.9.9');
    expect(result).not.toContain('https://dns.alidns.com/dns-query');
    // 该函数只决定默认注入，customDns/IPv6 的改写由 applyNetworkSettings 负责。
    expect(result).toContain('dns:');
  });
});
