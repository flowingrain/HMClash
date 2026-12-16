import type { RefreshScheduleState } from '@hmclash/clash-core';
import { EMPTY_SCHEDULE_STATE, normalizeScheduleState } from '@hmclash/clash-core';

/** 跨前后台进程共享的刷新调度状态与锁存储端口。 */
export interface ScheduleStateStorePort {
  load(): Promise<RefreshScheduleState>;
  save(state: RefreshScheduleState): Promise<void>;
}

export class MemoryScheduleStateStore implements ScheduleStateStorePort {
  private state: RefreshScheduleState = EMPTY_SCHEDULE_STATE;

  async load(): Promise<RefreshScheduleState> {
    return normalizeScheduleState(this.state);
  }

  async save(state: RefreshScheduleState): Promise<void> {
    this.state = normalizeScheduleState(state);
  }
}
