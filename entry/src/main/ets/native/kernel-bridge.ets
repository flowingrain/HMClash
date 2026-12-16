import {
  connections as nativeConnections,
  groups as nativeGroups,
  onTraffic as nativeOnTraffic,
  protectDone as nativeProtectDone,
  resolveDone as nativeResolveDone,
  select as nativeSelect,
  setHomeDir as nativeSetHomeDir,
  setMode as nativeSetMode,
  start as nativeStart,
  state as nativeState,
  stop as nativeStop,
  testDelay as nativeTestDelay,
  trafficCollect as nativeTrafficCollect,
  type BridgeResult,
  type DelayTestResult,
  type QueryResult,
} from 'libhmclash_napi.so';

/** native 桥接的状态快照。 */
export interface KernelBridgeSnapshot {
  running: boolean;
}

/** 出站 socket 保护回调：实现方拿到 ticket 后必须调用 protectDone。 */
export type ProtectHandler = (fd: number, ticket: number) => void;

/** 引导 DNS 解析回调：实现方拿到 ticket 后必须调用 resolveDone。 */
export type ResolveHandler = (host: string, ticket: number) => void;

export interface KernelBridgeCallbacks {
  protect: ProtectHandler;
  resolve: ResolveHandler;
}

/**
 * TS ↔ native 的最小桥接。
 *
 * v0.2.4：native 层链接 meow-rs 内核，接管 TUN fd 的读写并把连接的
 * 路由/出站代理交给内核；protect / resolve 回调把 OHOS 的
 * `VpnConnection.protect` 与 `connection.getAddressesByName` 提供给内核。
 */
export class KernelBridge {
  async start(config: string, tunFd: number, callbacks: KernelBridgeCallbacks): Promise<void> {
    const result: BridgeResult = await nativeStart(config, tunFd, callbacks);
    if (!result.ok) {
      throw new Error(`启动内核失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
    }
  }

  stop(): void {
    const result: BridgeResult = nativeStop();
    if (!result.ok) throw new Error(`停止桥接失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
  }

  onTraffic(callback: (rxBytes: number, txBytes: number) => void): void {
    const result: BridgeResult = nativeOnTraffic(callback);
    if (!result.ok) throw new Error(`注册流量回调失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
  }

  /** 设置 meow-rs 资源目录（GeoIP/GeoSite 等），须在加载配置前调用。 */
  setHomeDir(path: string): void {
    const result: BridgeResult = nativeSetHomeDir(path);
    if (!result.ok) {
      throw new Error(`设置内核资源目录失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
    }
  }

  /** 切换运行中内核的连接方式：rule / global / direct；失败时抛异常。 */
  setMode(mode: string): void {
    const result: BridgeResult = nativeSetMode(mode);
    if (!result.ok) {
      throw new Error(`切换连接方式失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
    }
  }

  /** 在运行中的内核里切换策略组的节点；失败时抛异常。 */
  select(group: string, proxy: string): void {
    const result: BridgeResult = nativeSelect(group, proxy);
    if (!result.ok) {
      throw new Error(`切换节点失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
    }
  }

  /** 对一组节点并发测延迟；返回 JSON 对象字符串（节点名 -> 毫秒，0 表示失败）。 */
  async testDelay(namesJson: string, url: string, timeoutMs: number): Promise<string> {
    const result: DelayTestResult = await nativeTestDelay(namesJson, url, timeoutMs);
    if (!result.ok || result.results === undefined) {
      throw new Error(`测速失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
    }
    return result.results;
  }

  /** 读取运行中内核的真实连接记录与规则命中摘要（JSON 字符串）。 */
  connections(): string {
    const result: QueryResult = nativeConnections();
    if (!result.ok || result.results === undefined) {
      throw new Error(`读取连接记录失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
    }
    return result.results;
  }

  /** 读取运行中内核的策略组快照（JSON 字符串，只读观察）。 */
  groups(): string {
    const result: QueryResult = nativeGroups();
    if (!result.ok || result.results === undefined) {
      throw new Error(`读取策略组快照失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
    }
    return result.results;
  }

  /** 增量采集连接流量记录：返回 cursor > afterCursor 的 JSON 快照字符串。 */
  trafficCollect(afterCursor: number): string {
    const result: QueryResult = nativeTrafficCollect(afterCursor);
    if (!result.ok || result.results === undefined) {
      throw new Error(`采集流量记录失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
    }
    return result.results;
  }

  protectDone(ticket: number, ok: boolean, message: string = ''): void {
    nativeProtectDone(ticket, ok, message);
  }

  resolveDone(ticket: number, ok: boolean, addresses: string, message: string = ''): void {
    nativeResolveDone(ticket, ok, addresses, message);
  }

  snapshot(): KernelBridgeSnapshot {
    return { running: nativeState().running };
  }
}

let singleton: KernelBridge | null = null;

export function kernelBridge(): KernelBridge {
  if (singleton === null) singleton = new KernelBridge();
  return singleton;
}
