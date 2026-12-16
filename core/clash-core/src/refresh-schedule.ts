/** 订阅刷新调度纯逻辑：只决定何时触发既有刷新入口，不实现拉取/解析/回退。 */

export interface SchedulableProfile {
  readonly id: string;
  readonly url?: string;
  readonly updatedAt?: number;
}

export const DEFAULT_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 返回已到期需要刷新的档案 id；没有订阅 URL 或时间未到的跳过。 */
export function dueProfileIds(
  profiles: readonly SchedulableProfile[],
  now: number,
  intervalMs: number = DEFAULT_REFRESH_INTERVAL_MS,
  lastAttemptAt: Readonly<Record<string, number>> = {},
): string[] {
  const interval = Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : DEFAULT_REFRESH_INTERVAL_MS;
  const due: string[] = [];
  for (const profile of profiles) {
    if (profile.url === undefined || profile.url.length === 0) continue;
    const updated = typeof profile.updatedAt === 'number' && Number.isFinite(profile.updatedAt)
      ? profile.updatedAt
      : 0;
    const attempted = lastAttemptAt[profile.id] ?? 0;
    const last = Math.max(updated, attempted);
    if (last <= 0 || now - last >= interval) due.push(profile.id);
  }
  return due;
}

export interface RefreshScheduleState {
  readonly attempts: Readonly<Record<string, number>>;
  readonly lockOwner: string;
  readonly lockUntil: number;
  readonly lastTrigger: string;
  readonly lastRunAt: number;
  readonly lastStatus: string;
  readonly lastAttempted: number;
  readonly lastRefreshed: number;
  readonly lastFailed: number;
  readonly lastError: string;
  readonly nextCheckAt: number;
}

export const EMPTY_SCHEDULE_STATE: RefreshScheduleState = {
  attempts: {},
  lockOwner: '',
  lockUntil: 0,
  lastTrigger: '',
  lastRunAt: 0,
  lastStatus: '尚未执行订阅刷新检查',
  lastAttempted: 0,
  lastRefreshed: 0,
  lastFailed: 0,
  lastError: '',
  nextCheckAt: 0,
};

export function normalizeScheduleState(raw: Partial<RefreshScheduleState> | null): RefreshScheduleState {
  if (raw === null) return EMPTY_SCHEDULE_STATE;
  const source = raw as Record<string, unknown>;
  const attempts: Record<string, number> = {};
  const rawAttempts = source['attempts'];
  if (rawAttempts !== null && typeof rawAttempts === 'object' && !Array.isArray(rawAttempts)) {
    const obj = rawAttempts as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const value = obj[key];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) attempts[key] = value;
    }
  }
  const numberOrZero = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  const stringOrEmpty = (value: unknown): string => (typeof value === 'string' ? value : '');
  return {
    attempts,
    lockOwner: stringOrEmpty(source['lockOwner']),
    lockUntil: numberOrZero(source['lockUntil']),
    lastTrigger: stringOrEmpty(source['lastTrigger']),
    lastRunAt: numberOrZero(source['lastRunAt']),
    lastStatus: stringOrEmpty(source['lastStatus']) || EMPTY_SCHEDULE_STATE.lastStatus,
    lastAttempted: numberOrZero(source['lastAttempted']),
    lastRefreshed: numberOrZero(source['lastRefreshed']),
    lastFailed: numberOrZero(source['lastFailed']),
    lastError: stringOrEmpty(source['lastError']),
    nextCheckAt: numberOrZero(source['nextCheckAt']),
  };
}

export function scheduleLockAvailable(state: RefreshScheduleState, owner: string, now: number): boolean {
  return state.lockUntil <= now || state.lockOwner === owner || state.lockOwner.length === 0;
}

export function acquireScheduleLock(
  state: RefreshScheduleState,
  owner: string,
  now: number,
  ttlMs: number = 2 * 60 * 1000,
): RefreshScheduleState | null {
  if (!scheduleLockAvailable(state, owner, now)) return null;
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 2 * 60 * 1000;
  return {
    ...state,
    lockOwner: owner,
    lockUntil: now + ttl,
  };
}

export function releaseScheduleLock(state: RefreshScheduleState, owner: string): RefreshScheduleState {
  if (state.lockOwner !== owner) return state;
  return { ...state, lockOwner: '', lockUntil: 0 };
}

export function finishScheduleAttempt(
  state: RefreshScheduleState,
  owner: string,
  input: {
    readonly now: number;
    readonly trigger: string;
    readonly attempts: Readonly<Record<string, number>>;
    readonly result: ScheduleResult;
    readonly status: string;
    readonly error?: string;
    readonly stopped?: boolean;
  },
): RefreshScheduleState {
  const mergedAttempts: Record<string, number> = {};
  for (const key of Object.keys(state.attempts)) mergedAttempts[key] = state.attempts[key];
  for (const key of Object.keys(input.attempts)) mergedAttempts[key] = input.attempts[key];
  const released = releaseScheduleLock(state, owner);
  return {
    attempts: mergedAttempts,
    lockOwner: released.lockOwner,
    lockUntil: released.lockUntil,
    lastTrigger: input.trigger,
    lastRunAt: input.now,
    lastStatus: input.status,
    lastAttempted: input.result.attempted,
    lastRefreshed: input.result.refreshed,
    lastFailed: input.result.failed,
    lastError: input.error ?? '',
    nextCheckAt: input.stopped === true ? input.now : input.now + DEFAULT_REFRESH_INTERVAL_MS,
  };
}

export interface ScheduleResult {
  readonly attempted: number;
  readonly refreshed: number;
  readonly failed: number;
}

/** 面向界面的调度状态文案；明确失败保留且不承诺系统回收后仍定时执行。 */
export function formatScheduleStatus(
  trigger: 'timer' | 'resume' | 'manual' | 'background',
  at: number,
  result: ScheduleResult,
  error: string = '',
): string {
  const when = at > 0 ? new Date(at).toISOString() : '-';
  const label = trigger === 'resume'
    ? '恢复前台检查'
    : trigger === 'timer'
      ? '前台定时检查'
      : trigger === 'background'
        ? '后台 WorkScheduler 检查'
        : '手动触发';
  if (error.length > 0) return `${label}（${when}）：失败，${error}`;
  return `${label}（${when}）：尝试 ${result.attempted}，成功 ${result.refreshed}，失败 ${result.failed}`;
}
