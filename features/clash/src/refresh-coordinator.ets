import {
  acquireScheduleLock,
  dueProfileIds,
  finishScheduleAttempt,
  formatScheduleStatus,
  releaseScheduleLock,
  type RefreshScheduleState,
  type ScheduleResult,
} from '@hmclash/clash-core';
import type { ScheduleStateStorePort } from '@hmclash/storage';
import { describeError, logInfo, logWarn } from '@hmclash/shared';
import type { ProfileService } from './profile-service';

export interface RefreshRunResult {
  readonly started: boolean;
  readonly status: string;
  readonly state: RefreshScheduleState;
}

/**
 * 统一刷新协调器：前台定时、恢复前台、WorkScheduler 后台任务共用同一入口；
 * 通过持久化锁避免并发重复刷新，只调用既有 ProfileService.refresh()。
 */
export class RefreshCoordinator {
  private readonly service: ProfileService;
  private readonly store: ScheduleStateStorePort;
  private readonly intervalMs: number;

  constructor(service: ProfileService, store: ScheduleStateStorePort, intervalMs: number) {
    this.service = service;
    this.store = store;
    this.intervalMs = intervalMs;
  }

  async run(
    trigger: string,
    owner: string,
    now: number = Date.now(),
    shouldStop?: () => boolean,
  ): Promise<RefreshRunResult> {
    const initial = await this.store.load();
    const locked = acquireScheduleLock(initial, owner, now);
    if (locked === null) {
      const busy = `已有刷新任务执行中，跳过本次（${trigger}）`;
      logWarn(busy);
      return { started: false, status: busy, state: initial };
    }
    await this.store.save(locked);
    let state = locked;
    try {
      await this.service.load();
      const profiles = this.service.list();
      const due = dueProfileIds(profiles, now, this.intervalMs, state.attempts);
      if (due.length === 0) {
        const empty: ScheduleResult = { attempted: 0, refreshed: 0, failed: 0 };
        const emptyTrigger = trigger === 'background' ? 'background' : trigger === 'resume' ? 'resume' : 'timer';
        const status = formatScheduleStatus(emptyTrigger, now, empty);
        state = finishScheduleAttempt(state, owner, {
          now,
          trigger,
          attempts: {},
          result: empty,
          status,
        });
        await this.store.save(state);
        return { started: true, status, state };
      }
      let attempted = 0;
      let refreshed = 0;
      let failed = 0;
      let stopped = false;
      const attempts: Record<string, number> = {};
      for (const id of due) {
        if (shouldStop !== undefined && shouldStop()) {
          stopped = true;
          break;
        }
        attempted += 1;
        attempts[id] = now;
        try {
          await this.service.refresh(id);
          refreshed += 1;
        } catch (error) {
          failed += 1;
          logWarn(`订阅刷新失败（${id}）：${describeError(error)}`);
        }
      }
      const result: ScheduleResult = { attempted, refreshed, failed };
      const status = stopped
        ? `后台任务被系统停止：已完成尝试 ${attempted}，成功 ${refreshed}，失败 ${failed}`
        : formatScheduleStatus(
            trigger === 'background' ? 'background' : trigger === 'resume' ? 'resume' : 'timer',
            now,
            result,
          );
      state = finishScheduleAttempt(state, owner, {
        now,
        trigger,
        attempts,
        result,
        status,
        error: failed > 0 ? '部分订阅刷新失败，旧配置已保留' : '',
        stopped,
      });
      await this.store.save(state);
      logInfo(status);
      return { started: true, status, state };
    } catch (error) {
      const message = describeError(error);
      state = finishScheduleAttempt(releaseScheduleLock(state, owner), owner, {
        now: Date.now(),
        trigger,
        attempts: {},
        result: { attempted: 0, refreshed: 0, failed: 0 },
        status: formatScheduleStatus('manual', now, { attempted: 0, refreshed: 0, failed: 0 }, message),
        error: message,
      });
      await this.store.save(state);
      logWarn(state.lastStatus);
      return { started: true, status: state.lastStatus, state };
    }
  }
}
