import type {
  ClashMode,
  ClashProfile,
  ClashRule,
  SelectionGroup,
  KernelLogEntry,
  SelectionOption,
  TrafficConnectionRecord,
} from '@hmclash/clash-core';
import {
  isShareLinkSubscription,
  parseClashConfig,
  parseTrafficCollection,
  selectionGroups,
} from '@hmclash/clash-core';
import { describeError } from '@hmclash/shared';
import type { DelayOutcome, NavPageId } from '@hmclash/shared';
import type { TrafficLedgerSnapshot, TrafficRange } from '@hmclash/storage';
import { profileService } from './profile-service';
import { trafficService } from './traffic-service';
import { vpnController, type VpnSnapshot } from './vpn-controller';

export type TrafficRangeKey = 'today' | '7d' | '30d' | 'all';

const EMPTY_VPN: VpnSnapshot = {
  phase: 'disconnected',
  lastError: null,
  elapsedMs: 0,
  rxBytes: 0,
  txBytes: 0,
  rxBytesPerSecond: 0,
  txBytesPerSecond: 0,
};

const EMPTY_TRAFFIC_SNAPSHOT: TrafficLedgerSnapshot = {
  categories: [],
  nodes: [],
  targets: [],
  hourly: [],
  daily: [],
  sessions: [],
};

/** 页面共享的应用状态快照；页面只读此快照，不各自维护业务真相。 */
export interface AppSnapshot {
  readonly vpn: VpnSnapshot;
  readonly profiles: ClashProfile[];
  readonly activeId: string | null;
  readonly proxies: number;
  readonly rules: ClashRule[];
  readonly mode: ClashMode;
  readonly nodeGroups: SelectionGroup[];
  readonly nodeHint: string;
  readonly activeGroup: string;
  readonly delayOutcomes: Record<string, DelayOutcome>;
  readonly testingDelays: boolean;
  readonly switching: boolean;
  readonly switchState: string;
  readonly switchText: string;
  readonly refreshingId: string;
  readonly refreshErrors: Record<string, string>;
  readonly message: string;
  readonly messageIsError: boolean;
  readonly connectionRecords: TrafficConnectionRecord[];
  readonly kernelLogs: KernelLogEntry[];
  readonly connectionsLoaded: boolean;
  readonly connectionsError: string;
  readonly loadingConnections: boolean;
  readonly trafficSnapshot: TrafficLedgerSnapshot;
  readonly trafficRange: TrafficRangeKey;
  readonly trafficLoaded: boolean;
  readonly loadingTraffic: boolean;
  readonly trafficError: string;
  readonly currentPage: NavPageId;
}

type SnapshotListener = (snapshot: AppSnapshot) => void;

/**
 * 共享状态层：集中维护 VPN 快照、档案、模式、节点选择、测速、连接记录与提示消息。
 * 所有页面订阅同一实例，业务状态只在 ProfileService / VpnController 与本层修改。
 */
export class AppStore {
  private listeners: SnapshotListener[] = [];
  private vpnSubscribed = false;
  private started = false;
  private starting = false;

  private vpn: VpnSnapshot = EMPTY_VPN;
  private profiles: ClashProfile[] = [];
  private activeId: string | null = null;
  private proxies = 0;
  private rules: ClashRule[] = [];
  private mode: ClashMode = 'rule';
  private nodeGroups: SelectionGroup[] = [];
  private nodeHint = '';
  private activeGroup = '';
  private delayOutcomes: Record<string, DelayOutcome> = {};
  private testingDelays = false;
  private switching = false;
  private switchState = 'idle';
  private switchText = '';
  private refreshingId = '';
  private refreshErrors: Record<string, string> = {};
  private message = '';
  private messageIsError = false;
  private connectionRecords: TrafficConnectionRecord[] = [];
  private kernelLogs: KernelLogEntry[] = [];
  private logSessionId = '';
  private connectionsLoaded = false;
  private connectionsError = '';
  private loadingConnections = false;
  private trafficSnapshot: TrafficLedgerSnapshot = EMPTY_TRAFFIC_SNAPSHOT;
  private trafficRange: TrafficRangeKey = '7d';
  private trafficLoaded = false;
  private loadingTraffic = false;
  private trafficError = '';
  private currentPage: NavPageId = 'home';

