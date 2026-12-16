import type { KernelLogEntry } from '@hmclash/clash-core';

/** 日志有界持久化端口；实现必须自行保证容量上限。 */
export interface LogStorePort {
  load(): Promise<KernelLogEntry[]>;
  save(entries: readonly KernelLogEntry[]): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryLogStore implements LogStorePort {
  private entries: KernelLogEntry[] = [];

  async load(): Promise<KernelLogEntry[]> {
    return this.entries.slice();
  }

  async save(entries: readonly KernelLogEntry[]): Promise<void> {
    this.entries = entries.slice();
  }

  async clear(): Promise<void> {
    this.entries = [];
  }
}
