import { describe, expect, it } from 'vitest';
import {
  explainRuleMatch,
  parseRuleProviders,
  ruleProviderStatuses,
  validateRuleProviderPayload,
} from '../src/rule-providers';

const CONFIG = `
rule-providers:
  ads:
    type: http
    behavior: classical
    url: https://rules.example.com/ads.yaml
    interval: 86400
    path: ./ruleset/ads.yaml
    proxy: DIRECT
  local:
    type: file
    behavior: domain
    format: text
    path: ./rules/local.txt
rules:
  - RULE-SET,ads,REJECT
`;

describe('rule-provider 管理与匹配解释', () => {
  it('parses rule-provider definitions without mutating rules', () => {
    const defs = parseRuleProviders(CONFIG);
    expect(defs).toHaveLength(2);
    expect(defs[0]).toEqual({
      name: 'ads',
      type: 'http',
      behavior: 'classical',
      format: 'yaml',
      url: 'https://rules.example.com/ads.yaml',
      path: './ruleset/ads.yaml',
      interval: 86400,
      proxy: 'DIRECT',
    });
    expect(defs[1].format).toBe('text');
    expect(parseRuleProviders('mode: rule\n')).toEqual([]);
  });

  it('derives status from cache/failures without fabricating success', () => {
    const defs = parseRuleProviders(CONFIG);
    expect(ruleProviderStatuses(defs, {}).map((item) => item.state)).toEqual(['pending', 'pending']);
    const updated = ruleProviderStatuses(defs, { 'rule:ads': 'payload: []' }, {});
    expect(updated[0].state).toBe('updated');
    expect(updated[0].detail).toContain('11');
    const failed = ruleProviderStatuses(defs, { 'rule:ads': 'old' }, { ads: 'HTTP 500' });
    expect(failed[0].state).toBe('failed');
    expect(failed[0].detail).toBe('HTTP 500');
  });

  it('explains matches from real connection records and rejects invalid payloads', () => {
    const base = {
      sessionId: 's', connectionId: 'c', cursor: 1, closed: false, network: 'tcp',
      authority: 'ads.example:443', host: 'ads.example', hostSource: 'sni' as const,
      dstIp: '1.2.3.4', dstPort: 443, leaf: 'REJECT', action: 'reject' as const,
      blocked: true, rule: 'RULE-SET', rulePayload: 'ads', chains: ['REJECT'],
      start: '', end: '', upload: 1, download: 2, notes: [],
    };
    expect(explainRuleMatch(base)).toBe('命中 RULE-SET,ads → 拒绝 REJECT');
    expect(explainRuleMatch({ ...base, action: 'proxy', blocked: false, leaf: 'HK', rule: 'DOMAIN', rulePayload: 'example.com' }))
      .toBe('命中 DOMAIN,example.com → 代理 HK');
    expect(validateRuleProviderPayload('payload:\n  - example.com')).toContain('payload');
    expect(() => validateRuleProviderPayload('   ')).toThrow();
    expect(() => validateRuleProviderPayload('<html>error</html>')).toThrow();
  });
});
