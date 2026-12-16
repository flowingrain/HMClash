import { common } from '@kit.AbilityKit';
import {
  TrafficStatsEngine,
  aggregateTrafficDeltas,
  parseTrafficCollection,
  summarizeTrafficDeltas,
} from '@hmclash/clash-core';
import type { TrafficConnectionRecord } from '@hmclash/clash-core';
import { describeError, logWarn } from '@hmclash/shared';
import { kernelBridge } from '../native/kernel-bridge';
import { RdbTrafficStore } from '../storage/rdb-traffic-store';

const COLLECT_INTERVAL_MS = 1000;
const PRUNE_EVERY_TICKS = 60;

/**
 * :vpn 扩展侧流量采集运行时：周期向内核拉取游标增量，经纯 TS 统计引擎
 * 计算增量后批量写入 RDB 账本；停止时执行最终采集并标记会话结束。
 */
export class TrafficRuntime {
  private readonly engine = new TrafficStatsEngine();
  private readonly ledger: RdbTrafficStore;
  private cursor = 0;
  private sessionId = '';
  private startedAt = 0;
  private timer = -1;
  private busy = false;
  private stopped = false;
  private ticks = 0;
  private prepared = false;

  constructor(context: common.Context) {
    this.ledger = new RdbTrafficStore(context);
  }

  start(): void {
    if (this.timer !== -1) return;
    void this.prepare();
    this.timer = setInterval(() => {
      void this.tick(false);
    }, COLLECT_INTERVAL_MS);
    void this.tick(false);
  }

  /** 停止周期采集并立即执行一次最终采集（在内核停止前同步取回快照）。 */
  stop(): void {
    this.stopped = true;
    if (this.timer !== -1) {
      clearInterval(this.timer);
      this.timer = -1;
    }
    void this.tick(true);
  }

  private async prepare(): Promise<void> {
    if (this.prepared) return;
    try {
      await this.ledger.ensureSchema();
      await this.prune();
      this.prepared = true;
    } catch (error) {
      logWarn(`流量账本初始化失败：${describeError(error)}`);
    }
  }

  private async prune(): Promise<void> {
    try {
      const days = await this.ledger.getRetentionDays();
      const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
      await this.ledger.prune(cutoff);
    } catch (error) {
      logWarn(`清理过期流量历史失败：${describeError(error)}`);
    }
  }

  private async tick(final: boolean): Promise<void> {
    if (this.busy) return;
    if (this.stopped && !final) return;
    this.busy = true;
    try {
      let raw = '';
      try {
        raw = kernelBridge().trafficCollect(this.cursor);
      } catch (error) {
        // 内核已停止时无法再采集，直接结束。
        logWarn(`采集内核流量失败：${describeError(error)}`);
        if (final && this.sessionId.length > 0) {
          await this.ledger.markSessionEnded(this.sessionId, Date.now());
        }
        return;
      }
      const snapshot = parseTrafficCollection(raw);
      const newSession = snapshot.sessionId !== this.sessionId;
      if (newSession) {
        this.sessionId = snapshot.sessionId;
        this.startedAt = Date.now();
        this.cursor = 0;
      }
      const deltas = this.engine.processSnapshot(snapshot);
      const totals = summarizeTrafficDeltas(deltas);
      const buckets = aggregateTrafficDeltas(deltas);
      if (newSession || deltas.length > 0 || final) {
        const records: TrafficConnectionRecord[] = [];
        for (const record of this.engine.connections()) {
          if (record.sessionId === this.sessionId) records.push(record);
        }
        this.cursor = snapshot.cursor;
        await this.ledger.writeBatch({
          sessionId: this.sessionId,
          cursor: snapshot.cursor,
          startedAt: this.startedAt,
          upload: totals.totalUpload,
          download: totals.totalDownload,
          blockedUpload: totals.blockedUpload,
          blockedDownload: totals.blockedDownload,
          buckets: buckets,
          connections: records,
          timestamp: Date.now(),
        });
      } else {
        this.cursor = snapshot.cursor;
      }
      if (final) {
        await this.ledger.markSessionEnded(this.sessionId, Date.now());
      } else {
        this.ticks += 1;
        if (this.ticks % PRUNE_EVERY_TICKS === 0) await this.prune();
      }
    } catch (error) {
      logWarn(`流量采集写入失败：${describeError(error)}`);
    } finally {
      this.busy = false;
    }
  }
}
