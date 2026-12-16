import { common, wantAgent, Want } from '@kit.AbilityKit';
import { BusinessError, commonEventManager } from '@kit.BasicServicesKit';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { vpnExtension } from '@kit.NetworkKit';
import {
  applyVpnEvent,
  INITIAL_VPN_STATE,
  isShareLinkSubscription,
  parseClashConfig,
  globalModeIssue,
  type VpnPhase,
  type VpnState,
} from '@hmclash/clash-core';
import {
  DEFAULT_DELAY_TEST_TIMEOUT_MS,
  computeTrafficRates,
  describeError,
  logInfo,
  logWarn,
  parseDelayResults,
  VPN_CONNECTIONS_REQUEST_EVENT,
  VPN_CONNECTIONS_RESULT_EVENT,
  VPN_DELAY_REQUEST_EVENT,
  VPN_DELAY_RESULT_EVENT,
  VPN_GROUPS_REQUEST_EVENT,
  VPN_GROUPS_RESULT_EVENT,
  VPN_SESSION_PARAM,
  VPN_STATUS_EVENT,
  VPN_TRAFFIC_EVENT,
  type DelayOutcome,
  type TrafficSample,
} from '@hmclash/shared';
import { profileService } from './profile-service';

export interface VpnSnapshot {
  readonly phase: VpnPhase;
  readonly lastError: string | null;
  readonly elapsedMs: number;
  readonly rxBytes: number;
  readonly txBytes: number;
  readonly rxBytesPerSecond: number;
  readonly txBytesPerSecond: number;
}

type VpnListener = (snapshot: VpnSnapshot) => void;

interface PendingDelay {
  readonly ticket: string;
  readonly names: string[];
  readonly resolve: (results: Record<string, DelayOutcome>) => void;
  readonly reject: (error: Error) => void;
  readonly timer: number;
}

interface PendingText {
  readonly ticket: string;
  readonly resolve: (results: string) => void;
  readonly reject: (error: Error) => void;
  readonly timer: number;
}

/** 平台层注入的离线测速实现（VPN 未连接时由 UI 进程直接探测）。 */
export type DelayProbeHandler = (
  config: string,
  names: string[],
  timeoutMs: number,
) => Promise<Record<string, DelayOutcome>>;

let delayProbeHandler: DelayProbeHandler | null = null;

export function configureDelayProbe(handler: DelayProbeHandler): void {
  delayProbeHandler = handler;
}

const VPN_ABILITY = 'HmVpnExtAbility';
const CONNECT_TIMEOUT_MS = 30000;

/** VPN 连接控制：只负责发起点/停与状态同步，不实现隧道协议。 */
export class VpnController {
  private readonly context: common.UIAbilityContext;
  private state: VpnState = INITIAL_VPN_STATE;
  private listeners: VpnListener[] = [];
  private eventRegistered = false;
  private subscriber: commonEventManager.CommonEventSubscriber | null = null;
  private observer: vpnExtension.VpnObserver | null = null;
  private connectTimer = -1;
  private rxBytes = 0;
  private txBytes = 0;
  private rxBytesPerSecond = 0;
  private txBytesPerSecond = 0;
  private lastTrafficSample: TrafficSample | null = null;
  private pendingDelay: PendingDelay | null = null;
  private pendingConnections: PendingText | null = null;
  private pendingGroups: PendingText | null = null;
  private backgroundRunning = false;
  private connectSession = '';

  constructor(context: common.UIAbilityContext) {
    this.context = context;
    this.registerExtensionEvents();
    this.registerAuthorizationObserver();
    this.registerBackgroundTaskEvents();
  }

  subscribe(listener: VpnListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
    listener(this.snapshot());
  }

  unsubscribe(listener: VpnListener): void {
    this.listeners = this.listeners.filter((item) => item !== listener);
  }

