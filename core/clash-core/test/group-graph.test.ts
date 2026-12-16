import { describe, expect, it } from 'vitest';
import { parseClashConfig } from '../src/config';
import { describeGroupGraphIssue, validateGroupGraph } from '../src/group-graph';
import { buildGlobalGroup, withGlobalGroup } from '../src/mode';

describe('策略组图校验', () => {
  it('accepts nested groups, builtins and proxy members', () => {
    const config = parseClashConfig(`
proxies:
  - {name: hk, type: ss, server: hk.example.com, port: 8388}
proxy-groups:
  - {name: PROXY, type: select, proxies: [Auto, hk, DIRECT, REJECT]}
  - {name: Auto, type: url-test, proxies: [hk]}
`);
    const result = validateGroupGraph(config);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('detects direct/indirect cycles and duplicate group names', () => {
    const config = parseClashConfig(`
proxies:
  - {name: hk, type: ss, server: hk.example.com, port: 8388}
proxy-groups:
  - {name: A, type: select, proxies: [B]}
  - {name: B, type: select, proxies: [C]}
  - {name: C, type: select, proxies: [A]}
  - {name: Dup, type: select, proxies: [hk]}
  - {name: Dup, type: select, proxies: [hk]}
`);
    const result = validateGroupGraph(config);
    expect(result.ok).toBe(false);
    expect(result.cycles).toHaveLength(1);
    expect(result.cycles[0].join('->')).toContain('A');
    expect(result.duplicateGroups).toEqual(['Dup']);
    expect(describeGroupGraphIssue(result)).toContain('策略组');
  });

  it('detects dangling members and auto-GLOBAL cycle when undeclared GLOBAL is referenced', () => {
    const dangling = parseClashConfig(`
proxy-groups:
  - {name: PROXY, type: select, proxies: [missing-node, DIRECT]}
`);
    expect(validateGroupGraph(dangling).danglingMembers).toEqual(['PROXY -> missing-node']);

    const implicitGlobal = parseClashConfig(`
proxies:
  - {name: hk, type: ss, server: hk.example.com, port: 8388}
proxy-groups:
  - {name: PROXY, type: select, proxies: [GLOBAL, hk]}
`);
    const withGlobal = withGlobalGroup(implicitGlobal);
    expect(buildGlobalGroup(implicitGlobal).proxies).toContain('PROXY');
    const result = validateGroupGraph(withGlobal);
    expect(result.ok).toBe(false);
    expect(result.cycles.some((cycle) => cycle.includes('GLOBAL'))).toBe(true);
  });
});
