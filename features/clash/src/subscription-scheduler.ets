import type { ScheduleStateStorePort } from '@hmclash/storage';
import { logInfo, logWarn } from '@hmclash/shared';
import { RefreshCoordinator } from './refresh-coordinator';
import { profileService } from './profile-service';

/** 前台调度间隔消费既有 refresh 协调器；后台 WorkScheduler 共用同一状态存储。 */
export const SUBSCRIPTION_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;

let refreshTimer = -1;
let lastScheduleStatus = '尚未执行订阅刷新检查';
let scheduleStore: ScheduleStateStorePort | null = null;

export function configureRefreshScheduleStore(store: ScheduleStateStorePort): void {
  scheduleStore = store;
}

export function getSubscriptionScheduleStatus(): string {
  return lastScheduleStatus;
}

export async function loadSubscriptionScheduleStatus(): Promise<string> {
  if (scheduleStore === null) return lastScheduleStatus;
  const state = await scheduleStore.load();
  lastScheduleStatus = state.lastStatus;
  return lastScheduleStatus;
}

async function runScheduled(trigger: 'timer' | 'resume'): Promise<void> {
  if (scheduleStore === null) {
    lastScheduleStatus = '刷新调度状态存储尚未初始化';
    logWarn(lastScheduleStatus);
    return;
  }
  const coordinator = new RefreshCoordinator(
    profileService(),
    scheduleStore,
    SUBSCRIPTION_REFRESH_INTERVAL_MS,
  );
  const owner = `foreground-${Date.now()}`;
  const result = await coordinator.run(trigger, owner, Date.now());
  lastScheduleStatus = result.status;
  logInfo(lastScheduleStatus);
}

export function startSubscriptionRefreshScheduler(
  intervalMs: number = SUBSCRIPTION_REFRESH_INTERVAL_MS,
): void {
  if (refreshTimer !== -1) return;
  refreshTimer = setInterval(() => {
    void runScheduled('timer');
  }, intervalMs);
}

export function stopSubscriptionRefreshScheduler(): void {
  if (refreshTimer === -1) return;
  clearInterval(refreshTimer);
  refreshTimer = -1;
}

/** 应用恢复前台时检查到期订阅；与后台 WorkScheduler 通过持久化锁协调。 */
export async function checkSubscriptionRefreshOnResume(): Promise<void> {
  await runScheduled('resume');
}
