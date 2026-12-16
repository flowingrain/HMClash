import { describe, expect, it } from 'vitest';
import {
  decodeBase64,
  newProfile,
  normalizeSubscription,
  parseClashConfig,
  parseRule,
  selectablePolicies,
} from '../src/config';

const SUBSCRIPTION = `
mode: rule
proxies:
  - name: ss1
    type: ss
    server: 1.2.3.4
    port: 8388
  - name: vmess1
    type: vmess
    server: example.com
    port: 443
proxy-groups:
  - name: PROXY
    type: select
    proxies: [ss1, vmess1, DIRECT]
rules:
  - DOMAIN-SUFFIX,google.com,PROXY
  - IP-CIDR,127.0.0.0/8,DIRECT
  - MATCH,PROXY
`;

describe('parseClashConfig', () => {
  it('parses proxies, groups and rules', () => {
    const config = parseClashConfig(SUBSCRIPTION);
    expect(config.mode).toBe('rule');
    expect(config.proxies).toHaveLength(2);
    expect(config.proxies[0].name).toBe('ss1');
    expect(config.proxies[0].port).toBe(8388);
    expect(config.proxyGroups[0].proxies).toEqual(['ss1', 'vmess1', 'DIRECT']);
    expect(config.rules).toHaveLength(3);
    expect(config.rules[2].type).toBe('MATCH');
  });

  it('returns empty config on garbage input', () => {
    const config = parseClashConfig('   ');
    expect(config.mode).toBe('rule');
    expect(config.proxies).toEqual([]);
    expect(config.rules).toEqual([]);
  });

  it('collects selectable policies', () => {
    const config = parseClashConfig(SUBSCRIPTION);
    expect(selectablePolicies(config)).toContain('PROXY');
    expect(selectablePolicies(config)).toContain('DIRECT');
    expect(selectablePolicies(config)).toContain('ss1');
  });
});

describe('subscription decoding', () => {
  it('decodes base64 yaml', () => {
    const encoded = Buffer.from('port: 7890\n', 'utf8').toString('base64');
    expect(decodeBase64(encoded)).toBe('port: 7890\n');
    expect(normalizeSubscription(encoded)).toBe('port: 7890\n');
  });

  it('keeps plain yaml unchanged', () => {
    expect(normalizeSubscription('port: 7890')).toBe('port: 7890');
  });
});

describe('newProfile', () => {
  it('keeps subscription url and update timestamp for url imports', () => {
    const profile = newProfile('sub', 'url', 'proxies: []', 'https://example.com/sub');
    expect(profile.source).toBe('url');
    expect(profile.url).toBe('https://example.com/sub');
    expect(profile.updatedAt).toBe(profile.createdAt);
  });

  it('omits url for manually imported profiles', () => {
    const profile = newProfile('manual', 'manual', 'proxies: []');
    expect(profile.url).toBeUndefined();
    expect(profile.updatedAt).toBeUndefined();
  });
});

describe('parseRule', () => {
  it('handles no-resolve', () => {
    const rule = parseRule('IP-CIDR,8.8.8.0/24,PROXY,no-resolve');
    expect(rule?.noResolve).toBe(true);
    expect(rule?.value).toBe('8.8.8.0/24');
    expect(rule?.policy).toBe('PROXY');
  });
});
