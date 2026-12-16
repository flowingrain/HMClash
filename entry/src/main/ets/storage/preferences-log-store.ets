import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import type { KernelLogEntry } from '@hmclash/clash-core';
import type { LogStorePort } from '@hmclash/storage';
import { describeError, logWarn } from '@hmclash/shared';

const STORE_NAME = 'hmclash_logs';
const LOGS_KEY = 'logs';
const MAX_ENTRIES = 500;

/** 有界日志持久化：Preferences 中只保留最近 500 条，写入前截断。 */
export class PreferencesLogStore implements LogStorePort {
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

  async load(): Promise<KernelLogEntry[]> {
    try {
      const store = await this.store();
      const raw = await store.get(LOGS_KEY, '[]');
      const parsed = JSON.parse(typeof raw === 'string' ? raw : '[]') as KernelLogEntry[];
      return Array.isArray(parsed) ? parsed.slice(-MAX_ENTRIES) : [];
    } catch (error) {
      logWarn(`读取持久化日志失败：${describeError(error)}`);
      return [];
    }
  }

  async save(entries: readonly KernelLogEntry[]): Promise<void> {
    const bounded = entries.slice(-MAX_ENTRIES);
    const store = await this.store();
    await store.put(LOGS_KEY, JSON.stringify(bounded));
    await store.flush();
  }

  async clear(): Promise<void> {
    const store = await this.store();
    await store.put(LOGS_KEY, '[]');
    await store.flush();
  }
}