  private vpnListener: (snapshot: VpnSnapshot) => void = (snapshot: VpnSnapshot): void => {
    this.vpn = snapshot;
    this.notify();
  };

  subscribe(listener: SnapshotListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
    listener(this.snapshot());
  }

  unsubscribe(listener: SnapshotListener): void {
    this.listeners = this.listeners.filter((item) => item !== listener);
  }

  snapshot(): AppSnapshot {
    return {
      vpn: this.vpn,
      profiles: this.profiles,
      activeId: this.activeId,
      proxies: this.proxies,
      rules: this.rules,
      mode: this.mode,
      nodeGroups: this.nodeGroups,
      nodeHint: this.nodeHint,
      activeGroup: this.activeGroup,
      delayOutcomes: this.delayOutcomes,
      testingDelays: this.testingDelays,
      switching: this.switching,
      switchState: this.switchState,
      switchText: this.switchText,
      refreshingId: this.refreshingId,
      refreshErrors: this.refreshErrors,
      message: this.message,
      messageIsError: this.messageIsError,
      connectionRecords: this.connectionRecords,
      kernelLogs: this.kernelLogs,
      connectionsLoaded: this.connectionsLoaded,
      connectionsError: this.connectionsError,
      loadingConnections: this.loadingConnections,
      trafficSnapshot: this.trafficSnapshot,
      trafficRange: this.trafficRange,
      trafficLoaded: this.trafficLoaded,
      loadingTraffic: this.loadingTraffic,
      trafficError: this.trafficError,
      currentPage: this.currentPage,
    };
  }

  async start(): Promise<void> {
    if (this.started || this.starting) return;
    this.starting = true;
    try {
      if (!this.vpnSubscribed) {
        vpnController().subscribe(this.vpnListener);
        this.vpnSubscribed = true;
      }
      await this.reload();
      this.started = true;
    } finally {
      this.starting = false;
    }
  }

  setCurrentPage(page: NavPageId): void {
    if (this.currentPage === page) return;
    this.currentPage = page;
    this.notify();
  }

  private setMessage(text: string, isError: boolean = false): void {
    this.message = text;
    this.messageIsError = isError;
  }

  clearMessage(): void {
    if (this.message.length === 0 && !this.messageIsError) return;
    this.setMessage('');
    this.notify();
  }

  showError(text: string): void {
    this.setMessage(text, true);
    this.notify();
  }

  /** 从 ProfileService 重新读取档案、当前配置、模式与选择。 */
  async reload(): Promise<void> {
    const service = profileService();
    await service.load();
    const profiles = service.list();
    const activeId = service.getActiveId();
    const content = await service.activeContent();
    const config = parseClashConfig(content);
    const storedSelections = await service.activeSelections();
    const groups = selectionGroups(config, storedSelections);
    this.profiles = profiles;
    this.activeId = activeId;
    this.proxies = config.proxies.length;
    this.rules = config.rules.slice();
    this.mode = await service.activeMode();
    this.nodeGroups = groups;
    this.nodeHint = this.computeNodeHint(activeId, profiles, content, config.proxies.length, config.proxyGroups.length, groups.length);
    let activeValid = false;
    for (const group of groups) {
      if (group.name === this.activeGroup) activeValid = true;
    }
    if (!activeValid) this.activeGroup = groups.length > 0 ? groups[0].name : '';
    this.notify();
  }

  private computeNodeHint(
    activeId: string | null,
    profiles: ClashProfile[],
    content: string,
    proxyCount: number,
    groupCount: number,
    selectCount: number,
  ): string {
    if (activeId === null) {
      return profiles.length > 0 ? '请先选择一份配置以查看当前节点' : '尚未导入配置，暂无当前节点';
    }
    if (selectCount > 0) return '';
    if (proxyCount === 0 && groupCount === 0) {
      return isShareLinkSubscription(content)
        ? '当前配置中的分享链接无法解析：仅支持 vless / vmess / trojan / ss，请检查链接格式或协议。'
        : '当前配置未解析出代理节点或策略组，请检查订阅内容是否为 Clash YAML。';
    }
    return '当前配置没有可手动选择的 select 策略组（type: select）。';
  }

