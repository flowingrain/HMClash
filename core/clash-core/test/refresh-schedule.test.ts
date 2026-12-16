import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REFRESH_INTERVAL_MS,
  acquireScheduleLock,
  dueProfileIds,
  finishScheduleAttempt,
  formatScheduleStatus,
  normalizeScheduleState,
  releaseScheduleLock,
  scheduleLockAvailable,
} from '../src/refresh-schedule';

describe('订阅刷新调度', () => {
  const hour = 60 * 60 * 1000;
  const profiles = [
    { id: 'p1', url: 'https://a.example.com/sub', updatedAt: 1000 },
    { id: 'p2', updatedAt: 1000 },
    { id: 'p3', url: 'https://c.example.com/sub' },
  ];

  it('only selects subscribed profiles whose updatedAt/attempt is due', () => {
    expect(dueProfileIds(profiles, 1000, 6 * hour)).toEqual(['p3']);
    expect(dueProfileIds(profiles, 1000 + 6 * hour, 6 * hour)).toEqual(['p1', 'p3']);
    expect(dueProfileIds(profiles, 1000 + 2 * hour, 6 * hour)).toEqual(['p3']);
    // 失败后记录尝试时间，避免恢复前台时反复失败风暴
    expect(dueProfileIds(profiles, 1000 + 2 * hour, 6 * hour, { p3: 1000 + 2 * hour - 1000 })).toEqual([]);
  });

  it('prevents concurrent foreground/background refresh via persistent lock and records results', () => {
    const initial = normalizeScheduleState(null);
    const now = 10_000;
    const locked = acquireScheduleLock(initial, 'foreground-1', now, 120_000);
    expect(locked).not.toBeNull();
    expect(scheduleLockAvailable(locked!, 'work-1', now + 1000)).toBe(false);
    expect(acquireScheduleLock(locked!, 'work-1', now + 1000)).toBeNull();
    // 同一 owner 重入与锁过期后可继续
    expect(acquireScheduleLock(locked!, 'foreground-1', now + 1000)).not.toBeNull();
    expect(acquireScheduleLock(locked!, 'work-1', now + 120_001)).not.toBeNull();

    const finished = finishScheduleAttempt(locked!, 'foreground-1', {
      now,
      trigger: 'timer',
      attempts: { p1: now },
      result: { attempted: 1, refreshed: 0, failed: 1 },
      status: formatScheduleStatus('timer', now, { attempted: 1, refreshed: 0, failed: 1 }),
      error: '网络失败，旧配置已保留',
    });
    expect(finished.lockOwner).toBe('');
    expect(finished.attempts.p1).toBe(now);
    expect(finished.lastFailed).toBe(1);
    expect(finished.lastError).toContain('旧配置已保留');
    expect(finished.nextCheckAt).toBe(now + DEFAULT_REFRESH_INTERVAL_MS);
    // 失败尝试后不会立刻再次到期
    expect(dueProfileIds([{ id: 'p1', url: 'https://a', updatedAt: 1 }], now + 1000, 6 * 3600 * 1000, finished.attempts)).toEqual([]);
    expect(releaseScheduleLock(finished, 'someone-else')).toBe(finished);
  });

  it('formats schedule status with trigger and failure counts', () => {
    const text = formatScheduleStatus('resume', 0, { attempted: 2, refreshed: 1, failed: 1 });
    expect(text).toContain('恢复前台检查');
    expect(text).toContain('尝试 2，成功 1，失败 1');
    expect(formatScheduleStatus('timer', 0, { attempted: 1, refreshed: 0, failed: 0 }, '后台调度受限'))
      .toContain('失败，后台调度受限');
    expect(DEFAULT_REFRESH_INTERVAL_MS).toBe(6 * hour);
  });
});
