import { describe, expect, it } from 'vitest';
import { connectionDurationMs, parseConnectionTime } from '../src/connection-duration';

describe('连接持续时间', () => {
  it('computes closed duration from RFC3339 start/end', () => {
    const record = {
      closed: true,
      start: '2026-12-16T10:00:00Z',
      end: '2026-12-16T10:02:05Z',
    };
    expect(connectionDurationMs(record)).toBe(125000);
  });

  it('computes active duration using now minus start', () => {
    const record = { closed: false, start: '2026-12-16T10:00:00Z', end: '' };
    const now = Date.parse('2026-12-16T10:00:30Z');
    expect(connectionDurationMs(record, now)).toBe(30000);
    expect(connectionDurationMs(record, Date.parse('2026-12-16T09:59:59Z'))).toBeNull();
  });

  it('never invents duration for missing/invalid times or reversed closed range', () => {
    expect(connectionDurationMs({ closed: true, start: '', end: '' })).toBeNull();
    expect(connectionDurationMs({ closed: true, start: '2026-12-16T10:00:00Z', end: '' })).toBeNull();
    expect(
      connectionDurationMs({ closed: true, start: '2026-12-16T10:02:00Z', end: '2026-12-16T10:00:00Z' }),
    ).toBeNull();
    expect(parseConnectionTime('not-a-time')).toBeNull();
    expect(connectionDurationMs({ closed: false, start: 'bad', end: '' }, 1000)).toBeNull();
  });
});
