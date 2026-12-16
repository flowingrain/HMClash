/** Clash(Mihomo) 配置的最小领域模型。保持纯 TS，不依赖任何平台 API。 */

export type ClashMode = 'rule' | 'global' | 'direct';

export interface ProxyNode {
  readonly name: string;
  readonly type: string;
  readonly server: string;
  readonly port: number;
  readonly raw: Readonly<Record<string, unknown>>;
}

export interface ProxyProviderDefinition {
  readonly name: string;
  readonly type: string;
  readonly url?: string;
  readonly path?: string;
  readonly interval?: number;
  readonly proxy?: string;
  readonly filter?: string;
  readonly excludeFilter?: string;
  readonly raw: Readonly<Record<string, unknown>>;
}

export interface ProxyGroup {
  readonly name: string;
  readonly type: string;
  readonly proxies: readonly string[];
  /** 引用 `proxy-providers` 名称的成员集合。 */
  readonly use?: readonly string[];
  /** 是否纳入全部内联节点与 provider 成员。 */
  readonly includeAll?: boolean;
  readonly url?: string;
  readonly interval?: number;
  readonly raw: Readonly<Record<string, unknown>>;
}

export interface ClashRule {
  readonly type: string;
  readonly value: string;
  readonly policy: string;
  readonly noResolve: boolean;
  readonly raw: string;
}

export interface ClashConfig {
  readonly mode: ClashMode;
  readonly proxies: readonly ProxyNode[];
  readonly proxyGroups: readonly ProxyGroup[];
  readonly proxyProviders?: readonly ProxyProviderDefinition[];
  readonly rules: readonly ClashRule[];
  readonly raw: Readonly<Record<string, unknown>>;
}

export interface ClashProfile {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly content: string;
  readonly createdAt: number;
  /** 订阅链接导入时保留 URL，用于手动/定时刷新。 */
  readonly url?: string;
  /** 最近一次成功导入或刷新的时间。 */
  readonly updatedAt?: number;
  /** 用户覆盖的连接方式；未设置时使用配置内容中的 mode。 */
  readonly mode?: ClashMode;
  /** 最近一次成功获取的 provider 内容快照（按 provider 名），用于展开与失败回退。 */
  readonly providerCache?: Record<string, string>;
}

export const DEFAULT_MODE: ClashMode = 'rule';

export const EMPTY_CONFIG: ClashConfig = {
  mode: DEFAULT_MODE,
  proxies: [],
  proxyGroups: [],
  proxyProviders: [],
  rules: [],
  raw: {},
};
