import {
  formatLogsForExport,
  mergeLedgerLogs,
  pruneLedgerLogs,
  type LedgerLogEntry,
} from '@hmclash/clash-core';
import type { LogStorePort } from '@hmclash/storage';
import { describeError, logWarn } from '@hmclash/shared';

export type LogTextWriter = (text: string) => Promise<string>;

/** 日志能力：有界合并、持久化加载、清空与导出文本。 */
export class LogService {
  private readonly port: LogStorePort;
  private readonly writer: LogTextWriter | null;

  constructor(port: LogStorePort, writer: LogTextWriter | null = null) {
    this.port = port;
    this.writer = writer;
  }

  async load(): Promise<LedgerLogEntry[]> {
    const stored = await this.port.load();
    const pruned = pruneLedgerLogs(stored, Date.now());
    if (pruned.length !== stored.length) {
      await this.persist(pruned);
    }
    return pruned;
  }

  async merge(
    existing: readonly LedgerLogEntry[],
    incoming: readonly LedgerLogEntry[],
  ): Promise<LedgerLogEntry[]> {
    const merged = pruneLedgerLogs(mergeLedgerLogs(existing, incoming), Date.now());
    await this.persist(merged);
    return merged;
  }

  async clear(): Promise<void> {
    await this.port.clear();
  }

  exportText(entries: readonly LedgerLogEntry[]): string {
    return formatLogsForExport(entries);
  }

  /** 导出到本地文件；未注入写入器时返回空串表示仅支持文本导出。 */
  async writeExport(entries: readonly LedgerLogEntry[]): Promise<string> {
    if (this.writer === null) return '';
    return this.writer(formatLogsForExport(entries));
  }

  private async persist(entries: readonly LedgerLogEntry[]): Promise<void> {
    try {
      await this.port.save(entries);
    } catch (error) {
      logWarn(`持久化日志失败：${describeError(error)}`);
    }
  }
}

let singleton: LogService | null = null;

export function configureLogService(port: LogStorePort, writer?: LogTextWriter): LogService {
  singleton = new LogService(port, writer ?? null);
  return singleton;
}

export function logService(): LogService {
  if (singleton === null) throw new Error('LogService 尚未初始化');
  return singleton;
}
