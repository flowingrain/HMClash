import { describe, expect, it } from 'vitest';
import {
  COLORS,
  CONTENT_MAX_WIDTH_VP,
  FONT,
  NAV,
  RADIUS,
  SPACING,
  toneColors,
} from '../src/theme';

describe('theme scales', () => {
  it('defines distinct semantic colors for primary, success, danger and warning', () => {
    const semantic = [COLORS.primary, COLORS.success, COLORS.danger, COLORS.warning];
    expect(semantic.every((color) => /^#[0-9A-F]{6}$/i.test(color))).toBe(true);
    expect(new Set(semantic).size).toBe(4);
  });

  it('keeps radius, spacing and font scales monotonic and positive', () => {
    expect(RADIUS.sm).toBeLessThan(RADIUS.md);
    expect(RADIUS.md).toBeLessThan(RADIUS.lg);
    expect(RADIUS.pill).toBeGreaterThan(RADIUS.lg);
    const spacing = [SPACING.xs, SPACING.sm, SPACING.md, SPACING.lg, SPACING.xl, SPACING.xxl];
    for (let i = 1; i < spacing.length; i += 1) {
      expect(spacing[i]).toBeGreaterThan(spacing[i - 1]);
    }
    const fonts = [FONT.xs, FONT.sm, FONT.md, FONT.base, FONT.lg, FONT.xl, FONT.heading, FONT.display];
    for (let i = 1; i < fonts.length; i += 1) {
      expect(fonts[i]).toBeGreaterThan(fonts[i - 1]);
    }
    expect(CONTENT_MAX_WIDTH_VP).toBeGreaterThan(0);
  });

  it('keeps navigation touch targets and list rows within the agreed ranges', () => {
    expect(NAV.hitTarget).toBeGreaterThanOrEqual(44);
    expect(NAV.hitTarget).toBeLessThanOrEqual(48);
    expect(NAV.rowHeight).toBeGreaterThanOrEqual(48);
    expect(NAV.rowHeight).toBeLessThanOrEqual(56);
    expect(NAV.glyphSize).toBeGreaterThanOrEqual(22);
    expect(NAV.glyphSize).toBeLessThanOrEqual(24);
    expect(NAV.glyphGap).toBe(16);
    expect(NAV.bottomBarHeight).toBeGreaterThanOrEqual(56);
    expect(NAV.bottomBarHeight).toBeLessThanOrEqual(68);
    expect(NAV.topBarHeight).toBeGreaterThanOrEqual(52);
    expect(NAV.topBarAction).toBeGreaterThanOrEqual(44);
  });

  it('defines page background, border and scrim tokens', () => {
    expect(COLORS.background).toMatch(/^#[0-9A-F]{6}$/i);
    expect(COLORS.divider).not.toBe(COLORS.border);
    expect(COLORS.scrim.length).toBeGreaterThan(0);
  });

  it('maps every semantic tone to contrasting foreground and background pairs', () => {
    for (const tone of ['primary', 'success', 'danger', 'warning', 'neutral'] as const) {
      const pair = toneColors(tone);
      expect(pair.foreground).not.toBe(pair.background);
      expect(pair.foreground).toMatch(/^#[0-9A-F]{6}$/i);
      expect(pair.background).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });
});
