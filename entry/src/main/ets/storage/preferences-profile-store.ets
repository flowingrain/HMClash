import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import type { ClashProfile } from '@hmclash/clash-core';
import type { ProfileStorePort } from '@hmclash/storage';
import { describeError, logWarn } from '@hmclash/shared';

const STORE_NAME = 'hmclash_profiles';
const PROFILES_KEY = 'profiles';
const ACTIVE_KEY = 'active_id';
const SELECTIONS_KEY = 'selections';

/** 用 Preferences 持久化配置档案与当前激活项。 */
export class PreferencesProfileStore implements ProfileStorePort {
  private readonly context: common.UIAbilityContext;
  private storePromise: Promise<preferences.Preferences> | null = null;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  private store(): Promise<preferences.Preferences> {
    if (this.storePromise === null) {
      this.storePromise = preferences.getPreferences(this.context, STORE_NAME);
    }
    return this.storePromise;
  }

  async list(): Promise<ClashProfile[]> {
    try {
      const store = await this.store();
      const raw = await store.get(PROFILES_KEY, '[]');
      const parsed = JSON.parse(typeof raw === 'string' ? raw : '[]') as ClashProfile[];
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      logWarn(`读取配置档案失败：${describeError(error)}`);
      return [];
    }
  }

  async add(profile: ClashProfile): Promise<void> {
    const profiles = (await this.list()).filter((item: ClashProfile) => item.id !== profile.id);
    profiles.push(profile);
    await this.writeProfiles(profiles);
    if ((await this.getActiveId()) === null) await this.setActiveId(profile.id);
  }

  async remove(id: string): Promise<void> {
    const profiles = (await this.list()).filter((item: ClashProfile) => item.id !== id);
    await this.writeProfiles(profiles);
    const allSelections = await this.readAllSelections();
    if (allSelections[id] !== undefined) {
      const next: Record<string, Record<string, string>> = {};
      for (const key of Object.keys(allSelections)) {
        if (key !== id) next[key] = allSelections[key];
      }
      await this.writeAllSelections(next);
    }
    if ((await this.getActiveId()) === id) await this.setActiveId(null);
  }

  async get(id: string): Promise<ClashProfile | null> {
    const profiles = await this.list();
    return profiles.find((item: ClashProfile) => item.id === id) ?? null;
  }

  async getActiveId(): Promise<string | null> {
    try {
      const store = await this.store();
      const value = await store.get(ACTIVE_KEY, '');
      return typeof value === 'string' && value.length > 0 ? value : null;
    } catch (error) {
      logWarn(`读取激活配置失败：${describeError(error)}`);
      return null;
    }
  }

  async setActiveId(id: string | null): Promise<void> {
    const store = await this.store();
    await store.put(ACTIVE_KEY, id ?? '');
    await store.flush();
  }

  async getSelections(profileId: string): Promise<Record<string, string>> {
    const all = await this.readAllSelections();
    const selected = all[profileId];
    if (selected === undefined || selected === null || typeof selected !== 'object') return {};
    const result: Record<string, string> = {};
    for (const key of Object.keys(selected)) {
      const value = selected[key];
      if (typeof value === 'string' && value.length > 0) result[key] = value;
    }
    return result;
  }

  async setSelection(profileId: string, groupName: string, selection: string): Promise<void> {
    const all = await this.readAllSelections();
    const current = all[profileId] ?? {};
    const next: Record<string, string> = {};
    for (const key of Object.keys(current)) next[key] = current[key];
    next[groupName] = selection;
    all[profileId] = next;
    await this.writeAllSelections(all);
  }

  private async readAllSelections(): Promise<Record<string, Record<string, string>>> {
    try {
      const store = await this.store();
      const raw = await store.get(SELECTIONS_KEY, '{}');
      const parsed = JSON.parse(typeof raw === 'string' ? raw : '{}') as Record<string, Record<string, string>>;
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed;
    } catch (error) {
      logWarn(`读取节点选择失败：${describeError(error)}`);
      return {};
    }
  }

  private async writeAllSelections(all: Record<string, Record<string, string>>): Promise<void> {
    const store = await this.store();
    await store.put(SELECTIONS_KEY, JSON.stringify(all));
    await store.flush();
  }

  private async writeProfiles(profiles: ClashProfile[]): Promise<void> {
    const store = await this.store();
    await store.put(PROFILES_KEY, JSON.stringify(profiles));
    await store.flush();
  }
}
