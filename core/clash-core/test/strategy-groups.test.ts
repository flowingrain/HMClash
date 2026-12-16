import { describe, expect, it } from 'vitest';
import { parseClashConfig } from '../src/config';
import { parseKernelGroups } from '../src/group-state';
import { buildStrategyGroupViews, primaryGroupName } from '../src/strategy-groups';

const CONFIG = parseClashConfig(`
proxies:
  - {name: HK-01, type: ss, server: hk.example.com, port: 8388}
  - {name: JP-01, type: ss, server: jp.example.com, port: 8388}
proxy-groups:
  - name: PROXY
    type: select
    proxies: [Auto, HK-01, DIRECT]
  - name: Auto
    type: url-test
    proxies: [HK-01, JP-01]
  - name: Balance
    type: load-balance
    proxies: [HK-01, JP-01]
`);

const KERNEL = parseKernelGroups(JSON.stringify({
  groups: [
    { name: 'PROXY', type: 'Selector', current: 'Auto', members: ['Auto', 'HK-01', 'DIRECT'], alive: true, delay: 0, testUrl: '', memberStates: [] },
    { name: 'Auto', type: 'URLTest', current: 'HK-01', members: ['HK-01', 'JP-01'], alive: true, delay: 40, testUrl: 'http://www.gstatic.com/generate_204', memberStates: [{ name: 'HK-01', alive: true, delay: 40 }, { name: 'JP-01', alive: true, delay: 80 }] },
    { name: 'Balance', type: 'LoadBalance', current: 'HK-01', members: ['HK-01', 'JP-01'], alive: true, delay: 40, testUrl: '', memberStates: [] },
  ],
}));

describe('全部策略组统一视图', () => {
  it('marks only select groups selectable and exposes auto groups read-only', () => {
    const views = buildStrategyGroupViews(CONFIG, { PROXY: 'Auto' }, KERNEL);
    expect(views.map((view) => [view.name, view.type, view.selectable])).toEqual([
      ['PROXY', 'select', true],
      ['Auto', 'url-test', false],
      ['Balance', 'load-balance', false],
    ]);
    expect(views[0].effective.outbound).toBe('HK-01');
    expect(views[0].effective.chain).toEqual(['PROXY', 'Auto', 'HK-01']);
    expect(views[1].current).toBe('HK-01');
    expect(views[1].memberStates).toHaveLength(2);
    expect(views[2].effective.kind).toBe('multi');
    expect(views[2].effective.outbound).toBe('负载均衡');
  });

  it('reports offline select chains and does not invent auto group current node', () => {
    const offline = buildStrategyGroupViews(CONFIG, { PROXY: 'Auto' }, []);
    expect(offline[0].hasKernelState).toBe(false);
    expect(offline[0].effective.kind).toBe('unknown');
    expect(offline[0].effective.reason).toContain('自动策略组');
    const direct = buildStrategyGroupViews(CONFIG, { PROXY: 'DIRECT' }, []);
    expect(direct[0].effective.kind).toBe('builtin');
    expect(direct[0].effective.outbound).toBe('DIRECT');
  });

  it('selects primary group by mode', () => {
    const views = buildStrategyGroupViews(CONFIG, {}, KERNEL);
    expect(primaryGroupName(views, 'rule', 'PROXY')).toBe('PROXY');
    expect(primaryGroupName(views, 'global')).toBe('GLOBAL');
  });
});