  private resetDataViews(): void {
    this.delayOutcomes = {};
    this.connectionRecords = [];
    this.connectionsLoaded = false;
    this.connectionsError = '';
  }

  private setRefreshError(profileId: string, message: string): void {
    const next: Record<string, string> = {};
    for (const key of Object.keys(this.refreshErrors)) next[key] = this.refreshErrors[key];
    next[profileId] = message;
    this.refreshErrors = next;
  }

  private clearRefreshError(profileId: string): void {
    const next: Record<string, string> = {};
    for (const key of Object.keys(this.refreshErrors)) {
      if (key !== profileId) next[key] = this.refreshErrors[key];
    }
    this.refreshErrors = next;
  }

  activeNodeGroup(): SelectionGroup | null {
    for (const group of this.nodeGroups) {
      if (group.name === this.activeGroup) return group;
    }
    return null;
  }

  activeOptions(): SelectionOption[] {
    const group = this.activeNodeGroup();
    return group === null ? [] : group.options.slice();
  }

  setActiveGroup(groupName: string): void {
    for (const group of this.nodeGroups) {
      if (group.name === groupName) {
        this.activeGroup = groupName;
        this.notify();
        return;
      }
    }
  }

  controlsBusy(): boolean {
    return (
      this.switching ||
      this.vpn.phase === 'preparing' ||
      this.vpn.phase === 'stopping'
    );
  }

  private currentMode(): ClashMode {
    return this.mode;
  }

  private modeLabel(mode: string): string {
    if (mode === 'global') return '全局';
    if (mode === 'direct') return '直连';
    return '规则';
  }

  async toggleVpn(): Promise<void> {
    this.setMessage('');
    this.notify();
    try {
      if (this.vpn.phase === 'connected') {
        await vpnController().disconnect();
      } else {
        await vpnController().connect();
      }
    } catch (error) {
      this.setMessage(describeError(error), true);
      this.notify();
    }
  }

  async testNodeDelays(): Promise<void> {
    if (this.testingDelays) return;
    const group = this.activeNodeGroup();
    if (group === null) return;
    const names: string[] = [];
    for (const option of group.options) {
      if (option.testable) names.push(option.name);
    }
    if (names.length === 0) {
      this.setMessage('当前策略组没有可测速节点', true);
      this.notify();
      return;
    }
    this.setMessage('');
    this.testingDelays = true;
    this.notify();
    try {
      const results = await vpnController().testNodeDelays(names);
      const next: Record<string, DelayOutcome> = {};
      for (const key of Object.keys(this.delayOutcomes)) next[key] = this.delayOutcomes[key];
      let success = 0;
      let timeout = 0;
      let failed = 0;
      for (const name of names) {
        const outcome = results[name];
        if (outcome === undefined) {
          next[name] = { state: 'failed', delayMs: 0, message: '未返回测速结果' };
          failed += 1;
          continue;
        }
        next[name] = outcome;
        if (outcome.state === 'success') success += 1;
        else if (outcome.state === 'timeout') timeout += 1;
        else failed += 1;
      }
      this.delayOutcomes = next;
      this.setMessage(`测速完成：成功 ${success} · 超时 ${timeout} · 失败 ${failed}`);
    } catch (error) {
      const reason = describeError(error);
      const next: Record<string, DelayOutcome> = {};
      for (const key of Object.keys(this.delayOutcomes)) next[key] = this.delayOutcomes[key];
      for (const name of names) {
        next[name] = { state: 'failed', delayMs: 0, message: reason };
      }
      this.delayOutcomes = next;
      this.setMessage(`测速失败：${reason}`, true);
    } finally {
      this.testingDelays = false;
      this.notify();
    }
  }

