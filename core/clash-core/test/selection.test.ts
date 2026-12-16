import { describe, expect, it } from 'vitest';
import { parseClashConfig } from '../src/config';
import { normalizeSelections, selectionGroups } from '../src/selection';
import { expandProxyProviders } from '../src/providers';
import { withGlobalGroup } from '../src/mode';

const CONFIG = `
mode: rule
proxies:
  - name: hk
    type: ss
    server: hk.example.com
    port: 8388
  - name: jp
    type: vmess
    server: jp.example.com
    port: 443
proxy-groups:
  - name: PROXY
    type: select
    proxies: [hk, jp, DIRECT]
  - name: Auto
    type: url-test
    proxies: [hk, jp]
  - name: SUB
    type: select
    proxies: [PROXY, REJECT]
rules:
  - MATCH,PROXY
`;

describe('selectionGroups', () => {
  it('lists only select groups with resolved details', () => {
    const groups = selectionGroups(parseClashConfig(CONFIG));
    expect(groups.map((group) => group.name)).toEqual(['PROXY', 'SUB']);
    expect(groups[0].options).toEqual([
      { name: 'hk', detail: 'ss · hk.example.com:8388', testable: true },
      { name: 'jp', detail: 'vmess · jp.example.com:443', testable: true },
      { name: 'DIRECT', detail: '内置策略', testable: false },
    ]);
    expect(groups[1].options[0]).toEqual({
      name: 'PROXY',
      detail: '策略组 · select',
      testable: true,
    });
    expect(groups[1].options[1]).toEqual({
      name: 'REJECT',
      detail: '内置策略',
      testable: false,
    });
  });

  it('defaults to the first member when no valid selection is stored', () => {
    const config = parseClashConfig(CONFIG);
    expect(selectionGroups(config)[0].selected).toBe('hk');
    expect(selectionGroups(config, { PROXY: 'jp' })[0].selected).toBe('jp');
    expect(selectionGroups(config, { PROXY: 'missing' })[0].selected).toBe('hk');
  });

  it('reads inline-map groups used by many subscriptions', () => {
    const config = parseClashConfig(
      'proxy-groups:\n  - {name: 节点选择, type: select, proxies: [DIRECT, REJECT]}\n',
    );
    const groups = selectionGroups(config);
    expect(groups.map((group) => group.name)).toEqual(['节点选择']);
    expect(groups[0].options.map((option) => option.name)).toEqual(['DIRECT', 'REJECT']);
  });

  it('ignores groups that are not manually selectable or have no members', () => {
    const groups = selectionGroups(parseClashConfig(CONFIG));
    expect(groups.some((group) => group.name === 'Auto')).toBe(false);
    const empty = parseClashConfig('proxy-groups:\n  - name: Empty\n    type: select\n    proxies: []\n');
    expect(selectionGroups(empty)).toEqual([]);
  });

  it('normalizes stale selections, persists fallback target and drops unknown groups', () => {
    const config = parseClashConfig(CONFIG);
    const normalized = normalizeSelections(config, {
      PROXY: 'missing',
      SUB: 'REJECT',
      REMOVED: 'old-node',
    });
    expect(normalized.selections).toEqual({ PROXY: 'hk', SUB: 'REJECT' });
    expect(normalized.changed).toBe(true);
    expect(normalized.fallbacks).toEqual([
      {
        group: 'PROXY',
        from: 'missing',
        to: 'hk',
        reason: '策略组 PROXY 的已保存选择不在当前成员中，已回退为 hk',
      },
    ]);
    const stable = normalizeSelections(config, { PROXY: 'jp' });
    expect(stable.selections).toEqual({ PROXY: 'jp' });
    expect(stable.changed).toBe(false);
    expect(stable.fallbacks).toEqual([]);
  });

  it('normalizes provider-expanded members and GLOBAL selections', () => {
    const config = parseClashConfig(`
proxy-providers:
  p: {type: file, path: ./p.yaml}
proxy-groups:
  - name: PROXY
    type: select
    use: [p]
    proxies: [DIRECT]
`);
    const expanded = expandProxyProviders(config, {
      p: 'proxies:\n  - {name: node-a, type: ss, server: a.example.com, port: 8388}\n  - {name: node-b, type: ss, server: b.example.com, port: 8388}\n',
    }).config;
    const withGlobal = withGlobalGroup(expanded);
    const normalized = normalizeSelections(withGlobal, {
      PROXY: 'node-b',
      GLOBAL: 'gone-node',
    });
    expect(normalized.selections.PROXY).toBe('node-b');
    expect(normalized.selections.GLOBAL).toBe('PROXY');
    expect(normalized.fallbacks.map((item) => item.group)).toEqual(['GLOBAL']);
  });
});
