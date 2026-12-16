import {
  EMPTY_CONFIG,
  applyGeodataMmdbPath,
  convertShareLinksToClashYaml,
  expandProxyProviders,
  isShareLinkSubscription,
  normalizeMihomoDnsConfig,
  parseClashConfig,
  parseProviderPayload,
  globalModeIssue,
  normalizeSelections,
  stripUnavailableGeodataRules,
  withGlobalGroup,
  createRefreshReport,
  setRefreshStage,
  applyNetworkSettings,
  applyDefaultNetworkPolicy,
  validateGroupGraph,
  describeGroupGraphIssue,
  parseRuleProviders,
  ruleProviderStatuses,
  validateRuleProviderPayload,
  loadSubscription,
  newProfile,
  type ClashConfig,
  type ClashMode,
  type ClashProfile,
  type NetworkSettings,
  type ProxyProviderDefinition,
  type RefreshReport,
  type RuleProviderInfo,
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
  /** 本机 geosite.dat 是否可用；与 mmdb 分开决定跳过 GEOIP/GEOSITE 规则。 */
  readonly geositeAvailable?: boolean;
  /** file 类型 proxy-provider 的读取实现（ArkTS 文件系统）；未注入时不支持 file provider。 */
  readonly readFileText?: (path: string) => Promise<string>;
  /** DNS / IPv6 设置来源；未注入时沿用订阅原配置。 */
  readonly networkSettings?: () => Promise<NetworkSettings>;
}

/** 配置档案服务：负责导入、激活、刷新与解析，不触碰文件系统。 */
export class ProfileService {
  private readonly store: ProfileStorePort;
  private readonly fetcher: SubscriptionFetcher;
  private readonly geodataMmdbPath: string;
  private readonly geositeAvailable: boolean;
  private readonly readFileText: ((path: string) => Promise<string>) | null;
  private readonly networkSettings: (() => Promise<NetworkSettings>) | null;
  private profiles: ClashProfile[] = [];
  private activeId: string | null = null;
  private importWarning = '';
  private providerWarnings: string[] = [];
  private selectionWarnings: string[] = [];
  private lastRefreshReport: RefreshReport | null = null;
  private ruleProviderFailures: Record<string, string> = {};

