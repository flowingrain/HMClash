import { Want } from '@kit.AbilityKit';
import { BusinessError, commonEventManager } from '@kit.BasicServicesKit';
import { connection, vpnExtension, VpnExtensionAbility } from '@kit.NetworkKit';
import {
  DEFAULT_DELAY_TEST_TIMEOUT_MS,
  DEFAULT_DELAY_TEST_URL,
  describeError,
  logInfo,
  logWarn,
  VPN_CONNECTIONS_REQUEST_EVENT,
  VPN_CONNECTIONS_RESULT_EVENT,
  VPN_DELAY_REQUEST_EVENT,
  VPN_DELAY_RESULT_EVENT,
  VPN_GROUPS_REQUEST_EVENT,
  VPN_GROUPS_RESULT_EVENT,
  VPN_SESSION_PARAM,
  VPN_STATUS_EVENT,
  VPN_TRAFFIC_EVENT,
} from '@hmclash/shared';
import { kernelBridge } from '../native/kernel-bridge';
import { installGeodata } from '../storage/geodata-install';
import { TrafficRuntime } from './traffic-runtime';

const CONFIG_PARAM = 'clashConfig';
const SELECTIONS_PARAM = 'clashSelections';
const MODE_PARAM = 'clashMode';
const TUN_ADDRESS = '10.23.0.2';
const TUN_GATEWAY = '10.23.0.1';
const TUN_PREFIX = 24;
const MTU = 1400;
const DNS_SERVERS: string[] = ['223.5.5.5', '119.29.29.29'];

/**
 * VPN Extension：建立虚拟网卡后启动 native 内核桥接。
 * v0.2.4：TUN fd 交给 native 层的 meow-rs 内核读写，出站 socket 通过
 * `VpnConnection.protect` 绕开 VPN，引导 DNS 通过 `getAddressesByName` 解析。
 * 本 Ability 运行在独立 `:vpn` 进程，状态与流量经公共事件回传 UI 进程。
 */
export default class HmVpnExtAbility extends VpnExtensionAbility {
  private connection: vpnExtension.VpnConnection | null = null;
  private vpnId: string = '';
  private bridgeStarted = false;
  private delaySubscriber: commonEventManager.CommonEventSubscriber | null = null;
  private trafficRuntime: TrafficRuntime | null = null;
  private session: string = '';

