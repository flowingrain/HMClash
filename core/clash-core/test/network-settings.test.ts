import { describe, expect, it } from 'vitest';
import {
  applyNetworkSettings,
  validateDnsServers,
} from '../src/network-settings';
import { parseClashConfig } from '../src/config';

describe('DNS / IPv6 设置', () => {
  it('validates and parses DNS server list', () => {
    expect(validateDnsServers('1.1.1.1, 8.8.8.8:53 tls://dot.example.com#DIRECT')).toEqual({
      servers: ['1.1.1.1', '8.8.8.8:53', 'tls://dot.example.com#DIRECT'],
      error: '',
    });
    expect(validateDnsServers('').servers).toEqual([]);
    expect(validateDnsServers('not a dns').error).toContain('无效的 DNS');
    expect(validateDnsServers('http://plain.example.com').error).toContain('无效的 DNS');
  });

  it('writes ipv6 and custom DNS into config without dropping other fields', () => {
    const source = 'mode: rule\ndns:\n  enable: true\n  fallback:\n    - 9.9.9.9\nproxies:\n  - name: hk\n    type: ss\n    server: hk.example.com\n    port: 8388\nrules:\n  - MATCH,PROXY\n';
    const result = applyNetworkSettings(source, { ipv6: true, customDns: '1.1.1.1, tls://dot.example.com#DIRECT' });
    const config = parseClashConfig(result);
    expect(config.mode).toBe('rule');
    expect(config.proxies).toHaveLength(1);
    expect(result).toContain('ipv6: true');
    expect(result).toContain('- 1.1.1.1');
    expect(result).toContain('- tls://dot.example.com#DIRECT');
    expect(result).toContain('fallback:');
    expect(result).toContain('9.9.9.9');
    expect(result.match(/nameserver:/g)).toHaveLength(1);
  });

  it('keeps original config when settings are unset and creates dns block when missing', () => {
    const source = 'mode: rule\nipv6: false\n';
    expect(applyNetworkSettings(source, { ipv6: null, customDns: '' })).toBe(source);
    expect(applyNetworkSettings(source, { ipv6: false, customDns: '' })).toBe(source);
    const withIpv6 = applyNetworkSettings(source, { ipv6: true, customDns: '' });
    expect(withIpv6.match(/^ipv6:/gm)).toHaveLength(1);
    expect(withIpv6).toContain('ipv6: true');
    const withDns = applyNetworkSettings(source, { ipv6: null, customDns: '8.8.8.8' });
    expect(withDns).toContain('dns:');
    expect(withDns).toContain('- 8.8.8.8');
  });
});
