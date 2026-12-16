import { describe, expect, it } from 'vitest';
import { normalizeMihomoDnsConfig } from '../src/dns-compat';

describe('normalizeMihomoDnsConfig', () => {
  it('converts mihomo DNS proxy tags and enables respect-rules for #RULES', () => {
    const source = [
      'dns:',
      '    enable: true',
      "    proxy-server-nameserver: ['https://223.5.5.5/dns-query#DIRECT']",
      "    direct-nameserver: ['https://223.6.6.6/dns-query#DIRECT']",
      "    nameserver-policy: { 'geosite:cn': ['https://218.30.118.6/dns-query#DIRECT'] }",
      "    nameserver: ['https://1.1.1.1/dns-query#RULES', 'https://1.0.0.1/dns-query#RULES']",
      'proxies:',
      '    - { name: a, type: vless, server: example.com, port: 443, uuid: x }',
      '',
    ].join('\n');
    const result = normalizeMihomoDnsConfig(source);
    expect(result).toContain('    respect-rules: true');
    expect(result).toContain("'https://223.5.5.5/dns-query?proxy=DIRECT'");
    expect(result).toContain("'https://223.6.6.6/dns-query?proxy=DIRECT'");
    expect(result).toContain("'https://218.30.118.6/dns-query?proxy=DIRECT'");
    expect(result).toContain("'https://1.1.1.1/dns-query', 'https://1.0.0.1/dns-query'");
    expect(result).not.toContain('#RULES');
    expect(result).not.toContain('#DIRECT');
  });

  it('flags untagged main/fallback/policy entries as DIRECT when respect-rules is enabled', () => {
    const source = [
      'dns:',
      '  enable: true',
      '  respect-rules: false',
      "  nameserver: ['https://1.1.1.1/dns-query', 'https://1.0.0.1/dns-query#RULES', 'udp://9.9.9.9:53']",
      "  fallback: ['tls://8.8.4.4']",
      "  default-nameserver: ['223.5.5.5']",
      '',
    ].join('\n');
    const result = normalizeMihomoDnsConfig(source);
    expect(result).toContain('  respect-rules: true');
    expect(result).toContain("'https://1.1.1.1/dns-query?proxy=DIRECT'");
    expect(result).toContain("'https://1.0.0.1/dns-query'");
    expect(result).toContain("'udp://9.9.9.9:53#DIRECT'");
    expect(result).toContain("'tls://8.8.4.4?proxy=DIRECT'");
    expect(result).toContain("'223.5.5.5'");
  });

  it('keeps meow-rs #SNI fragments and h3 params, and handles arbitrary proxy tags', () => {
    const source = [
      'dns:',
      '  enable: true',
      "  nameserver: ['https://1.1.1.1/dns-query#cloudflare-dns.com', 'https://8.8.8.8/dns-query#Proxy', 'https://9.9.9.9/dns-query#DIRECT&h3=true']",
      '',
    ].join('\n');
    const result = normalizeMihomoDnsConfig(source);
    expect(result).toContain("'https://1.1.1.1/dns-query#cloudflare-dns.com'");
    expect(result).toContain("'https://8.8.8.8/dns-query?proxy=Proxy'");
    expect(result).toContain("'https://9.9.9.9/dns-query?proxy=DIRECT&h3=true'");
    expect(result).not.toContain('respect-rules');
  });

  it('leaves configs without a dns block or with plain #DIRECT untouched', () => {
    const noDns = 'mode: rule\nrules:\n  - MATCH,DIRECT\n';
    expect(normalizeMihomoDnsConfig(noDns)).toBe(noDns);
    const plainDirect = [
      'dns:',
      '  enable: true',
      "  nameserver: ['udp://8.8.8.8:53#DIRECT']",
      '',
    ].join('\n');
    expect(normalizeMihomoDnsConfig(plainDirect)).toBe(plainDirect);
  });
});