  onCreate(want: Want): void {
    logInfo('VPN Extension 启动');
    installGeodata(this.context);
    const rawSession = want.parameters?.[VPN_SESSION_PARAM];
    this.session = typeof rawSession === 'string' ? rawSession : '';
    const config = want.parameters?.[CONFIG_PARAM];
    if (typeof config !== 'string' || config.length === 0) {
      this.notify(false, '未收到 Clash 配置');
      return;
    }
    let selections: Record<string, string> = {};
    const rawSelections = want.parameters?.[SELECTIONS_PARAM];
    if (typeof rawSelections === 'string' && rawSelections.length > 0) {
      try {
        const parsed = JSON.parse(rawSelections) as Record<string, string>;
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          selections = parsed;
        }
      } catch (error) {
        logWarn(`解析节点选择参数失败：${describeError(error)}`);
      }
    }
    const rawMode = want.parameters?.[MODE_PARAM];
    const mode = typeof rawMode === 'string' ? rawMode : '';
    try {
      this.connection = vpnExtension.createVpnConnection(this.context);
      this.registerDelayRequests();
      void this.start(config, selections, mode);
    } catch (error) {
      this.notify(false, describeError(error));
    }
  }

  onDestroy(): void {
    logInfo('VPN Extension 销毁');
    const wasActive = this.bridgeStarted || this.vpnId.length > 0;
    // 主动断开时 UI 已进入 stopping，会忽略该事件；连接中系统销毁则转为失败态。
    if (wasActive) this.notify(false, 'VPN 通道已被系统终止', true);
    if (this.trafficRuntime !== null) {
      this.trafficRuntime.stop();
      this.trafficRuntime = null;
    }
    this.unregisterDelayRequests();
    this.stopBridge();
    if (this.connection !== null && this.vpnId.length > 0) {
      this.connection.destroy(this.vpnId).catch((error: BusinessError) => {
        logWarn(`销毁 VPN 连接失败：${error.message}`);
      });
    }
    this.connection = null;
    this.vpnId = '';
  }

  private stopBridge(): void {
    if (!this.bridgeStarted) return;
    try {
      kernelBridge().stop();
    } catch (error) {
      logWarn(`停止 native 桥接失败：${describeError(error)}`);
    }
    this.bridgeStarted = false;
  }

  private async start(
    config: string,
    selections: Record<string, string>,
    mode: string,
  ): Promise<void> {
    if (this.connection === null) return;
    try {
      this.vpnId = await this.connection.generateVpnId();
      const configVpn: vpnExtension.VpnConfig = {
        vpnId: this.vpnId,
        addresses: [
          {
            address: { address: TUN_ADDRESS, family: 1 },
            prefixLength: TUN_PREFIX,
          },
        ],
        routes: [
          {
            interface: 'vpn-tun',
            destination: {
              address: { address: '0.0.0.0', family: 1 },
              prefixLength: 0,
            },
            gateway: { address: TUN_GATEWAY, family: 1 },
            hasGateway: true,
            isDefaultRoute: true,
          },
        ],
        mtu: MTU,
        dnsAddresses: DNS_SERVERS,
      };
      const tunFd: number = await this.connection.create(configVpn);
      logInfo(`VPN 虚拟网卡已创建，fd=${tunFd}`);
      this.bridgeStarted = true;
      await this.startBridge(config, tunFd, selections, mode);
      this.notify(true);
    } catch (error) {
      this.stopBridge();
      // 内核启动失败时必须销毁已创建的 VPN 连接，避免留下半连接的 TUN。
      if (this.connection !== null && this.vpnId.length > 0) {
        try {
          await this.connection.destroy(this.vpnId);
        } catch (destroyError) {
          logWarn(`销毁 VPN 连接失败：${describeError(destroyError)}`);
        }
        this.vpnId = '';
      }
      this.notify(false, describeError(error));
    }
  }

  private async startBridge(
    config: string,
    tunFd: number,
    selections: Record<string, string>,
    mode: string,
  ): Promise<void> {
    const bridge = kernelBridge();
    const conn = this.connection;
    if (conn === null) throw new Error('VPN 连接未初始化');
    bridge.onTraffic((rxBytes: number, txBytes: number): void => {
      this.publishTraffic(rxBytes, txBytes);
    });
    await bridge.start(config, tunFd, {
      protect: (fd: number, ticket: number): void => {
        conn.protect(fd).then(() => {
          bridge.protectDone(ticket, true, '');
        }, (error: BusinessError) => {
          bridge.protectDone(ticket, false, error.message ?? 'protect failed');
        });
      },
      resolve: (host: string, ticket: number): void => {
        connection.getAddressesByName(host).then((addresses: connection.NetAddress[]) => {
          const ips: string[] = [];
          for (const item of addresses) {
            if (typeof item.address === 'string' && item.address.length > 0) {
              ips.push(item.address);
            }
          }
          const ok = ips.length > 0;
          bridge.resolveDone(ticket, ok, ips.join(','), ok ? '' : 'no address');
        }, (error: BusinessError) => {
          bridge.resolveDone(ticket, false, '', error.message ?? 'resolve failed');
        });
      },
    });
    if (mode.length > 0) {
      if (mode !== 'rule' && mode !== 'global' && mode !== 'direct') {
        throw new Error(`非法的连接方式：${mode}`);
      }
      bridge.setMode(mode);
      logInfo(`已应用连接方式：${mode}`);
    }
    const groups = Object.keys(selections);
    for (const group of groups) {
      const node = selections[group];
      if (typeof node !== 'string' || node.length === 0) continue;
      bridge.select(group, node);
      logInfo(`已应用节点选择：${group} -> ${node}`);
    }
    logInfo('native 内核已启动');
    if (this.trafficRuntime === null) {
      this.trafficRuntime = new TrafficRuntime(this.context);
      this.trafficRuntime.start();
    }
  }

  private registerDelayRequests(): void {
    if (this.delaySubscriber !== null) return;
    try {
      const subscriber = commonEventManager.createSubscriberSync({
        events: [
          VPN_DELAY_REQUEST_EVENT,
          VPN_CONNECTIONS_REQUEST_EVENT,
          VPN_GROUPS_REQUEST_EVENT,
        ],
        publisherBundleName: this.context.applicationInfo.name,
      });
      this.delaySubscriber = subscriber;
      commonEventManager.subscribe(
        subscriber,
        (error: BusinessError, data: commonEventManager.CommonEventData) => {
          if (error) {
            logWarn(`接收诊断请求事件失败：${error.message ?? 'unknown'}`);
            return;
          }
          if (data.event === VPN_CONNECTIONS_REQUEST_EVENT) {
            this.handleConnectionsRequest(data);
            return;
          }
          if (data.event === VPN_GROUPS_REQUEST_EVENT) {
            this.handleGroupsRequest(data);
            return;
          }
          void this.handleDelayRequest(data);
        }
      );
    } catch (error) {
      logWarn(`注册测速请求监听失败：${describeError(error)}`);
    }
  }

  private unregisterDelayRequests(): void {
    const subscriber = this.delaySubscriber;
    if (subscriber === null) return;
    this.delaySubscriber = null;
    try {
      commonEventManager.unsubscribe(subscriber, (error: BusinessError) => {
        if (error) logWarn(`取消测速请求监听失败：${error.message ?? 'unknown'}`);
      });
    } catch (error) {
      logWarn(`取消测速请求监听失败：${describeError(error)}`);
    }
  }

  private async handleDelayRequest(data: commonEventManager.CommonEventData): Promise<void> {
    const parameters = data.parameters ?? {};
    const ticket = String(parameters['ticket'] ?? '');
    if (ticket.length === 0) return;
    const namesJson = String(parameters['names'] ?? '');
    if (namesJson.length === 0) {
      this.publishDelayResult(ticket, '', '测速请求缺少节点列表');
      return;
    }
    let url = DEFAULT_DELAY_TEST_URL;
    const candidateUrl = String(parameters['url'] ?? '');
    if (candidateUrl.length > 0) url = candidateUrl;
    let timeoutMs = DEFAULT_DELAY_TEST_TIMEOUT_MS;
    const candidateTimeout = Number(parameters['timeoutMs'] ?? DEFAULT_DELAY_TEST_TIMEOUT_MS);
    if (Number.isFinite(candidateTimeout) && candidateTimeout > 0) {
      timeoutMs = Math.min(15000, Math.trunc(candidateTimeout));
    }
    try {
      const results = await kernelBridge().testDelay(namesJson, url, timeoutMs);
      this.publishDelayResult(ticket, results, '');
    } catch (error) {
      this.publishDelayResult(ticket, '', describeError(error));
    }
  }

  private handleConnectionsRequest(data: commonEventManager.CommonEventData): void {
    const parameters = data.parameters ?? {};
    const ticket = String(parameters['ticket'] ?? '');
    if (ticket.length === 0) return;
    try {
      // 连接页与流量页共用内核游标采集数据源（含字节、出站分类与关闭最终值）。
      const results = kernelBridge().trafficCollect(0);
      this.publishConnectionsResult(ticket, results, '');
    } catch (error) {
      this.publishConnectionsResult(ticket, '', describeError(error));
    }
  }

  private handleGroupsRequest(data: commonEventManager.CommonEventData): void {
    const parameters = data.parameters ?? {};
    const ticket = String(parameters['ticket'] ?? '');
    if (ticket.length === 0) return;
    try {
      const results = kernelBridge().groups();
      this.publishGroupsResult(ticket, results, '');
    } catch (error) {
      this.publishGroupsResult(ticket, '', describeError(error));
    }
  }

  private publishGroupsResult(ticket: string, results: string, message: string): void {
    const options: commonEventManager.CommonEventPublishData = {
      bundleName: this.context.applicationInfo.name,
      parameters: { ticket: ticket, results: results, message: message },
    };
    commonEventManager.publish(VPN_GROUPS_RESULT_EVENT, options, (error: BusinessError) => {
      if (error) logWarn(`发送策略组快照事件失败：${error.message ?? 'unknown'}`);
    });
  }

  private publishConnectionsResult(ticket: string, results: string, message: string): void {
    const options: commonEventManager.CommonEventPublishData = {
      bundleName: this.context.applicationInfo.name,
      parameters: { ticket: ticket, results: results, message: message },
    };
    commonEventManager.publish(VPN_CONNECTIONS_RESULT_EVENT, options, (error: BusinessError) => {
      if (error) logWarn(`发送连接记录事件失败：${error.message ?? 'unknown'}`);
    });
  }

  private publishDelayResult(ticket: string, results: string, message: string): void {
    const options: commonEventManager.CommonEventPublishData = {
      bundleName: this.context.applicationInfo.name,
      parameters: { ticket: ticket, results: results, message: message },
    };
    commonEventManager.publish(VPN_DELAY_RESULT_EVENT, options, (error: BusinessError) => {
      if (error) logWarn(`发送测速结果事件失败：${error.message ?? 'unknown'}`);
    });
  }

  private publishStatus(
    established: boolean,
    message: string = '',
    terminated: boolean = false,
  ): void {
    const options: commonEventManager.CommonEventPublishData = {
      bundleName: this.context.applicationInfo.name,
      parameters: {
        established: established,
        message: message,
        terminated: terminated,
        'clashSession': this.session,
      },
    };
    commonEventManager.publish(VPN_STATUS_EVENT, options, (error: BusinessError) => {
      if (error) logWarn(`发送 VPN 状态事件失败：${error.message ?? 'unknown'}`);
    });
  }

  private publishTraffic(rxBytes: number, txBytes: number): void {
    const options: commonEventManager.CommonEventPublishData = {
      bundleName: this.context.applicationInfo.name,
      parameters: { rxBytes: rxBytes, txBytes: txBytes },
    };
    commonEventManager.publish(VPN_TRAFFIC_EVENT, options, (error: BusinessError) => {
      if (error) logWarn(`发送 VPN 流量事件失败：${error.message ?? 'unknown'}`);
    });
  }

  private notify(
    established: boolean,
    message: string = '',
    terminated: boolean = false,
  ): void {
    this.publishStatus(established, message, terminated);
  }
}
