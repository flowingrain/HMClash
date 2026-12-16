import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DELAY_TEST_TIMEOUT_MS,
  formatDelayLabel,
  formatDelayState,
  formatOptionDelay,
  parseDelayResults,
} from '../src/delay';

describe('formatDelayLabel', () => {
  it('formats positive delays in milliseconds', () => {
    expect(formatDelayLabel(1)).toBe('1 ms');
    expect(formatDelayLabel(128.9)).toBe('128 ms');
  });

  it('marks zero, negative, missing and non-finite values as unavailable', () => {
    expect(formatDelayLabel(0)).toBe('超时/失败');
    expect(formatDelayLabel(-1)).toBe('超时/失败');
    expect(formatDelayLabel(Number.NaN)).toBe('超时/失败');
    expect(formatDelayLabel(null)).toBe('');
    expect(formatDelayLabel(undefined)).toBe('');
  });

  it('keeps a positive default timeout', () => {
    expect(DEFAULT_DELAY_TEST_TIMEOUT_MS).toBeGreaterThan(0);
  });
});

describe('formatDelayState', () => {
  it('keeps all five delay states textually distinct', () => {
    const labels = [
      formatDelayState('untested'),
      formatDelayState('testing'),
      formatDelayState('success', 42),
      formatDelayState('timeout'),
      formatDelayState('failed'),
    ];
    expect(labels).toEqual(['未测速', '测速中…', '42 ms', '超时', '失败']);
    expect(new Set(labels).size).toBe(5);
  });
});

describe('formatOptionDelay', () => {
  it('covers untested, testing, success, timeout, failed and builtin members', () => {
    expect(formatOptionDelay(false, false, undefined)).toBe('内置策略');
    expect(formatOptionDelay(true, false, undefined)).toBe('未测速');
    expect(formatOptionDelay(true, true, { state: 'success', delayMs: 10 })).toBe('测速中…');
    expect(formatOptionDelay(true, false, { state: 'success', delayMs: 10 })).toBe('10 ms');
    expect(formatOptionDelay(true, false, { state: 'timeout', delayMs: 0 })).toBe('超时');
    expect(formatOptionDelay(true, false, { state: 'failed', delayMs: 0 })).toBe('失败');
  });
});

describe('parseDelayResults', () => {
  it('parses structured success, timeout and failed outcomes', () => {
    const report = parseDelayResults(
      JSON.stringify({
        hk: { state: 'success', delayMs: 88 },
        jp: { state: 'timeout', delayMs: 0 },
        us: { state: 'failed', delayMs: 0, message: 'handshake failed' },
      }),
      ['hk', 'jp', 'us'],
    );
    expect(report['hk']).toEqual({ state: 'success', delayMs: 88 });
    expect(report['jp']).toEqual({ state: 'timeout', delayMs: 0 });
    expect(report['us']).toEqual({ state: 'failed', delayMs: 0, message: 'handshake failed' });
  });

  it('supports legacy numeric results and fills missing nodes as failed', () => {
    const report = parseDelayResults(JSON.stringify({ hk: 120, jp: 0 }), ['hk', 'jp', 'sg']);
    expect(report['hk']).toEqual({ state: 'success', delayMs: 120 });
    expect(report['jp']).toEqual({ state: 'timeout', delayMs: 0 });
    expect(report['sg'].state).toBe('failed');
    expect(report['sg'].message).toBe('未返回测速结果');
  });

  it('rejects malformed payloads instead of fabricating delays', () => {
    expect(() => parseDelayResults('not-json')).toThrow('解析测速结果失败');
    expect(() => parseDelayResults('[]')).toThrow('解析测速结果失败');
    expect(parseDelayResults('', ['hk'])['hk'].state).toBe('failed');
  });
});