  constructor(store: ProfileStorePort, options: ProfileServiceOptions = {}) {
    this.store = store;
    this.fetcher = options.fetcher ?? new HttpSubscriptionFetcher();
    this.geodataMmdbPath = options.geodataMmdbPath ?? '';
    this.geositeAvailable = options.geositeAvailable === true;
    this.readFileText = options.readFileText ?? null;
    this.networkSettings = options.networkSettings ?? null;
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

  /** 最近一次 provider 获取失败（已回退旧缓存或暂缺）的提示。 */
  getProviderWarnings(): string[] {
    return this.providerWarnings.slice();
  }

  getSelectionWarnings(): string[] {
    return this.selectionWarnings.slice();
  }

  getLastRefreshReport(): RefreshReport | null {
    return this.lastRefreshReport;
  }

  /** 在真正连接/重连加载后更新内核加载与实际生效两态。 */
  markRefreshKernelResult(
    profileId: string,
    loaded: boolean,
    effective: boolean,
    detail: string,
  ): void {
    if (this.lastRefreshReport === null || this.lastRefreshReport.profileId !== profileId) return;
    let report = this.lastRefreshReport;
    report = setRefreshStage(
      report,
      'kernelLoad',
      loaded ? 'success' : 'failed',
      loaded ? detail : detail,
      { requiresReconnect: !loaded },
    );
    report = setRefreshStage(
      report,
      'effective',
      effective ? 'success' : loaded ? 'pending' : 'failed',
      detail,
    );
    this.lastRefreshReport = report;
  }

  /** 当前激活配置的 rule-provider 状态列表（只读，不编辑本地规则）。 */
  async activeRuleProviders(): Promise<RuleProviderInfo[]> {
    if (this.activeId === null) return [];
    const profile = await this.store.get(this.activeId);
    if (profile === null) return [];
    const content = this.normalizeContent(profile.content) ?? profile.content;
    const defs = parseRuleProviders(content);
    return ruleProviderStatuses(defs, profile.providerCache ?? {}, this.ruleProviderFailures);
  }

  /** 手动更新单个 rule-provider：获取并校验后仅写入应用侧缓存，不改写订阅本体。 */
  async refreshRuleProvider(profileId: string, providerName: string): Promise<RuleProviderInfo> {
    const profile = await this.store.get(profileId);
    if (profile === null) throw new Error('配置档案不存在');
    const content = this.normalizeContent(profile.content) ?? profile.content;
    const defs = parseRuleProviders(content);
    let definition: RuleProviderInfo | null = null;
    for (const status of ruleProviderStatuses(defs, profile.providerCache ?? {}, this.ruleProviderFailures)) {
      if (status.name === providerName) definition = status;
    }
    if (definition === null) throw new Error(`未找到 rule-provider：${providerName}`);
    try {
      let payload = '';
      if (definition.type === 'file') {
        const path = definition.path ?? '';
        if (path.length === 0) throw new Error('缺少 path');
        if (this.readFileText === null) throw new Error('file 读取未接线');
        payload = await this.readFileText(path);
      } else {
        const url = definition.url ?? '';
        if (url.length === 0) throw new Error('缺少 url');
        payload = await loadSubscription(url, this.fetcher);
      }
      validateRuleProviderPayload(payload);
      const providerCache: Record<string, string> = {};
      const previous = profile.providerCache ?? {};
      for (const key of Object.keys(previous)) providerCache[key] = previous[key];
      providerCache[`rule:${providerName}`] = payload;
      const failures: Record<string, string> = {};
      for (const key of Object.keys(this.ruleProviderFailures)) {
        if (key !== providerName) failures[key] = this.ruleProviderFailures[key];
      }
      this.ruleProviderFailures = failures;
      const updated: ClashProfile = {
        id: profile.id, name: profile.name, source: profile.source, content: profile.content,
        createdAt: profile.createdAt, url: profile.url, updatedAt: profile.updatedAt,
        mode: profile.mode, providerCache,
      };
      await this.store.add(updated);
      await this.load();
      return {
        name: definition.name,
        type: definition.type,
        behavior: definition.behavior,
        format: definition.format,
        url: definition.url,
        path: definition.path,
        interval: definition.interval,
        proxy: definition.proxy,
        state: 'updated',
        detail: `已更新，内容 ${payload.length} 字符`,
      };
    } catch (error) {
      const message = describeError(error);
      this.ruleProviderFailures[providerName] = message;
      throw new Error(`更新规则集失败：${message}`);
    }
  }

  private async fetchProviderPayload(provider: ProxyProviderDefinition): Promise<string> {
    if (provider.type === 'file') {
      const path = provider.path ?? '';
      if (path.length === 0) throw new Error(`provider ${provider.name} 缺少 path`);
      if (this.readFileText === null) throw new Error(`provider ${provider.name} 的 file 读取未接线`);
      return this.readFileText(path);
    }
    const url = provider.url ?? '';
    if (url.length === 0) throw new Error(`provider ${provider.name} 缺少 url`);
    return loadSubscription(url, this.fetcher);
  }

  /**
   * 获取所有 provider 的节点内容；单个失败时保留旧缓存并记录警告，
   * 没有旧缓存则留空等待后续更新，不阻断配置本身的导入/刷新。
   */
  private async resolveProviderCache(
    config: ClashConfig,
    previous?: Record<string, string>,
  ): Promise<Record<string, string>> {
    this.providerWarnings = [];
    const cache: Record<string, string> = {};
    const providers = config.proxyProviders ?? [];
    for (const provider of providers) {
      try {
        const payload = await this.fetchProviderPayload(provider);
        if (parseProviderPayload(payload).length === 0) {
          throw new Error('provider 未解析出节点');
        }
        cache[provider.name] = payload;
      } catch (error) {
        const old = previous === undefined ? undefined : previous[provider.name];
        if (old !== undefined) cache[provider.name] = old;
        const message = `provider ${provider.name} 更新失败：${describeError(error)}${old !== undefined ? '（已保留旧节点）' : ''}`;
        this.providerWarnings.push(message);
        logWarn(message);
      }
    }
    return cache;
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
    const sanitized = stripUnavailableGeodataRules(prepared, {
      mmdb: this.geodataMmdbPath.length > 0,
      geosite: this.geositeAvailable,
    });
    if (sanitized.removed > 0) {
      const warning = `已跳过 ${sanitized.removed} 条依赖缺失 GeoIP/GeoSite 数据库的规则`;
      this.importWarning = this.importWarning.length > 0
        ? `${this.importWarning}；${warning}`
        : warning;
      logWarn(warning);
    }
    return sanitized.content;
  }

  async importText(name: string, source: string, content: string): Promise<ClashProfile> {
    const stored = this.prepareContent(content);
    const base = newProfile(name, source, stored);
    const providerCache = await this.resolveProviderCache(parseClashConfig(stored));
    const profile: ClashProfile = {
      id: base.id,
      name: base.name,
      source: base.source,
      content: base.content,
      createdAt: base.createdAt,
      url: base.url,
      updatedAt: base.updatedAt,
      mode: base.mode,
      providerCache,
    };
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
    const base = newProfile(name, 'url', stored, trimmed);
    const providerCache = await this.resolveProviderCache(parseClashConfig(stored));
    const profile: ClashProfile = {
      id: base.id,
      name: base.name,
      source: base.source,
      content: base.content,
      createdAt: base.createdAt,
      url: base.url,
      updatedAt: base.updatedAt,
      mode: base.mode,
      providerCache,
    };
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
    this.lastRefreshReport = createRefreshReport(id, Date.now());
    if (profile === null) {
      this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'fetch', 'failed', '配置档案不存在');
      throw new Error('配置档案不存在');
    }
    const url = profile.url;
    if (url === undefined || url.length === 0) {
      this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'fetch', 'failed', '未保存订阅链接');
      throw new Error('该配置未保存订阅链接，无法刷新');
    }
    let content = '';
    let stored = '';
    try {
      content = await loadSubscription(url, this.fetcher);
      this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'fetch', 'success', '');
      stored = this.prepareContent(content);
      const parsed = parseClashConfig(stored);
      this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'parse', 'success', '');
      if (parsed.proxies.length === 0 && parsed.proxyGroups.length === 0) {
        throw new Error('订阅内容未解析出节点或策略组，已保留原配置');
      }
      this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'validate', 'success', '');
    } catch (error) {
      const message = describeError(error);
      const fetchDone = this.lastRefreshReport.stages[0].status === 'success';
      const parseDone = this.lastRefreshReport.stages[1].status === 'success';
      if (!fetchDone) {
        this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'fetch', 'failed', message);
      } else if (!parseDone) {
        this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'parse', 'failed', message);
      } else {
        this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'validate', 'failed', message);
      }
      logWarn(`刷新订阅失败（${profile.name}）：${message}`);
      throw new Error(message);
    }
    const parsed = parseClashConfig(stored);
    const providerCache = await this.resolveProviderCache(parsed, profile.providerCache);
    const updated: ClashProfile = {
      id: profile.id,
      name: profile.name,
      source: profile.source,
      content: stored,
      createdAt: profile.createdAt,
      url: url,
      updatedAt: Date.now(),
      mode: profile.mode,
      providerCache,
    };
    await this.store.add(updated);
    this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'kernelLoad', 'pending', '', {
      persisted: true,
      requiresReconnect: true,
    });
    this.lastRefreshReport = setRefreshStage(this.lastRefreshReport, 'effective', 'pending', '');
    this.lastRefreshReport = {
      profileId: this.lastRefreshReport.profileId,
      updatedAt: Date.now(),
      stages: this.lastRefreshReport.stages,
      requiresReconnect: this.lastRefreshReport.requiresReconnect,
      persisted: this.lastRefreshReport.persisted,
    };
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
      providerCache: profile.providerCache,
    };
    await this.store.add(updated);
    await this.load();
    logInfo(`切换连接方式：${mode}`);
  }

  /** 读取激活配置保存的策略组节点选择，并按当前配置/provider 成员归一失效值。 */
  async activeSelections(): Promise<Record<string, string>> {
    this.selectionWarnings = [];
    if (this.activeId === null) return {};
    const raw = await this.store.getSelections(this.activeId);
    const config = await this.activeConfig();
    const normalized = normalizeSelections(config, raw);
    if (normalized.changed) {
      for (const fallback of normalized.fallbacks) {
        await this.store.setSelection(this.activeId, fallback.group, fallback.to);
        this.selectionWarnings.push(fallback.reason);
        logWarn(fallback.reason);
      }
    }
    return normalized.selections;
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
      const parsed = parseClashConfig(content);
      return withGlobalGroup(expandProxyProviders(parsed, profile.providerCache ?? {}).config);
    } catch (error) {
      logWarn(`解析配置失败：${describeError(error)}`);
      return EMPTY_CONFIG;
    }
  }

  /** 校验当前激活配置的策略组图（重复组名、悬空成员、循环引用）；合法返回空串。 */
  async configIssue(): Promise<string> {
    const config = await this.activeConfig();
    return describeGroupGraphIssue(validateGroupGraph(config));
  }

  /** 校验当前配置在指定连接方式下是否可连接；返回错误文案或空串。 */
  async modeIssue(mode: ClashMode): Promise<string> {
    const config = await this.activeConfig();
    const selections = await this.activeSelections();
    const issue = globalModeIssue(config, mode, selections);
    return issue === null ? '' : issue;
  }

  /** 单独更新指定配置档案的某个 provider；失败保留旧缓存并返回警告。 */
  async refreshProvider(profileId: string, providerName: string): Promise<ClashProfile | null> {
    const profile = await this.store.get(profileId);
    if (profile === null) throw new Error('配置档案不存在');
    const parsed = parseClashConfig(this.prepareContent(profile.content));
    const provider = (parsed.proxyProviders ?? []).find((item) => item.name === providerName);
    if (provider === undefined) throw new Error(`未找到 provider：${providerName}`);
    const previous = profile.providerCache ?? {};
    try {
      const payload = await this.fetchProviderPayload(provider);
      if (parseProviderPayload(payload).length === 0) throw new Error('provider 未解析出节点');
      const providerCache: Record<string, string> = {};
      for (const key of Object.keys(previous)) providerCache[key] = previous[key];
      providerCache[providerName] = payload;
      const updated: ClashProfile = {
        id: profile.id,
        name: profile.name,
        source: profile.source,
        content: profile.content,
        createdAt: profile.createdAt,
        url: profile.url,
        updatedAt: profile.updatedAt,
        mode: profile.mode,
        providerCache,
      };
      await this.store.add(updated);
      await this.load();
      this.providerWarnings = [];
      return updated;
    } catch (error) {
      const message = `provider ${providerName} 更新失败：${describeError(error)}（已保留旧节点）`;
      this.providerWarnings = [message];
      logWarn(message);
      return null;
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
    if (this.networkSettings !== null) {
      const settings = await this.networkSettings();
      resolved = applyNetworkSettings(resolved, settings);
      resolved = applyDefaultNetworkPolicy(resolved, settings, {
        mmdb: this.geodataMmdbPath.length > 0,
        geosite: this.geositeAvailable,
      });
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
    // 旧档案可能在数据库缺失时保存了地理规则；仅在对应数据库不可用时降级跳过。
    return stripUnavailableGeodataRules(result, {
      mmdb: this.geodataMmdbPath.length > 0,
      geosite: this.geositeAvailable,
    }).content;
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
