import { common } from '@kit.AbilityKit';
import { workScheduler } from '@kit.BackgroundTasksKit';
import { describeError, logInfo, logWarn } from '@hmclash/shared';

export const REFRESH_WORK_ID = 1001;
export const REFRESH_WORK_ABILITY = 'HmWorkSchedulerAbility';
const REFRESH_CYCLE_MS = 6 * 60 * 60 * 1000;

/** 注册持久化延迟任务；调度时间由系统决定，不保证精确每 6 小时执行。 */
export function registerBackgroundRefreshWork(context: common.UIAbilityContext): boolean {
  try {
    const work: workScheduler.WorkInfo = {
      workId: REFRESH_WORK_ID,
      bundleName: context.abilityInfo.bundleName,
      abilityName: REFRESH_WORK_ABILITY,
      isPersisted: true,
      networkType: workScheduler.NetworkType.NETWORK_TYPE_ANY,
      isRepeat: true,
      repeatCycleTime: REFRESH_CYCLE_MS,
    };
    workScheduler.startWork(work);
    logInfo('WorkScheduler 后台刷新任务已注册');
    return true;
  } catch (error) {
    const message = describeError(error);
    if (message.toLowerCase().indexOf('already') >= 0) {
      // 持久化任务重启后仍存在，重复注册视为幂等成功。
      logInfo('WorkScheduler 后台刷新任务已存在（幂等）');
      return true;
    }
    logWarn(`WorkScheduler 注册失败：${message}`);
    return false;
  }
}
