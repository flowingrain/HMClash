import {
  DEFAULT_NETWORK_SETTINGS,
  validateDnsServers,
  type NetworkSettings,
} from '@hmclash/clash-core';
import type { NetworkSettingsStorePort } from '@hmclash/storage';

export class NetworkSettingsService {
  private readonly port: NetworkSettingsStorePort;
  private currentSettings: NetworkSettings = DEFAULT_NETWORK_SETTINGS;

  constructor(port: NetworkSettingsStorePort) {
    this.port = port;
  }

  async load(): Promise<NetworkSettings> {
    this.currentSettings = await this.port.load();
    return this.currentSettings;
  }

  async get(): Promise<NetworkSettings> {
    return this.load();
  }

  async save(settings: NetworkSettings): Promise<void> {
    const validation = validateDnsServers(settings.customDns);
    if (validation.error.length > 0) throw new Error(validation.error);
    this.currentSettings = {
      ipv6: settings.ipv6,
      customDns: validation.servers.join(', '),
    };
    await this.port.save(this.currentSettings);
  }
}

let singleton: NetworkSettingsService | null = null;

export function configureNetworkSettings(port: NetworkSettingsStorePort): NetworkSettingsService {
  singleton = new NetworkSettingsService(port);
  return singleton;
}

export function networkSettingsService(): NetworkSettingsService {
  if (singleton === null) throw new Error('NetworkSettingsService 尚未初始化');
  return singleton;
}
