import { describe, expect, it } from 'vitest';
import { parseKernelGroups, resolveEffectiveOutbound } from '../src/group-state';

const RAW = JSON.stringify({
  groups: [
    {
      name: 'PROXY',
      type: 'Selector',
      current: 'Auto',
      members: ['Auto', 'HK', 'DIRECT'],
      alive: true,
      delay: 0,
      testUrl: '',
      memberStates: [
        { name: 'HK', alive: true, delay: 45 },
        { name: 'JP', alive: false, delay: 0 },
      ],
    },
    {
      name: 'Auto',
      type: 'URLTest',
      current: 'HK',
      members: ['HK', 'JP'],
      alive: true,
      delay: 45,
      testUrl: 'http://www.gstatic.com/generate_204',
      memberStates: [
        { name: 'HK', alive: true, delay: 45 },
        { name: 'JP', alive: false, delay: 0 },
      ],
    },
    {
      name: 'Balance',
      type: 'LoadBalance',
      current: 'HK',
      members: ['HK', 'JP'],
      alive: true,
      delay: 45,
      testUrl: '',
      memberStates: [],
    },
    {
      name: 'GLOBAL',
      type: 'Selector',
      current: 'DIRECT',
      members: ['PROXY', 'DIRECT', 'REJECT'],
      alive: true,
      delay: 0,
      testUrl: '',
      memberStates: [],
    },
  ],
});

describe('策略组运行快照与最终出口', () => {
  it('parses kernel group snapshots with member health', () => {
    const groups = parseKernelGroups(RAW);
    expect(groups.map((group) => group.name)).toEqual(['PROXY', 'Auto', 'Balance', 'GLOBAL']);
    expect(groups[0].memberStates[0]).toEqual({ name: 'HK', alive: true, delay: 45 });
    expect(groups[1].type).toBe('URLTest');
    expect(() => parseKernelGroups('bad')).toThrow();
  });

  it('resolves nested select/auto chain to actual outbound', () => {
    const groups = parseKernelGroups(RAW);
    const resolved = resolveEffectiveOutbound(groups, 'PROXY');
    expect(resolved.kind).toBe('node');
    expect(resolved.outbound).toBe('HK');
    expect(resolved.chain).toEqual(['PROXY', 'Auto', 'HK']);
    const direct = resolveEffectiveOutbound(groups, 'GLOBAL');
    expect(direct.kind).toBe('builtin');
    expect(direct.outbound).toBe('DIRECT');
  });

  it('does not pretend load-balance has a single current node and detects cycles', () => {
    const groups = parseKernelGroups(RAW);
    const balanced = resolveEffectiveOutbound(groups, 'Balance');
    expect(balanced.kind).toBe('multi');
    expect(balanced.outbound).toBe('负载均衡');
    const cyclic = [
      { name: 'A', type: 'Selector', current: 'B', members: ['B'], alive: true, delay: 0, testUrl: '', memberStates: [] },
      { name: 'B', type: 'Selector', current: 'A', members: ['A'], alive: true, delay: 0, testUrl: '', memberStates: [] },
    ];
    const loop = resolveEffectiveOutbound(cyclic, 'A');
    expect(loop.kind).toBe('unknown');
    expect(loop.reason).toContain('循环');
  });
});
