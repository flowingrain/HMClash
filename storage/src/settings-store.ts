import type { NetworkSettings } from '@hmclash/clash-core';
import { DEFAULT_NETWORK_SETTINGS } from '@hmclash/clash-core';

/** DNS / IPv6 设置持久化端口。 */
export interface NetworkSettingsStorePort {
  load(): Promise<NetworkSettings>;
  save(settings: NetworkSettings): Promise<void>;
}

export class MemoryNetworkSettingsStore implements NetworkSettingsStorePort {
  private settings: NetworkSettings = DEFAULT_NETWORK_SETTINGS;

  async load(): Promise<NetworkSettings> {
    return this.settings;
  }

  async save(settings: NetworkSettings): Promise<void> {
    this.settings = settings;
  }
}
