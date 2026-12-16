import { describe, expect, it } from 'vitest';
import {
  computeTrafficRates,
  formatRate,
  hostSourceLabel,
  trafficCategoryLabel,
} from '../src/traffic';

describe('computeTrafficRates', () => {
  it('returns zero rates for the first sample', () => {
    expect(computeTrafficRates(null, { rxBytes: 100, txBytes: 50, at: 1000 })).toEqual({
      rxBytesPerSecond: 0,
      txBytesPerSecond: 0,
    });
  });

  it('computes bytes per second from cumulative deltas', () => {
    const first = { rxBytes: 1000, txBytes: 500, at: 1000 };
    const second = { rxBytes: 2000, txBytes: 1500, at: 2000 };
    expect(computeTrafficRates(first, second)).toEqual({
      rxBytesPerSecond: 1000,
      txBytesPerSecond: 1000,
    });
  });

  it('handles sub-second sampling and rounds to integer bytes per second', () => {
    const first = { rxBytes: 0, txBytes: 0, at: 0 };
    const second = { rxBytes: 100, txBytes: 50, at: 500 };
    expect(computeTrafficRates(first, second)).toEqual({
      rxBytesPerSecond: 200,
      txBytesPerSecond: 100,
    });
  });

  it('returns zero on counter reset or non-positive elapsed time', () => {
    const first = { rxBytes: 5000, txBytes: 4000, at: 1000 };
    expect(computeTrafficRates(first, { rxBytes: 10, txBytes: 5, at: 2000 })).toEqual({
      rxBytesPerSecond: 0,
      txBytesPerSecond: 0,
    });
    expect(computeTrafficRates(first, { rxBytes: 6000, txBytes: 5000, at: 1000 })).toEqual({
      rxBytesPerSecond: 0,
      txBytesPerSecond: 0,
    });
  });
});

describe('formatRate', () => {
  it('formats byte rate with /s and never shows negative values', () => {
    expect(formatRate(0)).toBe('0 B/s');
    expect(formatRate(-10)).toBe('0 B/s');
    expect(formatRate(1536)).toBe('1.5 KB/s');
  });
});

describe('traffic labels', () => {
  it('labels distinct host sources and categories', () => {
    expect(hostSourceLabel('sni')).toBe('SNI');
    expect(hostSourceLabel('http_host')).toBe('HTTP Host');
    expect(hostSourceLabel('dns')).toBe('DNS');
    expect(hostSourceLabel('ip')).toBe('IP');
    expect(hostSourceLabel('weird')).toBe('未知来源');
    expect(trafficCategoryLabel('proxy')).toBe('代理');
    expect(trafficCategoryLabel('direct')).toBe('直连');
    expect(trafficCategoryLabel('blocked')).toBe('拒绝 / blocked');
  });
});
