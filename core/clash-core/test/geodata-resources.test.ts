import { describe, expect, it } from 'vitest';
import {
  decideGeodataInstall,
  expectedForKind,
  fnv1aHex,
  parseGeodataManifest,
  validateGeodataAsset,
} from '../src/geodata-resources';

function mmdbBytes(size = 2048): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes[100] = 0xab;
  bytes[101] = 0xcd;
  bytes[102] = 0xef;
  return bytes;
}

function geositeBytes(): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes[0] = 0x0a;
  bytes[1] = 0x20;
  bytes[20] = 0xff;
  return bytes;
}

describe('geodata resource validation', () => {
  it('validates mmdb marker and geosite binary payloads', () => {
    expect(validateGeodataAsset('mmdb', mmdbBytes())).toEqual({ ok: true, reason: '' });
    expect(validateGeodataAsset('geosite', geositeBytes())).toEqual({ ok: true, reason: '' });
    expect(validateGeodataAsset('mmdb', new Uint8Array(2048)).ok).toBe(false);
    expect(validateGeodataAsset('geosite', new TextEncoder().encode('<html>'+'x'.repeat(80))).ok).toBe(false);
    expect(validateGeodataAsset('mmdb', new Uint8Array(0)).ok).toBe(false);
  });

  it('checks manifest size and fnv1a hash', () => {
    const mmdb = mmdbBytes();
    const expected = { size: mmdb.length, fnv1a: fnv1aHex(mmdb) };
    expect(validateGeodataAsset('mmdb', mmdb, expected).ok).toBe(true);
    expect(validateGeodataAsset('mmdb', mmdb, { ...expected, size: 1 }).ok).toBe(false);
    expect(validateGeodataAsset('mmdb', mmdb, { ...expected, fnv1a: '00000000' }).ok).toBe(false);
  });

  it('parses manifest and resolves expected entries by kind', () => {
    const manifest = parseGeodataManifest(
      JSON.stringify({
        version: '2026-01-01',
        files: { 'Country.mmdb': { size: 2048, fnv1a: 'abcd1234' }, 'geosite.dat': { size: 64, fnv1a: 'ffff0000' } },
      }),
    );
    expect(manifest?.version).toBe('2026-01-01');
    expect(expectedForKind(manifest, 'mmdb')).toEqual({ size: 2048, fnv1a: 'abcd1234' });
    expect(expectedForKind(manifest, 'geosite')?.size).toBe(64);
    expect(parseGeodataManifest('not json')).toBeNull();
    expect(parseGeodataManifest('{"files":{"Country.mmdb":{"size":-1}}}')).toBeNull();
  });

  it('keeps existing valid asset when candidate is invalid, otherwise falls back', () => {
    const good = { ok: true, reason: '' };
    const bad = { ok: false, reason: '校验和不匹配' };
    expect(decideGeodataInstall(good, false).useCandidate).toBe(true);
    const keep = decideGeodataInstall(bad, true);
    expect(keep.useCandidate).toBe(false);
    expect(keep.reason).toContain('保留已有资源');
    const missing = decideGeodataInstall(bad, false);
    expect(missing.reason).toContain('降级跳过');
  });
});
