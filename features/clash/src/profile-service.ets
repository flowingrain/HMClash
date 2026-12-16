import {
  EMPTY_CONFIG,
  applyGeodataMmdbPath,
  convertShareLinksToClashYaml,
  isShareLinkSubscription,
  normalizeMihomoDnsConfig,
  stripUnavailableGeodataRules,
  loadSubscription,
  newProfile,
  parseClashConfig,
  type ClashConfig,
  type ClashMode,
  type ClashProfile,
  type SubscriptionFetcher,
} from '@hmclash/clash-core';
import { sortNewestFirst, type ProfileStorePort } from '@hmclash/storage';
import { describeError, logInfo, logWarn } from '@hmclash/shared';
import { HttpSubscriptionFetcher } from './subscription-client';

export interface RefreshSummary {
  readonly refreshed: number;
  readonly failed: number;
}

export interface ProfileServiceOptions {
  readonly fetcher?: SubscriptionFetcher;
  /** 本机可用的 Country.mmdb 绝对路径；为空时按数据库缺失降级规则。 */
  readonly geodataMmdbPath?: string;
}

/** 配置档案服务：负责导入、激活、刷新与解析，不触碰文件系统。 */
export class ProfileService {
  private readonly store: ProfileStorePort;
  private readonly fetcher: SubscriptionFetcher;
  private readonly geodataMmdbPath: string;
  private profiles: ClashProfile[] = [];
  private activeId: string | null = null;
  private importWarning = '';

  constructor(store: ProfileStorePort, options: ProfileServiceOptions = {}) {
    this.store = store;
    this.fetcher = options.fetcher ?? new HttpSubscriptionFetcher();
    this.geodataMmdbPath = options.geodataMmdbPath ?? '';
  }

  async load(): Promise<void> {
    this.profiles = sortNewestFirst(await this.store.list());
    this.activeId = await this.store.getActiveId();
  }

  list(): ClashProfile[] {
    return this.profiles;
  }

  getActiveId(): string | null {
    return this.activeId;
  }

  /** 最近一次导入或刷新中跳过无法解析分享链接的提示；无跳过时为空。 */
  getLastImportWarning(): string {
    return this.importWarning;
  }

  /** 把订阅或手动输入内容规整为可存储的 Clash YAML；格式不支持时抛错。 */
  private prepareContent(content: string): string {
    this.importWarning = '';
    let prepared = content;
    if (isShareLinkSubscription(content)) {
      const converted = convertShareLinksToClashYaml(content);
      if (converted === null) {
        throw new Error('分享链接无法解析：仅支持 vless / vmess / trojan / ss，且需要包含有效地址与端口');
      }
      if (converted.skipped.length > 0) {
        this.importWarning = `已跳过 ${converted.skipped.length} 条无法解析的分享链接：${converted.skipped.slice(0, 3).join('；')}`;
        logWarn(`已跳过 ${converted.skipped.length} 条无法解析的分享链接`);
      }
      logInfo(`已把 ${converted.parsed} 条分享链接转换为 Clash 配置`);
      prepared = converted.yaml;
    }
    if (this.geodataMmdbPath.length > 0) return prepared;
    const sanitized = stripUnavailableGeodataRules(prepared);
    if (sanitized.removed > 0) {
      const warning = `已跳过 ${sanitized.removed} 条依赖 GeoIP/GeoSite 数据库的规则（本机未内置数据库）`;
      this.importWarning = this.importWarning.length > 0
        ? `${this.importWarning}；${warning}`
        : warning;
      logWarn(warning);
    }
    return sanitized.content;
  }

  async importText(name: string, source: string, content: string): Promise<ClashProfile> {
    const stored = this.prepareContent(content);
    const profile = newProfile(name, source, stored);
    await this.store.add(profile);
    await this.load();
    logInfo(`导入配置：${name}`);
    return profile;
  }

  /** 从 http(s) 订阅链接拉取内容并保存 URL，供后续手动/定时刷新。 */
  async importUrl(name: string, url: string): Promise<ClashProfile> {
    const trimmed = url.trim();
    const content = await loadSubscription(trimmed, this.fetcher);
    const stored = this.prepareContent(content);
    const profile = newProfile(name, 'url', stored, trimmed);
    await this.store.add(profile);
    await this.load();
    logInfo(`导入配置：${name}`);
    return profile;
  }

  /**
   * 手动刷新单个订阅：拉取并校验新内容后才覆盖旧档案；
   * 拉取失败、格式不支持或未解析出节点/策略组时保留旧配置并抛错。
   */
  async refresh(id: string): Promise<ClashProfile> {
    const profile = await this.store.get(id);
    if (profile === null) throw new Error('配置档案不存在');
    const url = profile.url;
    if (url === undefined || url.length === 0) {
      throw new Error('该配置未保存订阅链接，无法刷新');
    }
    let content = '';
    let stored = '';
    try {
      content = await loadSubscription(url, this.fetcher);
      stored = this.prepareContent(content);
      const parsed = parseClashConfig(stored);
      if (parsed.proxies.length === 0 && parsed.proxyGroups.length === 0) {
        throw new Error('订阅内容未解析出节点或策略组，已保留原配置');
      }
    } catch (error) {
      logWarn(`刷新订阅失败（${profile.name}）：${describeError(error)}`);
      throw new Error(describeError(error));
    }
    const updated: ClashProfile = {
      id: profile.id,
      name: profile.name,
      source: profile.source,
      content: stored,
      createdAt: profile.createdAt,
      url: url,
      updatedAt: Date.now(),
      mode: profile.mode,
    };
    await this.store.add(updated);
    await this.load();
    logInfo(`刷新配置：${profile.name}`);
    return updated;
  }

