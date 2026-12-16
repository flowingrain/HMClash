import { describe, expect, it } from 'vitest';
import { applyGeodataMmdbPath, stripUnavailableGeodataRules } from '../src/geodata';
import { parseClashConfig } from '../src/config';

describe('applyGeodataMmdbPath', () => {
  it('prepends a geodata block when the config has none', () => {
    const result = applyGeodataMmdbPath('mode: rule\nrules:\n  - MATCH,PROXY\n', '/data/files/meow/Country.mmdb');
    expect(result).toContain('geodata:\n  mmdb-path: "/data/files/meow/Country.mmdb"');
    expect(result).toContain('rules:\n  - MATCH,PROXY');
  });

  it('adds mmdb-path under an existing geodata block without duplicating', () => {
    const source = 'geodata:\n  auto-update: false\nmode: rule\n';
    const result = applyGeodataMmdbPath(source, '/x/Country.mmdb');
    expect(result.match(/mmdb-path:/g)).toHaveLength(1);
    expect(result).toContain('geodata:\n  mmdb-path: "/x/Country.mmdb"\n  auto-update: false');
  });

  it('keeps an existing mmdb-path and returns content unchanged when path is empty', () => {
    const withPath = 'geodata:\n  mmdb-path: /custom/Country.mmdb\n';
    expect(applyGeodataMmdbPath(withPath, '/x/Country.mmdb')).toBe(withPath);
    expect(applyGeodataMmdbPath('mode: rule\n', '')).toBe('mode: rule\n');
  });
});

describe('stripUnavailableGeodataRules', () => {
  it('removes GEOIP/GEOSITE rules that need missing local databases', () => {
    const content = [
      'mode: rule',
      'rules:',
      '  - GEOIP,CN,DIRECT',
      '  - GEOSITE,youtube,PROXY',
      '  - DOMAIN,example.com,DIRECT',
      '  - MATCH,PROXY',
      '',
    ].join('\n');
    const result = stripUnavailableGeodataRules(content);
    expect(result.removed).toBe(2);
    expect(result.changed).toBe(true);
    expect(result.content).not.toContain('GEOIP');
    expect(result.content).not.toContain('GEOSITE');
    expect(result.content).toContain('DOMAIN,example.com,DIRECT');
    expect(result.content).toContain('MATCH,PROXY');
    const config = parseClashConfig(result.content);
    expect(config.rules.map((rule) => rule.type)).toEqual(['DOMAIN', 'MATCH']);
  });

  it('adds MATCH,PROXY fallback when every rule is geodata-dependent', () => {
    const content = ['rules:', '  - GEOIP,CN,DIRECT', ''].join('\n');
    const result = stripUnavailableGeodataRules(content);
    expect(result.removed).toBe(1);
    const config = parseClashConfig(result.content);
    expect(config.rules).toHaveLength(1);
    expect(config.rules[0].raw).toBe('MATCH,PROXY');
  });

  it('removes geodata rules inside sub-rules and handles inline rules', () => {
    const content = [
      'sub-rules:',
      '  cn:',
      '    - GEOIP,CN,DIRECT',
      '    - DOMAIN,example.com,DIRECT',
      'rules: [GEOIP,CN,DIRECT, DOMAIN,example.com,PROXY]',
      '',
    ].join('\n');
    const result = stripUnavailableGeodataRules(content);
    expect(result.content).toContain('DOMAIN,example.com,DIRECT');
    expect(result.content).toContain('MATCH,PROXY');
    expect(result.content).not.toMatch(/^\s*-\s*GEOIP/m);
  });

  it('removes quoted geodata rules', () => {
    const content = [
      'rules:',
      "  - 'GEOIP,CN,DIRECT'",
      '  - "GEOSITE,youtube,PROXY"',
      "  - 'MATCH,DIRECT'",
      '',
    ].join('\n');
    const result = stripUnavailableGeodataRules(content);
    expect(result.removed).toBe(2);
    expect(result.content).not.toContain('GEOIP');
    expect(result.content).not.toContain('GEOSITE');
    expect(result.content).toContain("'MATCH,DIRECT'");
  });

  it('keeps comments and configs without geodata rules unchanged', () => {
    const content = ['rules:', '  - # GEOIP,CN,DIRECT 备注', '  - MATCH,PROXY', ''].join('\n');
    const result = stripUnavailableGeodataRules(content);
    expect(result.removed).toBe(0);
    expect(result.changed).toBe(false);
    expect(result.content).toBe(content);
  });

  it('only strips rule type whose database is unavailable', () => {
    const content = [
      'rules:',
      '  - GEOIP,CN,DIRECT',
      '  - GEOSITE,youtube,PROXY',
      '  - MATCH,PROXY',
      '',
    ].join('\n');
    const onlyMmdb = stripUnavailableGeodataRules(content, { mmdb: true, geosite: false });
    expect(onlyMmdb.removed).toBe(1);
    expect(onlyMmdb.content).toContain('GEOIP,CN,DIRECT');
    expect(onlyMmdb.content).not.toContain('GEOSITE');
    const onlyGeosite = stripUnavailableGeodataRules(content, { mmdb: false, geosite: true });
    expect(onlyGeosite.removed).toBe(1);
    expect(onlyGeosite.content).not.toContain('GEOIP');
    expect(onlyGeosite.content).toContain('GEOSITE');
    const both = stripUnavailableGeodataRules(content, { mmdb: true, geosite: true });
    expect(both.removed).toBe(0);
    expect(both.changed).toBe(false);
  });
});
