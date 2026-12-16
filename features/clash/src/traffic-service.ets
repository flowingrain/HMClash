import type { TrafficConnectionRecord } from '@hmclash/clash-core';
import type {
  TrafficLedgerPort,
  TrafficLedgerSnapshot,
  TrafficRange,
} from '@hmclash/storage';

/** 流量账本查询与控制服务；具体持久化由 entry 层 RDB 实现注入。 */
export class TrafficService {
  private readonly port: TrafficLedgerPort;

  constructor(port: TrafficLedgerPort) {
    this.port = port;
  }

  async snapshot(range: TrafficRange = {}): Promise<TrafficLedgerSnapshot> {
    return this.port.querySnapshot(range);
  }

  async listConnections(limit: number = 200): Promise<TrafficConnectionRecord[]> {
    return this.port.listConnections(limit);
  }

  async retentionDays(): Promise<number> {
    return this.port.getRetentionDays();
  }

  async setRetentionDays(days: number): Promise<void> {
    await this.port.setRetentionDays(days);
    await this.pruneExpired();
  }

  async pruneExpired(now: number = Date.now()): Promise<void> {
    const days = await this.port.getRetentionDays();
    const cutoff = now - days * 24 * 60 * 60 * 1000;
    await this.port.prune(cutoff);
  }

  async clearAll(): Promise<void> {
    await this.port.clearAll();
  }
}

let singleton: TrafficService | null = null;

export function configureTrafficLedger(port: TrafficLedgerPort): TrafficService {
  singleton = new TrafficService(port);
  return singleton;
}

export function trafficService(): TrafficService {
  if (singleton === null) throw new Error('TrafficService 尚未初始化');
  return singleton;
}