  /** 依次刷新所有保存了 URL 的订阅；单条失败不影响其它订阅与旧配置。 */
  async refreshSubscriptions(): Promise<RefreshSummary> {
    await this.load();
    const targets = this.profiles.filter(
      (profile: ClashProfile) => profile.url !== undefined && profile.url.length > 0,
    );
    let refreshed = 0;
    let failed = 0;
    for (const profile of targets) {
      try {
        await this.refresh(profile.id);
        refreshed += 1;
      } catch (error) {
        failed += 1;
        logWarn(`定时刷新订阅失败（${profile.name}）：${describeError(error)}`);
      }
    }
    return { refreshed: refreshed, failed: failed };
  }

  async select(id: string): Promise<void> {
    await this.store.setActiveId(id);
    this.activeId = id;
  }

  async remove(id: string): Promise<void> {
    await this.store.remove(id);
    await this.load();
    logInfo(`删除配置：${id}`);
  }

  /** 当前激活配置生效的连接方式：优先用户覆盖，否则使用配置内容中的 mode。 */
  async activeMode(): Promise<ClashMode> {
    if (this.activeId === null) return 'rule';
    const profile = await this.store.get(this.activeId);
    if (profile === null) return 'rule';
    if (profile.mode === 'rule' || profile.mode === 'global' || profile.mode === 'direct') {
      return profile.mode;
    }
    const config = await this.activeConfig();
    return config.mode;
  }

  /** 保存当前激活配置的连接方式覆盖。 */
  async setActiveMode(mode: ClashMode): Promise<void> {
    if (this.activeId === null) throw new Error('没有激活的配置，请先选择配置');
    const profile = await this.store.get(this.activeId);
    if (profile === null) throw new Error('配置档案不存在');
    const updated: ClashProfile = {
      id: profile.id,
      name: profile.name,
      source: profile.source,
      content: profile.content,
      createdAt: profile.createdAt,
      url: profile.url,
      updatedAt: profile.updatedAt,
      mode: mode,
    };
    await this.store.add(updated);
    await this.load();
    logInfo(`切换连接方式：${mode}`);
  }

  /** 读取当前激活配置保存的策略组节点选择。 */
  async activeSelections(): Promise<Record<string, string>> {
    if (this.activeId === null) return {};
    return this.store.getSelections(this.activeId);
  }

  /** 保存当前激活配置中某个策略组的节点选择。 */
  async selectNode(groupName: string, selection: string): Promise<void> {
    if (this.activeId === null) throw new Error('没有激活的配置，请先选择配置');
    await this.store.setSelection(this.activeId, groupName, selection);
    logInfo(`切换节点：${groupName} -> ${selection}`);
  }

  async activeConfig(): Promise<ClashConfig> {
    if (this.activeId === null) return EMPTY_CONFIG;
    const profile = await this.store.get(this.activeId);
    if (profile === null) return EMPTY_CONFIG;
    const content = this.normalizeContent(profile.content);
    if (content === null) return EMPTY_CONFIG;
    try {
      return parseClashConfig(content);
    } catch (error) {
      logWarn(`解析配置失败：${describeError(error)}`);
      return EMPTY_CONFIG;
    }
  }

  /** 读取激活配置的原文，供 native 内核使用。 */
  async activeContent(): Promise<string> {
    if (this.activeId === null) return '';
    const profile = await this.store.get(this.activeId);
    if (profile === null) return '';
    const content = this.normalizeContent(profile.content);
    let resolved = content === null ? profile.content : content;
    if (this.geodataMmdbPath.length > 0) {
      resolved = applyGeodataMmdbPath(resolved, this.geodataMmdbPath);
    }
    return normalizeMihomoDnsConfig(resolved);
  }

  /** 旧档案保存的分享链接在读取时即时转换为 Clash YAML；无法转换时返回 null。 */
  private normalizeContent(content: string): string | null {
    let result = content;
    if (isShareLinkSubscription(content)) {
      const converted = convertShareLinksToClashYaml(content);
      if (converted === null) return null;
      result = converted.yaml;
    }
    // 旧档案可能在数据库缺失时保存了地理规则；仅在数据库不可用时降级跳过。
    if (this.geodataMmdbPath.length > 0) return result;
    return stripUnavailableGeodataRules(result).content;
  }
}

let singleton: ProfileService | null = null;

export function configureProfiles(
  store: ProfileStorePort,
  options?: ProfileServiceOptions,
): ProfileService {
  singleton = new ProfileService(store, options);
  return singleton;
}

export function profileService(): ProfileService {
  if (singleton === null) throw new Error('ProfileService 尚未初始化');
  return singleton;
}
