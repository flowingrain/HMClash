import { describe, expect, it } from 'vitest';
import { parseClashConfig } from '../src/config';
import {
  buildGlobalGroup,
  effectiveGlobalSelection,
  globalModeIssue,
  globalModeNotice,
  withGlobalGroup,
} from '../src/mode';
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
rules:
  - DOMAIN-SUFFIX,example.com,PROXY
  - MATCH,DIRECT
`;

describe('global mode semantics', () => {
  it('builds GLOBAL selector from all usable members with primary first', () => {
    const config = parseClashConfig(CONFIG);
    const group = buildGlobalGroup(config);
    expect(group.name).toBe('GLOBAL');
    expect(group.type).toBe('select');
    // MATCH,DIRECT 不是可用代理，回落到首个策略组 PROXY。
    expect(group.proxies[0]).toBe('PROXY');
    expect(group.proxies).toContain('hk');
    expect(group.proxies).toContain('jp');
    expect(group.proxies).toContain('DIRECT');
    expect(group.proxies).toContain('REJECT');
  });

  it('uses the last valid MATCH target as primary and includes GLOBAL in select UI', () => {
    const config = parseClashConfig(CONFIG.replace('MATCH,DIRECT', 'MATCH,jp'));
    expect(buildGlobalGroup(config).proxies[0]).toBe('jp');
    const withGlobal = withGlobalGroup(config);
    expect(withGlobal.proxyGroups.some((group) => group.name === 'GLOBAL')).toBe(true);
    expect(selectionGroups(withGlobal).map((group) => group.name)).toEqual(['PROXY', 'GLOBAL']);
    // 重复调用不重复添加
    expect(withGlobalGroup(withGlobal).proxyGroups.filter((group) => group.name === 'GLOBAL')).toHaveLength(1);
  });

  it('keeps a declared GLOBAL selector unchanged', () => {
    const config = parseClashConfig(
      `${CONFIG}\n  - name: GLOBAL\n    type: select\n    proxies: [hk, DIRECT]\n`,
    );
    // 上面的缩进会让 GLOBAL 落在 rules 后不合法，改用独立配置验证显式声明。
    const declared = parseClashConfig(`
proxies:
  - {name: hk, type: ss, server: hk.example.com, port: 8388}
proxy-groups:
  - {name: GLOBAL, type: select, proxies: [hk, DIRECT]}
`);
    expect(withGlobalGroup(declared).proxyGroups).toHaveLength(1);
    expect(buildGlobalGroup(config).name).toBe('GLOBAL');
  });

  it('rejects global mode without any proxy and allows explicit DIRECT', () => {
    const noProxy = parseClashConfig('mode: rule\nrules:\n  - MATCH,DIRECT\n');
    expect(globalModeIssue(noProxy, 'global')).toContain('没有可用代理');
    expect(globalModeIssue(noProxy, 'rule')).toBeNull();

    const config = parseClashConfig(CONFIG);
    expect(globalModeIssue(config, 'global')).toBeNull();
    expect(globalModeNotice(config, 'global')).toContain('PROXY');

    const explicitDirect = globalModeIssue(config, 'global', { GLOBAL: 'DIRECT' });
    expect(explicitDirect).toBeNull();
    expect(effectiveGlobalSelection(config, { GLOBAL: 'DIRECT' })).toBe('DIRECT');
    expect(globalModeNotice(config, 'global', { GLOBAL: 'DIRECT' })).toContain('显式走 DIRECT');

    expect(globalModeIssue(config, 'global', { GLOBAL: 'REJECT' })).toContain('REJECT');
    expect(globalModeIssue(config, 'global', { GLOBAL: 'missing' })).toBeNull();
    expect(effectiveGlobalSelection(config, { GLOBAL: 'missing' })).toBe('PROXY');
  });
});