  async changeMode(mode: ClashMode): Promise<void> {
    if (this.switching) return;
    const previous = this.currentMode();
    if (mode === previous) return;
    this.setMessage('');
    this.switching = true;
    this.switchState = 'switching';
    this.switchText = `切换中：连接方式 ${this.modeLabel(mode)}`;
    this.notify();
    let persisted = false;
    try {
      await profileService().setActiveMode(mode);
      persisted = true;
      await this.reload();
      if (this.vpn.phase === 'connected') {
        await vpnController().reconnectAndWait();
        this.switchState = 'success';
        this.switchText = `已生效：连接方式 ${this.modeLabel(mode)}`;
      } else {
        this.switchState = 'success';
        this.switchText = `已生效：连接方式 ${this.modeLabel(mode)}（连接时下发）`;
      }
    } catch (error) {
      if (persisted && previous !== mode) {
        try {
          await profileService().setActiveMode(previous);
          await this.reload();
        } catch (rollbackError) {
          // 回滚失败时保留当前持久化值
        }
      }
      this.switchState = 'failed';
      this.switchText = `失败：${describeError(error)}`;
    } finally {
      this.switching = false;
      this.notify();
    }
  }

  async chooseNode(groupName: string, optionName: string): Promise<void> {
    if (this.switching) return;
    let previousSelected = '';
    for (const group of this.nodeGroups) {
      if (group.name === groupName) previousSelected = group.selected;
    }
    if (previousSelected === optionName) {
      this.switchState = 'success';
      this.switchText = `已生效：当前节点 ${optionName}`;
      this.notify();
      return;
    }
    this.setMessage('');
    this.switching = true;
    this.switchState = 'switching';
    this.switchText = `切换中：节点 ${optionName}`;
    this.notify();
    let persisted = false;
    try {
      await profileService().selectNode(groupName, optionName);
      persisted = true;
      await this.reload();
      if (this.vpn.phase === 'connected') {
        await vpnController().reconnectAndWait();
        this.switchState = 'success';
        this.switchText = `已生效：节点 ${optionName}`;
      } else {
        this.switchState = 'success';
        this.switchText = `已生效：节点 ${optionName}（连接时下发）`;
      }
    } catch (error) {
      if (persisted && previousSelected.length > 0) {
        try {
          await profileService().selectNode(groupName, previousSelected);
          await this.reload();
        } catch (rollbackError) {
          // 回滚失败时保留当前持久化值
        }
      }
      this.switchState = 'failed';
      this.switchText = `失败：${describeError(error)}`;
    } finally {
      this.switching = false;
      this.notify();
    }
  }

  async refreshProfile(profileId: string): Promise<void> {
    if (this.refreshingId.length > 0) return;
    this.setMessage('');
    this.refreshingId = profileId;
    this.clearRefreshError(profileId);
    this.notify();
    try {
      await profileService().refresh(profileId);
      this.resetDataViews();
      await this.reload();
      const suffix = this.vpn.phase === 'connected' ? '（已连接，重新连接后生效）' : '';
      this.setMessage(`已刷新订阅${suffix}`);
    } catch (error) {
      const reason = describeError(error);
      this.setRefreshError(profileId, reason);
      this.setMessage(`刷新失败：${reason}`, true);
    } finally {
      this.refreshingId = '';
      this.notify();
    }
  }

  async selectProfile(profileId: string): Promise<void> {
    if (this.switching) return;
    this.setMessage('');
    try {
      await profileService().select(profileId);
      this.resetDataViews();
      await this.reload();
    } catch (error) {
      this.setMessage(describeError(error), true);
      this.notify();
    }
  }

  async removeProfile(profileId: string): Promise<void> {
    if (this.switching) return;
    this.setMessage('');
    try {
      await profileService().remove(profileId);
      this.clearRefreshError(profileId);
      this.resetDataViews();
      await this.reload();
    } catch (error) {
      this.setMessage(describeError(error), true);
      this.notify();
    }
  }

  async importText(name: string, content: string): Promise<boolean> {
    this.setMessage('');
    try {
      await profileService().importText(name, 'manual', content);
      const warning = profileService().getLastImportWarning();
      this.setMessage(warning);
      this.resetDataViews();
      await this.reload();
      return true;
    } catch (error) {
      this.setMessage(describeError(error), true);
      this.notify();
      return false;
    }
  }

  async importUrl(name: string, url: string): Promise<boolean> {
    this.setMessage('');
    try {
      await profileService().importUrl(name, url);
      const warning = profileService().getLastImportWarning();
      this.setMessage(warning);
      this.resetDataViews();
      await this.reload();
      return true;
    } catch (error) {
      this.setMessage(describeError(error), true);
      this.notify();
      return false;
    }
  }