  snapshot(): VpnSnapshot {
    const started = this.state.startedAt ?? 0;
    const connected = this.state.phase === 'connected';
    return {
      phase: this.state.phase,
      lastError: this.state.lastError,
      elapsedMs: started === 0 ? 0 : Math.max(0, Date.now() - started),
      rxBytes: this.rxBytes,
      txBytes: this.txBytes,
      rxBytesPerSecond: connected ? this.rxBytesPerSecond : 0,
      txBytesPerSecond: connected ? this.txBytesPerSecond : 0,
    };
  }

  /** 并发测试指定节点延迟；已连接时走 :vpn 内核，未连接时走 UI 进程离线探测。 */
  async testNodeDelays(
    names: string[],
    timeoutMs: number = DEFAULT_DELAY_TEST_TIMEOUT_MS,
  ): Promise<Record<string, DelayOutcome>> {
    if (names.length === 0) throw new Error('当前策略组没有可测速节点');
    if (this.state.phase === 'preparing' || this.state.phase === 'stopping') {
      throw new Error('VPN 状态切换中，请稍候再测速');
    }
    if (this.state.phase !== 'connected') {
      if (delayProbeHandler === null) throw new Error('测速组件尚未初始化');
      const config = await profileService().activeContent();
      if (config.length === 0) throw new Error('没有已激活的配置，请先导入并选择配置');
      return delayProbeHandler(config, names, timeoutMs);
    }
    if (this.pendingDelay !== null) throw new Error('已有测速任务进行中，请稍候');
    const ticket = `${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
    const batches = Math.ceil(names.length / 16);
    const waitMs = timeoutMs * batches + 10000;
    const targetNames = names.slice();
    return new Promise<Record<string, DelayOutcome>>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingDelay === null || this.pendingDelay.ticket !== ticket) return;
        this.pendingDelay = null;
        reject(new Error('测速超时'));
      }, waitMs);
      this.pendingDelay = {
        ticket: ticket,
        names: targetNames,
        resolve: resolve,
        reject: reject,
        timer: timer,
      };
      const options: commonEventManager.CommonEventPublishData = {
        bundleName: this.context.applicationInfo.name,
        parameters: {
          ticket: ticket,
          names: JSON.stringify(names),
          timeoutMs: timeoutMs,
        },
      };
      commonEventManager.publish(
        VPN_DELAY_REQUEST_EVENT,
        options,
        (error: BusinessError) => {
          if (!error) return;
          if (this.pendingDelay === null || this.pendingDelay.ticket !== ticket) return;
          clearTimeout(this.pendingDelay.timer);
          const pending = this.pendingDelay;
          this.pendingDelay = null;
          pending.reject(new Error(`发送测速请求失败：${error.message ?? 'unknown'}`));
        }
      );
    });
  }

  /** 读取当前 VPN 进程内核记录的真实连接与规则命中（JSON 文本）。 */
  getConnections(): Promise<string> {
    if (this.state.phase !== 'connected') {
      return Promise.reject(new Error('请先连接 VPN 后查看连接记录'));
    }
    if (this.pendingConnections !== null) {
      return Promise.reject(new Error('已有连接记录查询进行中'));
    }
    const ticket = `${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingConnections === null || this.pendingConnections.ticket !== ticket) return;
        this.pendingConnections = null;
        reject(new Error('读取连接记录超时'));
      }, 10000);
      this.pendingConnections = { ticket: ticket, resolve: resolve, reject: reject, timer: timer };
      const options: commonEventManager.CommonEventPublishData = {
        bundleName: this.context.applicationInfo.name,
        parameters: { ticket: ticket },
      };
      commonEventManager.publish(
        VPN_CONNECTIONS_REQUEST_EVENT,
        options,
        (error: BusinessError) => {
          if (!error) return;
          if (this.pendingConnections === null || this.pendingConnections.ticket !== ticket) return;
          clearTimeout(this.pendingConnections.timer);
          const pending = this.pendingConnections;
          this.pendingConnections = null;
          pending.reject(new Error(`发送连接记录请求失败：${error.message ?? 'unknown'}`));
        }
      );
    });
  }

  /** 读取运行中内核的策略组快照（JSON 文本，只读观察）。 */
  getGroups(): Promise<string> {
    if (this.state.phase !== 'connected') {
      return Promise.reject(new Error('请先连接 VPN 后查看策略组运行状态'));
    }
    if (this.pendingGroups !== null) {
      return Promise.reject(new Error('已有策略组状态查询进行中'));
    }
    const ticket = `${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingGroups === null || this.pendingGroups.ticket !== ticket) return;
        this.pendingGroups = null;
        reject(new Error('读取策略组状态超时'));
      }, 10000);
      this.pendingGroups = { ticket: ticket, resolve: resolve, reject: reject, timer: timer };
      const options: commonEventManager.CommonEventPublishData = {
        bundleName: this.context.applicationInfo.name,
        parameters: { ticket: ticket },
      };
      commonEventManager.publish(
        VPN_GROUPS_REQUEST_EVENT,
        options,
        (error: BusinessError) => {
          if (!error) return;
          if (this.pendingGroups === null || this.pendingGroups.ticket !== ticket) return;
          clearTimeout(this.pendingGroups.timer);
          const pending = this.pendingGroups;
          this.pendingGroups = null;
          pending.reject(new Error(`发送策略组请求失败：${error.message ?? 'unknown'}`));
        }
      );
    });
  }

  /** 发起连接并等待扩展确认（connected 或 failed）后再返回。 */
  async connectUntilSettled(timeoutMs: number = CONNECT_TIMEOUT_MS + 5000): Promise<void> {
    await this.connect();
    await this.waitUntilSettled(timeoutMs);
  }

  /** 已连接时先断开再重连，并等待扩展确认生效或失败。 */
  async reconnectAndWait(timeoutMs: number = CONNECT_TIMEOUT_MS + 5000): Promise<void> {
    if (this.currentPhase() === 'connected') {
      await this.disconnect();
      if (this.currentPhase() === 'failed') {
        throw new Error(this.currentLastError() ?? '断开连接失败');
      }
    }
    await this.connectUntilSettled(timeoutMs);
  }

  private currentPhase(): VpnPhase {
    return this.state.phase;
  }

  private currentLastError(): string | null {
    return this.state.lastError;
  }

  private waitUntilSettled(timeoutMs: number): Promise<void> {
    if (this.state.phase === 'connected') return Promise.resolve();
    if (this.state.phase === 'failed') {
      return Promise.reject(new Error(this.state.lastError ?? '连接失败'));
    }
    return new Promise<void>((resolve, reject) => {
      let finished = false;
      let listener: VpnListener = (): void => {};
      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        this.unsubscribe(listener);
        reject(new Error('等待 VPN 扩展确认超时'));
      }, timeoutMs);
      listener = (snapshot: VpnSnapshot): void => {
        if (finished) return;
        if (snapshot.phase === 'connected') {
          finished = true;
          clearTimeout(timer);
          this.unsubscribe(listener);
          resolve();
        } else if (snapshot.phase === 'failed') {
          finished = true;
          clearTimeout(timer);
          this.unsubscribe(listener);
          reject(new Error(snapshot.lastError ?? '连接失败'));
        }
      };
      this.subscribe(listener);
    });
  }

  async connect(): Promise<void> {
    if (this.state.phase === 'preparing' || this.state.phase === 'connected') return;
    // 在进入 preparing 前就轮换会话，旧扩展迟到的终止事件会因会话不匹配被丢弃。
    this.connectSession = `${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
    this.setState(applyVpnEvent(this.state, { type: 'connect', at: Date.now() }));
    this.resetTraffic();
    let requested = false;
    try {
      const config = await profileService().activeContent();
      if (config.length === 0) throw new Error('没有已激活的配置，请先导入并选择配置');
      const parsed = parseClashConfig(config);
      if (parsed.proxies.length === 0 && parsed.proxyGroups.length === 0 && isShareLinkSubscription(config)) {
        throw new Error(
          '当前配置中的分享链接无法解析或包含暂不支持的协议（仅支持 vless / vmess / trojan / ss）'
        );
      }
      const mode = await profileService().activeMode();
      const selections = await profileService().activeSelections();
      const configObj = await profileService().activeConfig();
      const configIssue = await profileService().configIssue();
      if (configIssue.length > 0) throw new Error(configIssue);
      const issue = globalModeIssue(configObj, mode, selections);
      if (issue !== null) throw new Error(issue);
      this.startConnectTimer();
      requested = true;
      await vpnExtension.startVpnExtensionAbility(this.want(config, selections, mode, this.connectSession));
      logInfo('已请求启动 VPN Extension，等待隧道建立');
    } catch (error) {
      this.clearConnectTimer();
      this.fail(`启动 VPN 失败：${describeError(error)}`);
      if (requested) this.cleanupExtension();
    }
  }

  async disconnect(): Promise<void> {
    if (this.state.phase !== 'connected') return;
    this.connectSession = '';
    this.rejectPendingDelay('连接已断开');
    this.rejectPendingConnections('连接已断开');
    this.rejectPendingGroups('连接已断开');
    void this.stopBackgroundKeepAlive();
    this.clearConnectTimer();
    this.setState(applyVpnEvent(this.state, { type: 'disconnect' }));
    try {
      await vpnExtension.stopVpnExtensionAbility(this.want());
      this.resetTraffic();
      this.setState(applyVpnEvent(this.state, { type: 'disconnected' }));
    } catch (error) {
      this.fail(`停止 VPN 失败：${describeError(error)}`);
    }
  }

  private resetTraffic(): void {
    this.rxBytes = 0;
    this.txBytes = 0;
    this.rxBytesPerSecond = 0;
    this.txBytesPerSecond = 0;
    this.lastTrafficSample = null;
  }

  private want(
    config: string = '',
    selections: Record<string, string> = {},
    mode: string = '',
    session: string = '',
  ): Want {
    const want: Want = {
      bundleName: this.context.abilityInfo.bundleName,
      abilityName: VPN_ABILITY,
    };
    if (config.length > 0) {
      want.parameters = {
        'clashConfig': config,
        'clashSelections': JSON.stringify(selections),
        'clashMode': mode,
        'clashSession': session,
      };
    }
    return want;
  }

  /**
   * VpnExtensionAbility 运行在独立进程（`:vpn`），同进程的 emitter 收不到
   * 扩展发出的通知，必须使用跨进程的公共事件。
   */
  private registerExtensionEvents(): void {
    if (this.eventRegistered) return;
    this.eventRegistered = true;
    try {
      const bundleName = this.context.abilityInfo.bundleName;
      const subscriber = commonEventManager.createSubscriberSync({
        events: [
          VPN_STATUS_EVENT,
          VPN_TRAFFIC_EVENT,
          VPN_DELAY_RESULT_EVENT,
          VPN_CONNECTIONS_RESULT_EVENT,
          VPN_GROUPS_RESULT_EVENT,
        ],
        publisherBundleName: bundleName,
      });
      this.subscriber = subscriber;
      commonEventManager.subscribe(
        subscriber,
        (error: BusinessError, data: commonEventManager.CommonEventData) => {
          if (error) {
            logWarn(`接收 VPN 事件失败：${error.message ?? 'unknown'}`);
            return;
          }
          this.handleCommonEvent(data);
        }
      );
    } catch (error) {
      logWarn(`注册 VPN 事件监听失败：${describeError(error)}`);
    }
  }

  private async startBackgroundKeepAlive(): Promise<void> {
    if (this.backgroundRunning) return;
    try {
      const info: wantAgent.WantAgentInfo = {
        wants: [
          {
            bundleName: this.context.abilityInfo.bundleName,
            abilityName: this.context.abilityInfo.name,
          },
        ],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: 0,
        actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG],
      };
      const agent = await wantAgent.getWantAgent(info);
      await backgroundTaskManager.startBackgroundRunning(
        this.context,
        backgroundTaskManager.BackgroundMode.MULTI_DEVICE_CONNECTION,
        agent,
      );
      this.backgroundRunning = true;
      logInfo('后台保活已启动');
    } catch (error) {
      logWarn(`启动后台保活失败：${describeError(error)}`);
    }
  }

  private async stopBackgroundKeepAlive(): Promise<void> {
    if (!this.backgroundRunning) return;
    this.backgroundRunning = false;
    try {
      await backgroundTaskManager.stopBackgroundRunning(this.context);
      logInfo('后台保活已停止');
    } catch (error) {
      logWarn(`停止后台保活失败：${describeError(error)}`);
    }
  }

  private registerBackgroundTaskEvents(): void {
    try {
      backgroundTaskManager.on(
        'continuousTaskCancel',
        (info: backgroundTaskManager.ContinuousTaskCancelInfo) => {
          logWarn(`后台任务已被系统取消：${info.reason ?? 'unknown'}`);
          this.backgroundRunning = false;
          if (this.state.phase === 'connected') {
            this.fail('系统已回收后台保活任务，VPN 连接状态已失效，请重新连接');
            this.cleanupExtension();
          }
        }
      );
      backgroundTaskManager.on(
        'continuousTaskSuspend',
        (info: backgroundTaskManager.ContinuousTaskSuspendInfo) => {
          logWarn(`后台任务被挂起（${String(info.suspendReason)}）`);
        }
      );
    } catch (error) {
      logWarn(`注册后台任务事件失败：${describeError(error)}`);
    }
  }

  private registerAuthorizationObserver(): void {
    try {
      const observer = vpnExtension.createVpnObserver();
      observer.onAuthorizationResult((granted: boolean) => {
        if (!granted) {
          this.clearConnectTimer();
          this.fail('用户拒绝了 VPN 授权');
          this.cleanupExtension();
        }
      });
      this.observer = observer;
    } catch (error) {
      logWarn(`注册 VPN 授权监听失败：${describeError(error)}`);
    }
  }

  private handleCommonEvent(data: commonEventManager.CommonEventData): void {
    const parameters = data.parameters ?? {};
    if (data.event === VPN_STATUS_EVENT) {
      const session = String(parameters[VPN_SESSION_PARAM] ?? '');
      if (session.length > 0 && session !== this.connectSession) {
        logInfo(`忽略旧连接会话的 VPN 状态事件：${String(parameters['message'] ?? '')}`);
        return;
      }
      const established = parameters['established'] === true;
      this.clearConnectTimer();
      if (established) {
        this.setState(applyVpnEvent(this.state, { type: 'connected', at: Date.now() }));
        void this.startBackgroundKeepAlive();
        return;
      }
      const message = String(parameters['message'] ?? '隧道建立失败');
      if (this.state.phase !== 'connected' && this.state.phase !== 'preparing') {
        logWarn(`忽略非活动阶段的失败状态事件：${message}`);
        return;
      }
      if (parameters['terminated'] === true) {
        this.rejectPendingDelay(message);
        this.rejectPendingConnections(message);
        void this.stopBackgroundKeepAlive();
        this.resetTraffic();
        this.setState(applyVpnEvent(this.state, { type: 'channel_terminated', message: message }));
      } else {
        this.fail(message);
      }
      this.cleanupExtension();
      return;
    }
    if (data.event === VPN_TRAFFIC_EVENT) {
      const rx = Number(parameters['rxBytes'] ?? 0);
      const tx = Number(parameters['txBytes'] ?? 0);
      if (!Number.isFinite(rx) || !Number.isFinite(tx)) return;
      const sample: TrafficSample = {
        rxBytes: Math.max(0, Math.trunc(rx)),
        txBytes: Math.max(0, Math.trunc(tx)),
        at: Date.now(),
      };
      const rates = computeTrafficRates(this.lastTrafficSample, sample);
      this.lastTrafficSample = sample;
      this.rxBytes = sample.rxBytes;
      this.txBytes = sample.txBytes;
      this.rxBytesPerSecond = rates.rxBytesPerSecond;
      this.txBytesPerSecond = rates.txBytesPerSecond;
      this.setState(this.state);
    }
    if (data.event === VPN_DELAY_RESULT_EVENT) {
      const ticket = String(parameters['ticket'] ?? '');
      if (this.pendingDelay === null || this.pendingDelay.ticket !== ticket) return;
      clearTimeout(this.pendingDelay.timer);
      const pending = this.pendingDelay;
      this.pendingDelay = null;
      const results = String(parameters['results'] ?? '');
      const message = String(parameters['message'] ?? '');
      if (results.length === 0) {
        pending.reject(new Error(message.length > 0 ? message : '测速失败'));
        return;
      }
      try {
        pending.resolve(parseDelayResults(results, pending.names));
      } catch (error) {
        pending.reject(new Error(describeError(error)));
      }
    }
    if (data.event === VPN_CONNECTIONS_RESULT_EVENT) {
      const ticket = String(parameters['ticket'] ?? '');
      if (this.pendingConnections === null || this.pendingConnections.ticket !== ticket) return;
      clearTimeout(this.pendingConnections.timer);
      const pending = this.pendingConnections;
      this.pendingConnections = null;
      const results = String(parameters['results'] ?? '');
      const message = String(parameters['message'] ?? '');
      if (results.length === 0) {
        pending.reject(new Error(message.length > 0 ? message : '读取连接记录失败'));
        return;
      }
      pending.resolve(results);
    }
    if (data.event === VPN_GROUPS_RESULT_EVENT) {
      const ticket = String(parameters['ticket'] ?? '');
      if (this.pendingGroups === null || this.pendingGroups.ticket !== ticket) return;
      clearTimeout(this.pendingGroups.timer);
      const pending = this.pendingGroups;
      this.pendingGroups = null;
      const results = String(parameters['results'] ?? '');
      const message = String(parameters['message'] ?? '');
      if (results.length === 0) {
        pending.reject(new Error(message.length > 0 ? message : '读取策略组状态失败'));
        return;
      }
      pending.resolve(results);
    }
  }

  private startConnectTimer(): void {
    this.clearConnectTimer();
    this.connectTimer = setTimeout(() => {
      this.connectTimer = -1;
      this.fail('连接超时：VPN 内核未在 30 秒内响应');
      this.cleanupExtension();
    }, CONNECT_TIMEOUT_MS);
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== -1) {
      clearTimeout(this.connectTimer);
      this.connectTimer = -1;
    }
  }

  private cleanupExtension(): void {
    try {
      vpnExtension.stopVpnExtensionAbility(this.want()).catch((error: BusinessError) => {
        logWarn(`清理 VPN Extension 失败：${describeError(error)}`);
      });
    } catch (error) {
      logWarn(`清理 VPN Extension 失败：${describeError(error)}`);
    }
  }

  private fail(message: string): void {
    this.rejectPendingDelay(message);
    this.rejectPendingConnections(message);
    this.rejectPendingGroups(message);
    void this.stopBackgroundKeepAlive();
    this.resetTraffic();
    this.setState(applyVpnEvent(this.state, { type: 'failed', message }));
  }

  private rejectPendingDelay(message: string): void {
    if (this.pendingDelay === null) return;
    clearTimeout(this.pendingDelay.timer);
    const pending = this.pendingDelay;
    this.pendingDelay = null;
    pending.reject(new Error(message));
  }

  private rejectPendingConnections(message: string): void {
    if (this.pendingConnections === null) return;
    clearTimeout(this.pendingConnections.timer);
    const pending = this.pendingConnections;
    this.pendingConnections = null;
    pending.reject(new Error(message));
  }

  private rejectPendingGroups(message: string): void {
    if (this.pendingGroups === null) return;
    clearTimeout(this.pendingGroups.timer);
    const pending = this.pendingGroups;
    this.pendingGroups = null;
    pending.reject(new Error(message));
  }

  private setState(next: VpnState): void {
    this.state = next;
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}

let singleton: VpnController | null = null;

export function configureVpn(context: common.UIAbilityContext): VpnController {
  singleton = new VpnController(context);
  return singleton;
}

export function vpnController(): VpnController {
  if (singleton === null) throw new Error('VpnController 尚未初始化');
  return singleton;
}
