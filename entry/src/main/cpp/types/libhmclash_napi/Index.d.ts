export interface BridgeResult {
  ok: boolean;
  code?: string;
  message?: string;
}

export interface DelayTestResult extends BridgeResult {
  /** JSON 对象字符串：`{ "节点名": { state, delayMs, message? } }`。 */
  results?: string;
}

export interface BridgeState {
  running: boolean;
}

export interface BridgeCallbacks {
  /** 保护出站 socket 的 fd 绕过 VPN：实现方需调用 native.protectDone(ticket, ...)。 */
  protect?: (fd: number, ticket: number) => void;
  /** 引导 DNS 解析：实现方需调用 native.resolveDone(ticket, ...)。 */
  resolve?: (host: string, ticket: number) => void;
}

export const start: (
  config: string,
  tunFd: number,
  callbacks?: BridgeCallbacks,
) => Promise<BridgeResult>;
export const stop: () => BridgeResult;
export const onTraffic: (callback: (rxBytes: number, txBytes: number) => void) => BridgeResult;
export const state: () => BridgeState;
export const select: (group: string, proxy: string) => BridgeResult;
export const testDelay: (
  namesJson: string,
  url: string,
  timeoutMs: number,
) => Promise<DelayTestResult>;

export interface ProbeCallbacks {
  /** 离线探测时的 bootstrap DNS 解析回调：实现方需调用 resolveDone(ticket, ...)。 */
  resolve?: (host: string, ticket: number) => void;
}

export const probeDelays: (
  config: string,
  namesJson: string,
  url: string,
  timeoutMs: number,
  callbacks?: ProbeCallbacks,
) => Promise<DelayTestResult>;

export interface QueryResult extends BridgeResult {
  /** 计算/探测结果文本（JSON 字符串）。 */
  results?: string;
}

export const connections: () => QueryResult;
/** 读取运行中策略组快照（只读观察）。 */
export const groups: () => QueryResult;
/** 增量采集连接流量：返回 cursor > afterCursor 的记录（JSON 字符串）。 */
export const trafficCollect: (afterCursor?: number) => QueryResult;
/** 设置 meow-rs 资源目录（GeoIP/GeoSite 等），须在加载配置前调用。 */
export const setHomeDir: (path: string) => BridgeResult;
export const setMode: (mode: string) => BridgeResult;
export const protectDone: (ticket: number, ok: boolean, message?: string) => void;
export const resolveDone: (
  ticket: number,
  ok: boolean,
  addresses: string,
  message?: string,
) => void;
