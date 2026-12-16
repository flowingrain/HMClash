import { describe, expect, it } from 'vitest';
import {
  PRIMARY_NAV_IDS,
  SECONDARY_NAV_IDS,
  NAV_ENTRIES,
  PERSISTENT_SIDEBAR_MIN_WIDTH_VP,
  SETTINGS_INFO,
  TRAFFIC_RETENTION_OPTIONS,
  isPrimaryNav,
  navEntryGlyph,
  navEntryLabel,
  primaryNavEntries,
  secondaryNavEntries,
  shouldUsePersistentSidebar,
} from '../src/navigation';

describe('navigation entries', () => {
  it('exposes exactly the pages backed by real capabilities', () => {
    expect(NAV_ENTRIES.map((entry) => entry.id)).toEqual([
      'home',
      'proxies',
      'profiles',
      'connections',
      'traffic',
      'rules',
      'logs',
      'settings',
    ]);
  });

  it('includes traffic and logs after their backends are ready', () => {
    const ids = NAV_ENTRIES.map((entry) => entry.id as string);
    expect(ids).toContain('traffic');
    expect(ids).toContain('logs');
    expect(navEntryLabel('traffic')).toBe('流量');
    expect(navEntryLabel('logs')).toBe('日志');
  });

  it('labels known pages and falls back safely', () => {
    expect(navEntryLabel('proxies')).toBe('代理');
    expect(navEntryLabel('rules')).toBe('规则');
  });

  it('gives every entry a distinct single-glyph icon', () => {
    const glyphs = NAV_ENTRIES.map((entry) => entry.glyph);
    expect(new Set(glyphs).size).toBe(glyphs.length);
    for (const glyph of glyphs) expect(glyph.length).toBeGreaterThan(0);
  });

  it('avoids emoji-presentation glyphs so navigation icons stay flat and geometric', () => {
    const settings = NAV_ENTRIES.find((entry) => entry.id === 'settings');
    expect(settings?.glyph).toBe('◎');
    for (const entry of NAV_ENTRIES) {
      expect(entry.glyph).not.toBe('⚙');
    }
  });

  it('splits primary bottom tabs from secondary pages', () => {
    expect(primaryNavEntries().map((entry) => entry.id)).toEqual(['home', 'proxies', 'profiles', 'settings']);
    expect(secondaryNavEntries().map((entry) => entry.id)).toEqual(['connections', 'traffic', 'rules', 'logs']);
    expect(PRIMARY_NAV_IDS.length).toBe(4);
    expect(SECONDARY_NAV_IDS.length).toBe(4);
    expect(isPrimaryNav('home')).toBe(true);
    expect(isPrimaryNav('settings')).toBe(true);
    expect(isPrimaryNav('connections')).toBe(false);
    expect(isPrimaryNav('traffic')).toBe(false);
    expect(isPrimaryNav('rules')).toBe(false);
    expect(navEntryGlyph('traffic')).toBe('∿');
  });
});

describe('shouldUsePersistentSidebar', () => {
  it('uses the phone layout below the wide-screen threshold and persistent sidebar at or above it', () => {
    expect(shouldUsePersistentSidebar(PERSISTENT_SIDEBAR_MIN_WIDTH_VP - 1)).toBe(false);
    expect(shouldUsePersistentSidebar(PERSISTENT_SIDEBAR_MIN_WIDTH_VP)).toBe(true);
    expect(shouldUsePersistentSidebar(900)).toBe(true);
    expect(shouldUsePersistentSidebar(Number.NaN)).toBe(false);
  });
});

describe('SETTINGS_INFO', () => {
  it('only lists wired settings and no unwired switches', () => {
    const ids = SETTINGS_INFO.map((item) => item.id);
    expect(ids).toEqual([
      'mode',
      'subscription-refresh',
      'node-selection',
      'delay-test',
      'logs',
      'traffic-ledger',
    ]);
    for (const disabled of ['dns', 'theme', 'language', 'notification', 'ipv6', 'autostart']) {
      expect(ids).not.toContain(disabled);
    }
  });

  it('offers bounded traffic retention choices', () => {
    expect(TRAFFIC_RETENTION_OPTIONS).toEqual([7, 30, 90]);
  });
});