  private trafficQueryRange(): TrafficRange {
    const now = Date.now();
    if (this.trafficRange === 'all') return {};
    if (this.trafficRange === 'today') {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      return { fromMs: start.getTime(), toMs: now };
    }
    if (this.trafficRange === '30d') {
      return { fromMs: now - 30 * 24 * 60 * 60 * 1000, toMs: now };
    }
    return { fromMs: now - 7 * 24 * 60 * 60 * 1000, toMs: now };
  }

  async setTrafficRange(range: TrafficRangeKey): Promise<void> {
    if (this.trafficRange === range) return;
    this.trafficRange = range;
    this.notify();
    await this.refreshTraffic();
  }

  async refreshTraffic(): Promise<void> {
    if (this.loadingTraffic) return;
    this.loadingTraffic = true;
    this.trafficError = '';
    this.notify();
    try {
      const snapshot = await trafficService().snapshot(this.trafficQueryRange());
      this.trafficSnapshot = snapshot;
      this.trafficLoaded = true;
    } catch (error) {
      this.trafficError = describeError(error);
    } finally {
      this.loadingTraffic = false;
      this.notify();
    }
  }

  /** 连接页数据源：账本历史 + 已连接时内核游标采集的最新记录（按会话+连接去重）。 */
  async refreshConnections(): Promise<void> {
    if (this.loadingConnections) return;
    this.loadingConnections = true;
    this.connectionsError = '';
    this.notify();
    try {
      const merged: Record<string, TrafficConnectionRecord> = {};
      const keys: string[] = [];
      let persistedError = '';
      let liveError = '';
      try {
        const persisted = await trafficService().listConnections(200);
        for (const record of persisted) {
          const key = `${record.sessionId}\u0000${record.connectionId}`;
          if (merged[key] === undefined) keys.push(key);
          merged[key] = record;
        }
      } catch (error) {
        persistedError = describeError(error);
      }
      if (this.vpn.phase === 'connected') {
        try {
          const raw = await vpnController().getConnections();
          const snapshot = parseTrafficCollection(raw);
          for (const record of snapshot.records) {
            const key = `${record.sessionId}\u0000${record.connectionId}`;
            if (merged[key] === undefined) keys.push(key);
            merged[key] = record;
          }
          this.mergeKernelLogs(snapshot.sessionId, snapshot.logs);
        } catch (error) {
          liveError = describeError(error);
        }
      }
      const records: TrafficConnectionRecord[] = [];
      for (const key of keys) {
        const record = merged[key];
        if (record !== undefined) records.push(record);
      }
      records.sort((a: TrafficConnectionRecord, b: TrafficConnectionRecord) => {
        if (a.closed !== b.closed) return a.closed ? 1 : -1;
        return b.cursor - a.cursor;
      });
      this.connectionRecords = records;
      this.connectionsLoaded = true;
      if (records.length === 0 && persistedError.length > 0) {
        this.connectionsError = persistedError;
      } else if (liveError.length > 0) {
        this.connectionsError = liveError;
      }
    } catch (error) {
      this.connectionsError = describeError(error);
    } finally {
      this.loadingConnections = false;
      this.notify();
    }
  }

  private mergeKernelLogs(sessionId: string, entries: readonly KernelLogEntry[]): void {
    if (sessionId !== this.logSessionId) {
      this.kernelLogs = [];
      this.logSessionId = sessionId;
    }
    if (entries.length === 0) return;
    const seen: Record<string, boolean> = {};
    const merged: KernelLogEntry[] = [];
    for (const entry of this.kernelLogs) {
      const key = String(entry.seq);
      if (seen[key] === true) continue;
      seen[key] = true;
      merged.push(entry);
    }
    for (const entry of entries) {
      const key = String(entry.seq);
      if (seen[key] === true) continue;
      seen[key] = true;
      merged.push(entry);
    }
    merged.sort((a: KernelLogEntry, b: KernelLogEntry) => a.seq - b.seq);
    this.kernelLogs = merged.slice(-200);
  }

  private notify(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}

let singleton: AppStore | null = null;

export function appStore(): AppStore {
  if (singleton === null) singleton = new AppStore();
  return singleton;
}
