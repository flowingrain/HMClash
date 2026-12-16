import type { ClashProfile } from '@hmclash/clash-core';
export * from './traffic-store';
export * from './log-store';
export * from './settings-store';
export * from './schedule-store';

/** 配置档案存储端口。平台实现（Preferences）在 entry 层，端口层保持纯 TS。 */
export interface ProfileStorePort {
  list(): Promise<ClashProfile[]>;
  add(profile: ClashProfile): Promise<void>;
  remove(id: string): Promise<void>;
  get(id: string): Promise<ClashProfile | null>;
  getActiveId(): Promise<string | null>;
  setActiveId(id: string | null): Promise<void>;
  /** 读取某个配置档案保存的「策略组 -> 成员」选择表。 */
  getSelections(profileId: string): Promise<Record<string, string>>;
  /** 保存某个配置档案中单个策略组的成员选择。 */
  setSelection(profileId: string, groupName: string, selection: string): Promise<void>;
}

export function sortNewestFirst(profiles: readonly ClashProfile[]): ClashProfile[] {
  return [...profiles].sort((a, b) => b.createdAt - a.createdAt);
}

export class MemoryProfileStore implements ProfileStorePort {
  private readonly profiles = new Map<string, ClashProfile>();
  private readonly selections = new Map<string, Record<string, string>>();
  private activeId: string | null = null;

  async list(): Promise<ClashProfile[]> {
    return [...this.profiles.values()];
  }

  async add(profile: ClashProfile): Promise<void> {
    this.profiles.set(profile.id, profile);
    if (this.activeId === null) this.activeId = profile.id;
  }

  async remove(id: string): Promise<void> {
    this.profiles.delete(id);
    this.selections.delete(id);
    if (this.activeId === id) this.activeId = null;
  }

  async getSelections(profileId: string): Promise<Record<string, string>> {
    return { ...(this.selections.get(profileId) ?? {}) };
  }

  async setSelection(profileId: string, groupName: string, selection: string): Promise<void> {
    const current = this.selections.get(profileId) ?? {};
    this.selections.set(profileId, { ...current, [groupName]: selection });
  }

  async get(id: string): Promise<ClashProfile | null> {
    return this.profiles.get(id) ?? null;
  }

  async getActiveId(): Promise<string | null> {
    return this.activeId;
  }

  async setActiveId(id: string | null): Promise<void> {
    this.activeId = id;
  }
}
