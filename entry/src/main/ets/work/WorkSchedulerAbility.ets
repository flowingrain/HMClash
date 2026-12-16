import { WorkSchedulerExtensionAbility, workScheduler } from '@kit.BackgroundTasksKit';
import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import {
  RefreshCoordinator,
  configureNetworkSettings,
  configureProfiles,
  configureRefreshScheduleStore,
  networkSettingsService,
  profileService,
} from '@hmclash/feature-clash';
import { describeError, logInfo, logWarn } from '@hmclash/shared';
import { PreferencesNetworkSettingsStore } from '../storage/preferences-settings-store';
import { PreferencesProfileStore } from '../storage/preferences-profile-store';
import { PreferencesScheduleStateStore } from '../storage/preferences-schedule-store';

function exists(path: string): boolean {
  try {
    return fileIo.accessSync(path);
  } catch {
    return false;
  }
}

/**
 * WorkScheduler 回调运行在独立进程：不依赖前台内存状态，
 * 现场重建 ProfileService 与持久化调度存储，再调用统一 RefreshCoordinator。
 */
export default class HmWorkSchedulerAbility extends WorkSchedulerExtensionAbility {
  private stopped = false;

  onWorkStart(work: workScheduler.WorkInfo): void {
    this.stopped = false;
    logInfo(`WorkScheduler 启动刷新任务：${work.workId}`);
    void this.runRefresh(work.workId);
  }

  onWorkStop(work: workScheduler.WorkInfo): void {
    this.stopped = true;
    logWarn(`WorkScheduler 停止刷新任务：${work.workId}（将保留已完成状态）`);
  }

  private async runRefresh(workId: number): Promise<void> {
    try {
      const home = `${this.context.filesDir}/meow`;
      const mmdbPath = `${home}/Country.mmdb`;
      const mmdbAvailable = exists(mmdbPath);
      const geositeAvailable = exists(`${home}/geosite.dat`);
      configureNetworkSettings(new PreferencesNetworkSettingsStore(this.context));
      configureProfiles(new PreferencesProfileStore(this.context), {
        geodataMmdbPath: mmdbAvailable ? mmdbPath : '',
        geositeAvailable,
        networkSettings: async () => await networkSettingsService().get(),
        readFileText: async (path: string): Promise<string> => {
          const file = fileIo.openSync(path, fileIo.OpenMode.READ_ONLY);
          try {
            const stat = fileIo.statSync(file.fd);
            const buffer = new ArrayBuffer(stat.size);
            fileIo.readSync(file.fd, buffer);
            return util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(buffer));
          } finally {
            fileIo.closeSync(file);
          }
        },
      });
      const scheduleStore = new PreferencesScheduleStateStore(this.context);
      configureRefreshScheduleStore(scheduleStore);
      const coordinator = new RefreshCoordinator(
        profileService(),
        scheduleStore,
        6 * 60 * 60 * 1000,
      );
      const result = await coordinator.run(
        'background',
        `work-${workId}-${Date.now()}`,
        Date.now(),
        () => this.stopped,
      );
      logInfo(`WorkScheduler 刷新结果：${result.status}`);
    } catch (error) {
      logWarn(`WorkScheduler 刷新异常：${describeError(error)}`);
    }
  }
}
