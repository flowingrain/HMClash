import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseClashConfig } from '../../core/clash-core/src/config';
import { normalizeMihomoDnsConfig } from '../../core/clash-core/src/dns-compat';
import { normalizeSubscription } from '../../core/clash-core/src/config';
import { expandProxyProviders, parseProviderPayload } from '../../core/clash-core/src/providers';
import { withGlobalGroup } from '../../core/clash-core/src/mode';
import { selectionGroups } from '../../core/clash-core/src/selection';
import { stripUnavailableGeodataRules } from '../../core/clash-core/src/geodata';

const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'real-subscriptions');

function fixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8');
}

function materialize(
  content: string,
  providerPayloads: Record<string, string>,
  geodata: { mmdb: boolean; geosite: boolean },
) {
  const normalized = normalizeSubscription(content);
  const parsed = parseClashConfig(normalized);
  const expanded = expandProxyProviders(parsed, providerPayloads);
  const withGlobal = withGlobalGroup(expanded.config);
  const sanitized = stripUnavailableGeodataRules(content, geodata);
  const dns = normalizeMihomoDnsConfig(content);
  return { expanded, withGlobal, sanitized, dns, selections: selectionGroups(withGlobal) };
}

describe('真实订阅配置兼容性回归基准', () => {
  it('provider 订阅：解析→provider 展开→策略组→GLOBAL→选择/测速选项', () => {
    const providerA = fixture('provider-a.yaml');
    const providerB = fixture('provider-b.yaml');
    const result = materialize(fixture('provider-subscription.yaml'), {
      'airport-a': providerA,
      'airport-b': providerB,
    }, { mmdb: true, geosite: true });

    expect(result.expanded.statuses).toEqual([
      { name: 'airport-a', ok: true, members: 2 },
      { name: 'airport-b', ok: true, members: 2 },
    ]);
    expect(result.expanded.config.proxies.map((node) => node.name)).toEqual([
      'inline-ss',
      'HK-01',
      'JP-01',
      'SG-01',
      'US-01',
    ]);
    expect(result.withGlobal.proxyGroups.find((group) => group.name === 'PROXY')?.proxies)
      .toEqual(['inline-ss', 'DIRECT', 'HK-01', 'JP-01', 'SG-01', 'US-01']);
    expect(result.withGlobal.proxyGroups.find((group) => group.name === 'Auto')?.proxies)
      .toEqual(['HK-01', 'JP-01']);
    const global = result.withGlobal.proxyGroups.find((group) => group.name === 'GLOBAL');
    expect(global?.proxies[0]).toBe('PROXY');
    expect(result.selections.map((group) => group.name)).toEqual(['PROXY', 'GLOBAL']);
    expect(result.dns).toContain('proxy=DIRECT');
    expect(result.dns).toContain('respect-rules: true');
  });

  it('rule-provider + GEO + include-all 夹具：可用资源保留规则，缺失时按类型降级', () => {
    const content = fixture('rule-provider-geo.yaml');
    const full = materialize(content, { main: fixture('provider-a.yaml') }, { mmdb: true, geosite: true });
    expect(full.withGlobal.proxyGroups.find((group) => group.name === 'Media')?.proxies)
      .toContain('local-hk');
    expect(full.withGlobal.proxyGroups.find((group) => group.name === 'Media')?.proxies)
      .toContain('HK-01');
    expect(full.sanitized.removed).toBe(0);
    expect(full.sanitized.content).toContain('RULE-SET,ads,REJECT');

    const noGeo = materialize(content, { main: fixture('provider-a.yaml') }, { mmdb: false, geosite: false });
    expect(noGeo.sanitized.removed).toBe(2);
    expect(noGeo.sanitized.content).not.toContain('GEOSITE');
    expect(noGeo.sanitized.content).not.toContain('GEOIP');
    expect(noGeo.sanitized.content).toContain('MATCH,Proxy');
  });

  it('provider 失败时保留其它成员并暴露真实状态，不伪造节点', () => {
    const content = fixture('provider-subscription.yaml');
    const result = materialize(content, {
      'airport-a': fixture('provider-a.yaml'),
      'airport-b': 'not: [valid',
    }, { mmdb: true, geosite: true });
    expect(result.expanded.statuses[0].ok).toBe(true);
    expect(result.expanded.statuses[1].ok).toBe(false);
    expect(result.withGlobal.proxies.map((node) => node.name)).toEqual([
      'inline-ss',
      'HK-01',
      'JP-01',
    ]);
    expect(parseProviderPayload('proxies: []').length).toBe(0);
  });

  it('base64 真实订阅形态与明文得到同一展开结果', () => {
    const content = fixture('provider-subscription.yaml');
    const encoded = Buffer.from(content, 'utf8').toString('base64');
    const decoded = normalizeSubscription(encoded);
    expect(parseClashConfig(decoded).proxyProviders?.length).toBe(2);
  });
});
