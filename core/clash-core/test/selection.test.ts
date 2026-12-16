import { describe, expect, it } from 'vitest';
import { parseClashConfig } from '../src/config';
import { selectionGroups } from '../src/selection';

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
});
