import { describe, expect, it } from 'vitest';
import { parseClashConfig } from '../src/config';
import {
  expandProxyProviders,
  parseProviderPayload,
  proxyProviderNames,
} from '../src/providers';
import { selectionGroups } from '../src/selection';

const CONFIG = `
mode: rule
proxy-providers:
  airport:
    type: http
    url: https://example.com/provider.yaml
    interval: 86400
    path: ./providers/airport.yaml
  local:
    type: file
    path: ./providers/local.yaml
proxies:
  - name: direct-node
    type: ss
    server: direct.example.com
    port: 8388
proxy-groups:
  - name: PROXY
    type: select
    use: [airport, local]
    proxies: [DIRECT]
  - name: Auto
    type: url-test
    use: [airport]
  - name: ALL
    type: select
    include-all: true
    proxies: [duplicate]
rules:
  - MATCH,PROXY
`;

const AIRPORT = `
proxies:
  - name: hk
    type: vmess
    server: hk.example.com
    port: 443
  - name: jp
    type: trojan
    server: jp.example.com
    port: 443
`;

describe('proxy-providers expansion', () => {
  it('parses provider definitions and strategy group references', () => {
    const config = parseClashConfig(CONFIG);
    expect(proxyProviderNames(config)).toEqual(['airport', 'local']);
    expect(config.proxyProviders?.[0].type).toBe('http');
    expect(config.proxyProviders?.[0].interval).toBe(86400);
    expect(config.proxyProviders?.[1].path).toBe('./providers/local.yaml');
    expect(config.proxyGroups[0].use).toEqual(['airport', 'local']);
    expect(config.proxyGroups[2].includeAll).toBe(true);
  });

  it('expands provider members into proxies and groups with deduplication', () => {
    const config = parseClashConfig(CONFIG);
    const result = expandProxyProviders(config, {
      airport: AIRPORT,
      local: 'proxies:\n  - {name: jp, type: ss, server: dup.example.com, port: 1}\n  - {name: sg, type: ss, server: sg.example.com, port: 8388}\n',
    });
    expect(result.statuses).toEqual([
      { name: 'airport', ok: true, members: 2 },
      { name: 'local', ok: true, members: 1 },
    ]);
    expect(result.duplicates).toBe(1);
    expect(result.config.proxies.map((node) => node.name)).toEqual([
      'direct-node',
      'hk',
      'jp',
      'sg',
    ]);
    expect(result.config.proxyGroups[0].proxies).toEqual([
      'DIRECT',
      'hk',
      'jp',
      'sg',
    ]);
    expect(result.config.proxyGroups[1].proxies).toEqual(['hk', 'jp']);
    expect(result.config.proxyGroups[2].proxies).toContain('duplicate');
    expect(result.config.proxyGroups[2].proxies).toContain('sg');
    expect(selectionGroups(result.config)[0].options.map((option) => option.name)).toEqual([
      'DIRECT',
      'hk',
      'jp',
      'sg',
    ]);
  });

  it('reports missing or invalid providers without dropping other members', () => {
    const config = parseClashConfig(CONFIG);
    const result = expandProxyProviders(config, { airport: AIRPORT, local: '   ' });
    expect(result.statuses[0]).toEqual({ name: 'airport', ok: true, members: 2 });
    expect(result.statuses[1].ok).toBe(false);
    expect(result.statuses[1].error).toBeTruthy();
    expect(result.config.proxyGroups[0].proxies).toEqual(['DIRECT', 'hk', 'jp']);
    const missing = expandProxyProviders(config, {});
    expect(missing.statuses.every((status) => !status.ok)).toBe(true);
    expect(missing.config.proxies.map((node) => node.name)).toEqual(['direct-node']);
  });

  it('applies filter and exclude-filter', () => {
    const config = parseClashConfig(CONFIG);
    (config.proxyProviders![0] as { filter?: string }).filter = '^(hk|jp)$';
    const filtered = expandProxyProviders(config, { airport: AIRPORT, local: '' });
    expect(filtered.statuses[0].members).toBe(2);
    (config.proxyProviders![0] as { filter?: string; excludeFilter?: string }).filter = '';
    (config.proxyProviders![0] as { excludeFilter?: string }).excludeFilter = 'jp';
    const excluded = expandProxyProviders(config, { airport: AIRPORT, local: '' });
    expect(excluded.config.proxies.map((node) => node.name)).toEqual(['direct-node', 'hk']);
  });

  it('parses base64 subscription payloads and top-level proxy lists', () => {
    const base64 = Buffer.from(AIRPORT, 'utf8').toString('base64');
    expect(parseProviderPayload(base64).map((node) => node.name)).toEqual(['hk', 'jp']);
    const list = '- name: a\n  type: ss\n  server: a.example.com\n  port: 8388\n';
    expect(parseProviderPayload(list).map((node) => node.name)).toEqual(['a']);
  });
});
