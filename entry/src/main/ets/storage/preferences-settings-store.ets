import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { DEFAULT_NETWORK_SETTINGS, type NetworkSettings } from '@hmclash/clash-core';
import type { NetworkSettingsStorePort } from '@hmclash/storage';
import { describeError, logWarn } from '@hmclash/shared';

const STORE_NAME = 'hmclash_settings';
const KEY = 'network_settings';

interface ParsedNetworkSettings {
  ipv6?: boolean | null;
  customDns?: string;
}

export class PreferencesNetworkSettingsStore implements NetworkSettingsStorePort {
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

  async load(): Promise<NetworkSettings> {
    try {
      const store = await this.store();
      const raw = await store.get(KEY, '');
      if (typeof raw !== 'string' || raw.length === 0) return DEFAULT_NETWORK_SETTINGS;
      const parsed = JSON.parse(raw) as ParsedNetworkSettings;
      return {
        ipv6: parsed.ipv6 === true || parsed.ipv6 === false ? parsed.ipv6 : null,
        customDns: typeof parsed.customDns === 'string' ? parsed.customDns : '',
      };
    } catch (error) {
      logWarn(`读取网络设置失败：${describeError(error)}`);
      return DEFAULT_NETWORK_SETTINGS;
    }
  }

  async save(settings: NetworkSettings): Promise<void> {
    const store = await this.store();
    await store.put(KEY, JSON.stringify(settings));
    await store.flush();
  }
}
