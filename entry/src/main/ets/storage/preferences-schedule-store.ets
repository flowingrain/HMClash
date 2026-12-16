import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import type { RefreshScheduleState } from '@hmclash/clash-core';
import { normalizeScheduleState } from '@hmclash/clash-core';
import type { ScheduleStateStorePort } from '@hmclash/storage';
import { describeError, logWarn } from '@hmclash/shared';

const STORE_NAME = 'hmclash_schedule';
const STATE_KEY = 'refresh_schedule_state';

/** 持久化刷新调度状态与刷新锁，供 UI 进程与 WorkScheduler 进程共享。 */
export class PreferencesScheduleStateStore implements ScheduleStateStorePort {
  private readonly context: common.Context;
  private storePromise: Promise<preferences.Preferences> | null = null;

  constructor(context: common.Context) {
    this.context = context;
  }

  private store(): Promise<preferences.Preferences> {
    if (this.storePromise === null) {
      this.storePromise = preferences.getPreferences(this.context, STORE_NAME);
    }
    return this.storePromise;
  }

  async load(): Promise<RefreshScheduleState> {
    try {
      const store = await this.store();
      const raw = await store.get(STATE_KEY, '');
      if (typeof raw !== 'string' || raw.length === 0) return normalizeScheduleState(null);
      return normalizeScheduleState(JSON.parse(raw) as Partial<RefreshScheduleState>);
    } catch (error) {
      logWarn(`读取刷新调度状态失败：${describeError(error)}`);
      return normalizeScheduleState(null);
    }
  }

  async save(state: RefreshScheduleState): Promise<void> {
    const store = await this.store();
    await store.put(STATE_KEY, JSON.stringify(state));
    await store.flush();
  }
}
