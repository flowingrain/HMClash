import { describe, expect, it } from 'vitest';
import { asArray, asRecord, asString, parseYaml } from '../src/yaml';

describe('parseYaml', () => {
  it('parses nested maps and scalars', () => {
    const value = asRecord(
      parseYaml(`
port: 7890
mode: rule
mixed-port: 7893
`)
    );
    expect(value['port']).toBe(7890);
    expect(value['mode']).toBe('rule');
    expect(value['mixed-port']).toBe(7893);
  });

  it('parses block lists of inline maps', () => {
    const value = asRecord(
      parseYaml(`
proxies:
  - name: ss1
    type: ss
    server: 1.2.3.4
    port: 8388
  - {name: DIRECT-NODE, type: direct, server: '', port: 0}
`)
    );
    const proxies = asArray(value['proxies']);
    expect(proxies).toHaveLength(2);
    expect(asString(asRecord(proxies[0])['name'])).toBe('ss1');
    expect(asRecord(proxies[0])['port']).toBe(8388);
    expect(asString(asRecord(proxies[1])['type'])).toBe('direct');
  });

  it('ignores comments and quoted hashes', () => {
    const value = asRecord(
      parseYaml(`
name: "node #1" # 注释
url: 'https://example.com/a#b'
`)
    );
    expect(value['name']).toBe('node #1');
    expect(value['url']).toBe('https://example.com/a#b');
  });

  it('parses inline lists', () => {
    const value = asRecord(
      parseYaml(`
proxy-groups:
  - name: PROXY
    type: select
    proxies: [ss1, ss2, DIRECT]
`)
    );
    const groups = asArray(value['proxy-groups']);
    expect(asArray(asRecord(groups[0])['proxies'])).toEqual(['ss1', 'ss2', 'DIRECT']);
  });
});
