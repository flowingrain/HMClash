import { describeError, logInfo, logWarn } from '@hmclash/shared';
import { profileService } from './profile-service';

/** 定时刷新间隔（6 小时）；仅应用进程存活期间计时。 */
export const SUBSCRIPTION_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;

let refreshTimer = -1;

async function runScheduledRefresh(): Promise<void> {
  try {
    const summary = await profileService().refreshSubscriptions();
    if (summary.refreshed > 0 || summary.failed > 0) {
      logInfo(`定时刷新订阅：成功 ${summary.refreshed}，失败 ${summary.failed}`);
    }
  } catch (error) {
    logWarn(`定时刷新订阅任务失败：${describeError(error)}`);
  }
}

export function startSubscriptionRefreshScheduler(
  intervalMs: number = SUBSCRIPTION_REFRESH_INTERVAL_MS,
): void {
  if (refreshTimer !== -1) return;
  refreshTimer = setInterval(() => {
    void runScheduledRefresh();
  }, intervalMs);
}

export function stopSubscriptionRefreshScheduler(): void {
  if (refreshTimer === -1) return;
  clearInterval(refreshTimer);
  refreshTimer = -1;
}
