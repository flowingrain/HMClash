# HMClash 架构

本文描述 HMClash 的组件职责、数据流与协作边界；版本演进与验收记录见 [VERSION-PLAN.md](./VERSION-PLAN.md) 与 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md)。

## 1. 总体结构

HarmonyOS 的 `VpnExtensionAbility` 只负责创建虚拟网卡 `vpn-tun` 与配置路由，隧道建立和代理协议必须由应用自行实现。HMClash 因此采用 **UI 进程 + `:vpn` 扩展进程 + native 内核** 的三段结构：

```text
UI 进程（EntryAbility / ArkUI）
  ├─ AppShell + 页面（Home / Proxy / Profiles / Connections / Traffic / Rules / Settings）
  ├─ AppStore（共享 UI 状态）
  ├─ ProfileService ── ProfileStorePort ── PreferencesProfileStore
  │                  └─ SubscriptionFetcher ── HttpSubscriptionFetcher
  ├─ TrafficService ── TrafficLedgerPort ── RdbTrafficStore
  ├─ VpnController ── vpnExtension.start/stopVpnExtensionAbility / 公共事件
  ├─ SubscriptionScheduler
  └─ delay-probe ── libhmclash_napi.so（离线节点测速）

              want.parameters（config / selections / mode）
              commonEventManager（状态 / 流量 / 测速 / 连接记录）
                            ⇅

:vpn 进程（HmVpnExtAbility）
  ├─ VpnConnection（TUN fd / protect / getAddressesByName）
  ├─ geodata-install → filesDir/meow/Country.mmdb / kernelBridge.setHomeDir
  ├─ TrafficRuntime → kernelBridge.trafficCollect / TrafficStatsEngine / RdbTrafficStore
  └─ kernelBridge ── libhmclash_napi.so ── Rust 内核（hmclash_kernel）
                                         ├─ meow-config / meow-tunnel
                                         ├─ meow-proxy / meow-dns / meow-listener
                                         └─ meow-lwip（TUN TCP/UDP 协议栈）
```

## 2. 分层与依赖

| 层 | 目录 | 职责 | 允许依赖 |
|---|---|---|---|
| core | `core/clash-core/` | YAML/配置模型、规则解析、分享链接转换、订阅 URL/端口、节点选择模型、连接状态机、GeoIP/DNS 兼容、流量统计引擎 | 仅自身 |
| shared | `shared/` | 格式化、错误文本、跨进程事件名、测速/流量工具、主题与导航 token | 仅自身 |
| storage | `storage/` | `ProfileStorePort`、`TrafficLedgerPort` 端口与内存实现 | core |
| features | `features/clash/` | 页面 UI、共享状态、档案服务、订阅调度、VPN 控制、流量服务与测速适配 | core、storage、shared + 平台 API |
| entry | `entry/` | HAP、EntryAbility、HmVpnExtAbility、Preferences/RDB 实现、native 桥接与 GeoIP 安装 | 全部 |

约束由 `scripts/check-layering.mjs` 检查：`core`、`shared` 不引用 `@ohos`/`@kit`；`storage` 只依赖 `core`；`features` 之间互不依赖；平台实现留在 `entry` 或 `features` 的平台适配文件中。`scripts/check-hap-skeleton.mjs` 检查 HAP 骨架、`ohos.permission.INTERNET` 与 `type: "vpn"` 扩展声明。

## 3. 配置与数据模型

### 3.1 导入与解析

- `core/clash-core/src/yaml.ts` 实现 YAML 子集：缩进映射、块状列表、行内 `{k: v}` / `[a, b]`、标量；不支持锚点、多文档、块标量。
- `config.ts` 处理 base64 订阅解码、Clash 配置解析，输出 `ClashConfig`（`mode` / `proxies` / `proxyGroups` / `rules` / `raw`）；`parseRule` 只解析规则文本供展示与统计，规则匹配只在 native 内核执行。
- `share-links.ts` 将 `vless://`、`vmess://`、`trojan://`、`ss://` 分享链接（单条、换行列表、base64 包装列表）转换为 Clash YAML；无法解析的条目显式报错或在部分有效时给出跳过提示。
- `geodata.ts` 与 `dns-compat.ts` 处理 GeoIP 规则降级、`geodata.mmdb-path` 注入以及 mihomo DNS 后缀（`#DIRECT` / `#RULES` / `#代理名`）到 meow-rs `?proxy=` / `dns.respect-rules` 的转换。
- 订阅链接导入由 `subscription.ts` 定义 `parseSubscriptionUrl` 与 `SubscriptionFetcher` 端口；平台实现 `features/clash/src/subscription-client.ets` 用 `@kit.NetworkKit http` 拉取并携带 Clash UA。`ProfileService.importUrl()` 复用统一内容规整逻辑后写入档案，并保留 `url`。

### 3.2 档案与持久化

```ts
interface ClashProfile {
  id: string;
  name: string;
  source: string;        // manual | url
  content: string;       // 规整后的 Clash YAML
  createdAt: number;
  url?: string;          // 订阅刷新地址
  updatedAt?: number;    // 最近成功导入/刷新时间
  mode?: 'rule' | 'global' | 'direct'; // 应用层模式覆盖
}
```

`ProfileStorePort` 提供档案增删查、激活项与策略组选择表（`getSelections` / `setSelection`）读写；`MemoryProfileStore` 用于纯 TS 测试，`PreferencesProfileStore` 通过 ArkData Preferences 持久化档案、激活项、选择表和连接模式。`ProfileService` 是配置域业务入口：导入、刷新、切换、连接模式读写、策略组选择持久化与当前生效配置解析；`activeContent()` 读取配置时按 `installGeodata` 返回的路径写入 `geodata.mmdb-path` 并执行 mihomo DNS 标签兼容转换，供 UI 离线测速与 `:vpn` 内核共用。`TrafficLedgerPort` 由 `entry` 的 `RdbTrafficStore` 实现，保存流量历史与连接明细。`subscription-scheduler.ets` 在应用存活期间每 6 小时调用 `refreshSubscriptions()`；刷新先拉取并校验，再覆盖旧档案，失败保留旧配置。

### 3.3 策略组与连接方式

- `selection.ts` 将 `type: select` 策略组归一化为「组名 + 成员 + 当前选择」；保存值失效时回退首成员，与内核 `SelectorGroup` 默认一致；成员带 `testable` 标记用于跳过 `DIRECT`/`REJECT` 等内置策略。
- 连接模式优先级：`ClashProfile.mode` 覆盖值 > 配置内容中的 `mode`（缺省 `rule`）。模式与选择均按配置档案隔离。

### 3.4 模式、策略组与出口约束（架构约束 A–H）

> 本节是设计约束：标注「已实现」的为当前代码事实，其余为后续实现目标，未实现前不得在 UI 或文档中宣称已完成。

- **A（已实现）**：连接模式 `rule` / `global` / `direct` 与策略组（`proxy-groups`）是两个不同层次；Mode 决定路由决策方式，策略组决定策略标识符最终使用哪个出口。
- **B（已实现）**：规则目标（policy）可以是策略组、具体代理节点或内置出站（`DIRECT`/`REJECT` 等），不一定经过策略组。
- **C（应用层预检已实现，内核亦有校验）**：策略组支持嵌套；`core/clash-core/src/group-graph.ts` 在应用层检测重复组名、悬空成员引用与嵌套循环（含自动补建的 `GLOBAL` 引入的循环），连接前阻断并给出明确错误；内核 `meow-config` 也会拒绝组成员循环。
- **D（已实现）**：所有策略组都可观察，是否允许手动选择由类型决定：
  - `select`：手动选择成员并持久化；
  - `url-test` / `fallback`：展示当前自动选择成员、成员健康/延迟，不允许 UI 手动指定当前成员；
  - `load-balance`：按连接轮询/一致性哈希等策略分配，不存在唯一「当前节点」，只展示成员与健康/延迟，不把 `Proxy::current()` 的首个存活成员当成实际出口。
- **E（已实现）**：`GLOBAL` 优先保留订阅声明；订阅未声明时才自动补建。自动 `GLOBAL` 不包含自身，覆盖内联/provider 展开节点与策略组及 `DIRECT`/`REJECT`，默认主出站镜像内核主目标规则；provider 刷新失败保留旧缓存，自动 `GLOBAL` 随当前配置动态重建。
- **F（已实现）**：首页与代理页区分「当前模式 / 当前策略组 / 组内选择（或自动组状态） / 最终实际出口」。嵌套 `PROXY -> Auto -> HK-01` 必须解析到最终出口；`load-balance` 显示为「负载均衡（多出口）」；`DIRECT`/`REJECT`/无法解析分别明确标注，不把策略组名当成实际节点。
- **G（已实现）**：默认国内外分流属于**规则层**，不新增第四种 Mode；订阅缺少规则时注入国内 DIRECT / 其余 PROXY 默认规则，订阅已有规则则保留，缺 `MATCH` 仅补兜底；默认 DNS 与规则协同（`respect-rules`），仅在订阅无 `dns:` 且用户未填高级自定义 DNS 时注入。
- **H（已实现，需持续回归）**：订阅更新不得无故覆盖用户策略组选择：`normalizeSelections` 保留仍合法的选择，失效选择回退并持久化/可见，未知组选择不下发内核；GLOBAL 选择同样按当前成员归一。

**自动策略组数据来源**：meow-rs `Proxy` trait 已提供 `members()`、`member_proxies()`、`current()`、`alive()`、`last_delay()`、`test_url()`；HMClash 通过 `hmclash_kernel_groups` / NAPI `groups()` 暴露运行中策略组快照，供自动组只读观察与 F 项嵌套出口追踪使用。

## 4. 运行状态与进程协作

### 4.1 状态机

`VpnPhase`：`disconnected → preparing → connected → stopping → disconnected`，失败进入 `failed`，可重试。`applyVpnEvent()` 是纯函数，所有 VPN 状态转换都经由它完成。

### 4.2 跨进程通信

`:vpn` 扩展运行在独立进程，不能使用同进程 `emitter`。跨进程通信统一使用 `commonEventManager`，事件名集中在 `shared/src/events.ts`：

| 事件 | 方向 | 用途 |
|---|---|---|
| `VPN_STATUS_EVENT` | `:vpn` → UI | VPN 建连成功/失败与错误文本 |
| `VPN_TRAFFIC_EVENT` | `:vpn` → UI | 累计 rx/tx 字节（每 500 ms 轮询） |
| `VPN_DELAY_REQUEST_EVENT` / `VPN_DELAY_RESULT_EVENT` | UI ⇄ `:vpn` | 已连接状态下请求节点延迟探测与回传结果 |
| `VPN_CONNECTIONS_REQUEST_EVENT` / `VPN_CONNECTIONS_RESULT_EVENT` | UI ⇄ `:vpn` | 请求/返回活动与最近关闭连接记录 |
| `VPN_GROUPS_REQUEST_EVENT` / `VPN_GROUPS_RESULT_EVENT` | UI ⇄ `:vpn` | 请求/返回运行中内核的策略组快照（只读） |

连接控制参数通过 `want.parameters` 传入：`clashConfig`（生效配置原文）、`clashSelections`（策略组选择表 JSON）、`clashMode`（连接方式）、`clashSession`（本次连接尝试唯一标识；状态事件回传同一标识，UI 丢弃已销毁扩展迟到的终止事件，避免重连竞态被误判失败）。

### 4.3 连接生命周期

1. UI `VpnController.connect()` 轮换连接会话标识，读取激活配置、选择表与连接模式，调用 `vpnExtension.startVpnExtensionAbility(want)`，启动 30 秒超时计时并监听公共事件与授权结果。
2. 系统授权后执行 `HmVpnExtAbility.onCreate()`：解析参数，创建 `VpnConnection`；`generateVpnId()` → `create(VpnConfig)` 建立 TUN 与默认路由。
3. 取得 TUN fd 后调用 `kernelBridge().start(config, tunFd, callbacks)`；`protect` 回调走 `VpnConnection.protect(fd)`，`resolve` 回调走 `connection.getAddressesByName(host)`。
4. 内核就绪后，扩展依次应用 `clashMode`（`setMode`）和选择表（`select`），发布 `VPN_STATUS_EVENT(established=true)`；UI 将状态推进到 `connected` 并申请后台连续任务。
5. `disconnect()` 调 `stopVpnExtensionAbility()` → `onDestroy()`：停止内核、释放 fd 副本、`destroy(vpnId)`、取消后台任务；失败或超时会清理 Extension 并回到可重试状态。

### 4.4 后台保活

连接成功后 `VpnController` 通过 `backgroundTaskManager.startBackgroundRunning(context, BackgroundMode.MULTI_DEVICE_CONNECTION, wantAgent)` 申请连续任务；断连/失败时停止。监听 `continuousTaskCancel` / `continuousTaskSuspend`：连续任务被系统取消时把 VPN 状态置为 `failed`、清理 Extension 并提示重连，避免出现“假连接”。`module.json5` 声明 `ohos.permission.KEEP_BACKGROUND_RUNNING`。

## 5. Native 桥接与内核

### 5.1 内核职责与线程模型

`kernel/`（Rust staticlib）依赖 `.vendor/meow-rs` 的 `meow-config`、`meow-tunnel`、`meow-proxy`、`meow-dns`、`meow-listener`（mixed/http/socks5 入站）与 `meow-lwip`；出站协议由 feature 启用（HTTP/SOCKS5/DIRECT/REJECT、ss、vmess、trojan、vless 含 vision/reality），并启用 `meow-config/dns-encrypted` 与 `meow-dns/encrypted` 支持 DoT/DoH 上游。

- `Kernel::start` 在前台线程创建 TUN 读写任务、lwIP `NetStack`、TCP accept 任务与 UDP 分发任务；后台任务通过 stop watch 与 `JoinSet` 管理，停止时先取消任务，再等待 lwIP core 完成清理。
- TUN 读写任务：读裸 IP 包写入 lwIP ingress，写 lwIP egress 回 TUN；统计上行/下行总字节。
- TCP：lwIP 接受连接后以 `Metadata{ConnType::Tun}` 交给 `meow_tunnel::tcp::handle_tcp_stream` 按规则转发。
- UDP：`run_tun_udp` 从 lwIP `UdpSocket` 接收 `(payload, src, dst)`；`dns.enabled` 时目标端口 53 交给 `meow_dns::server::DnsServer::handle_query` 本地应答；其余按 `(src, dst)` 建流，经 `resolve_proxy_lazy` 规则判定、`dial_udp_with_literal_retry_routed` 拨出，并由独立回读任务把应答写回 lwIP；每流 60 秒空闲超时，最多 1024 流。
- 出站保护与 DNS：OHOS 上 meow-rs 默认 fail-closed，内核安装 `SocketProtector` 与 bootstrap `HostResolver`，经 C 回调进入 `napi_bridge.cpp`，由 JS 线程完成 `VpnConnection.protect` 与 `connection.getAddressesByName`；未连接时的离线测速使用 no-op protector 与 JS resolver 回调。

### 5.2 C ABI（`kernel/src/lib.rs`）

| C ABI | 作用 |
|---|---|
| `hmclash_kernel_set_home_dir` | 设置 meow-rs 资源目录（GeoIP/GeoSite 等），须在加载配置前调用 |
| `hmclash_kernel_start` / `stop` / `running` | 启动/停止/查询内核 |
| `hmclash_kernel_traffic` | 读取累计 rx/tx 字节 |
| `hmclash_kernel_traffic_collect` | 按 `cursor` 增量采集连接流量、备注与内核日志（JSON） |
| `hmclash_kernel_select` | 切换运行中策略组的成员选择 |
| `hmclash_kernel_set_mode` | 切换 `rule` / `global` / `direct` |
| `hmclash_kernel_test_delay` | 对运行中内核的 `route_snapshot().proxies` 做 HTTP 延迟探测 |
| `hmclash_kernel_probe_delays` | 未连接时离线构建配置并探测节点延迟 |
| `hmclash_kernel_connections` | 返回活动与最近关闭连接摘要（旧接口保留） |

### 5.3 NAPI 桥接

`entry/src/main/cpp/napi_bridge.cpp` 构建为 `libhmclash_napi.so`，导出 `start` / `stop` / `onTraffic` / `state` / `select` / `setMode` / `setHomeDir` / `testDelay` / `probeDelays` / `connections` / `trafficCollect` / `protectDone` / `resolveDone`。异步 `start`、`testDelay`、`probeDelays` 使用 async work 在 worker 线程执行 native 调用，保持 JS 线程可响应 protect/resolve 回调，避免阻塞死锁；`ResolveHostC` 等回调通过 threadsafe function 等待 `resolveDone` 票号完成。

### 5.4 连接记录与可观测性

内核启动时开启 `tunnel.set_connection_notes(true)`，由 meow-rs `Statistics` 维护活动连接与最近关闭连接。`kernel/src/traffic.rs` 的 `TrafficCollector` 每 100 ms 采样完整活动连接与最近关闭记录，维护会话 `session_id`、连接 `connection_id` 与单调 `cursor`，并经 `hmclash_kernel_traffic_collect(after_cursor)` 输出不截断增量 JSON：单连接累计 `upload`/`download`（活动实时更新、关闭保留最终值）、`action`/`leaf`（proxy/direct/reject）、目标 `authority`/`host`/`dstIp`/`dstPort`、`hostSource`（sni/http_host/dns/ip）、命中规则、出站链与 `closed`；拒绝连接的尝试字节标为 `blocked`。旧的 `hmclash_kernel_connections` 仍保留但不再作为连接页数据源。NAPI 侧导出 `trafficCollect(afterCursor)`，输出缓冲区按需扩容。

内核同时通过 `diagnostics.rs` 的全局 tracing 订阅器收集 worker 线程日志与每连接 `ConnNotes`，随 `hmclash_kernel_traffic_collect` 的快照顶层 `logs` 及连接记录 `notes` 返回；连接页可就地展开查看，不新增独立日志页或诊断按钮。

## 6. 前端架构与状态

### 6.1 当前结构

页面结构、导航与交互规范以 [UI-INTERACTION-DESIGN.md](./UI-INTERACTION-DESIGN.md) 为唯一权威；本节只记录组件分工。`features/clash/` 采用 `AppShell` + 共享状态层 + 独立页面：`AppShell` 在手机竖屏用顶部应用栏 + 底部四项一级导航（首页/代理/配置/设置）+ 二级页返回，宽屏/横屏用常驻侧栏列出全部页面（入口分组与宽度阈值在 `shared/src/navigation.ts`，设计尺度在 `shared/src/theme.ts`）；页面包括 `HomePage`、`ProxyPage`、`ProfilesPage`、`ConnectionsPage`、`TrafficPage`、`RulesPage`、`LogsPage` 与 `SettingsPage`。`AppStore` 统一维护 VPN 快照、档案、当前配置/规则、模式、策略组选择与运行快照、测速结果、切换状态、连接记录、流量账本快照、网络设置、调度状态、日志与提示消息，各页面只读取同一快照并调用 store 动作，不各自维护业务状态；底层业务仍由 `VpnController`（VPN、流量、测速、连接与策略组快照）、`ProfileService`（档案、选择、模式、刷新、rule-provider）、`TrafficService`（账本查询/清理/保留期）、`LogService`（有界日志）与 `NetworkSettingsService` 单例提供。

状态一致性要点：实时速率由 `shared` 累计值差分计算并与累计量分列；当前节点摘要取自激活 select 组；节点/模式切换等待扩展确认后报成功，扩展 `setMode`/`select` 失败会中止启动并回传错误；测速结果为 `success`/`timeout`/`failed` 结构化状态；连接记录经 `core/clash-core/src/connections.ts` 解析为结构化摘要；激活档案不显示「使用」，删除需确认，订阅刷新失败就地展示。

### 6.2 信息架构与状态

信息架构、导航分组、页面规格与组件规范统一见 [UI-INTERACTION-DESIGN.md](./UI-INTERACTION-DESIGN.md)；页面共享统一状态层（VPN 快照与速率、当前档案与 mode、选择/切换状态、每节点测速状态、配置导入/刷新状态、连接记录状态），不各自维护业务真相。

### 6.3 状态真实性原则

- 节点切换、连接方式切换属于异步操作，UI 必须经历 `进行中 → 扩展/状态事件确认 → 成功或失败`，不能在调用发起或 `connect()` 返回时直接显示成功；扩展侧 `select` / `setMode` 的失败需要回传 UI。
- 导入、刷新、测速同样区分进行中/成功/失败；失败保留旧配置和可重试入口，不显示乐观结果。
- 流量展示区分累计量与按采样时间差计算的实时速率；无数据/断开时显示空状态，不用过期值伪装实时。
- 状态文案只描述当前真实能力，不保留过期阶段说明。

### 6.4 页面与后端能力边界

| 页面/能力 | 后端数据来源 | 结构约束 |
|---|---|---|
| 首页仪表盘/当前节点摘要/实时速率 | `VPN_TRAFFIC_EVENT` 累计值差分、`selectionGroups` / 策略组运行快照 `groups()` | 实时速率按时间差计算、累计量单列；当前节点摘要区分模式/当前策略组/选择/最终实际出口，不把策略组名冒充实际节点 |
| 代理页（全部策略组/节点/测速） | `selection.ts`、`ProfileStorePort.getSelections`、`proxyGroups` 与内核 `groups()` 快照、测速 C ABI | `select` 组提供手动切换；`url-test`/`fallback`/`load-balance` 只读展示类型、成员、当前成员（load-balance 不显示唯一节点）、健康/延迟与测速 |
| 配置页（导入/激活/刷新） | `ProfileService`、Preferences、`RefreshCoordinator` + WorkScheduler | 旧档案无 URL 不能刷新；刷新失败保留旧配置；前台/后台共用持久化锁与刷新入口 |
| 连接页（活跃/最近关闭记录） | 内核游标采集 `trafficCollect(0)` + RDB `trafficService.listConnections` | 单连接字节、命中规则、出站链、时长与状态；TLS/HTTP 连接显示嗅探到的 SNI/Host，其余保留 IP 并标明来源；不含应用归属 |
| 流量页（汇总/历史/节点/目标） | `TrafficService.snapshot(range)`（RDB 账本） | 与连接页共享同一采集/账本源；总流量不含 blocked；IP 目标标为 IP 来源，不展示应用维度 |
| 规则页（只读 + rule-provider） | `ClashConfig.rules`、`rule-providers.ts`、`ProfileService.refreshRuleProvider` | 只读规则与规则集状态/手动更新；不改写订阅规则本体，不支持本地规则编辑 |
| 日志页 | `LogService` 有界持久化账本 + 内核采集日志 | 最近 500 条/7 天、脱敏去重、清空与导出文件 |
| 设置页 | 静态能力说明 + 流量保留期/清理 + DNS/IPv6 高级设置 + 订阅刷新调度状态 | 无后台能力的不做空开关；默认策略为自动 DNS + 规则层国内直连/国外代理，自定义 DNS 仅为高级覆盖 |

### 6.5 视觉规范

视觉规范唯一来源是 [UI-INTERACTION-DESIGN.md](./UI-INTERACTION-DESIGN.md)，可执行 token 集中在 `shared/src/theme.ts`（`COLORS`、`RADIUS`、`SPACING`、`FONT`、`NAV`、`CONTENT_MAX_WIDTH_VP`、`toneColors()`）；页面禁止硬编码语义色，状态标签统一通过 `StatusBadge` 渲染。深色模式尚未实现。

## 7. 流量统计子系统

### 7.1 总体数据流

流量统计是独立子系统，不复用连接记录页面的临时计算：

```text
内核/扩展采集层（:vpn 进程）
  连接累计计数 upload/download、session_id、connection_id、cursor、leaf/action、目标与 host_source
        │  周期采集 / 连接关闭事件 / 可重放游标
        ▼
流量统计引擎（纯 TS，core；可单测）
  delta = B_t - B_{t-1}；分类 proxy/direct/reject/blocked
  目标归一化（domain 或 IP + source）；按会话/节点/分类/目标/时间窗聚合
        │
        ├─ 连接记录视图（连接页：单条连接流量、状态）
        └─ 流量统计视图（流量页：总览、节点、目标、历史）
        │
        ▼
持久化端口（storage） ── RDB/SQLite 实现（entry）
  会话、小时/日汇总、可选原始连接明细（带保留期与清理）
```

### 7.2 内核与采集层（已实现）

- `TrafficCollector` 采样 `ConnCounters` 累计 `upload/download`，活动连接实时更新、关闭连接保留最终值；每次内核启动生成唯一 `session_id`，连接以 `(session_id, connection_id)` 记账。
- 带单调 `cursor` 的增量采集接口（`hmclash_kernel_traffic_collect`）返回完整记录而非 50/256 截断摘要；内核侧 100 ms 采样保留单会话已关闭连接上限 4096 条，轮询间关闭的活动连接由内核侧补齐。
- 记录暴露实际出站 leaf 与 `action`（proxy/direct/reject）、目标 `authority`/`host`/`dstIp`/`dstPort` 与 `hostSource`（sni/http_host/dns/ip）；拒绝尝试字节标记 blocked 并在统计引擎中单列，不计入实际总流量。
- `:vpn` 扩展 `TrafficRuntime` 每秒驱动采集并持有未确认游标，不依赖 UI 进程在前台或停留在连接页；停止时执行最终采集并标记会话结束。

### 7.3 统计引擎与持久化

- 已实现：`core/clash-core/src/traffic-engine.ts` 为纯 TS 统计引擎：处理 `delta = B_t - B_{t-1}`、连接关闭最终增量、计数器重置、VPN 重启新会话、重复轮询/游标重放幂等；`resolveTrafficTarget` 归一化域名或 IP 来源，`aggregateTrafficDeltas`/`summarizeTrafficDeltas` 输出节点/目标/小时/日与分类汇总。
- 已实现：分类以实际 outbound `action`/leaf 为准（proxy/direct/reject），拒绝尝试字节进入 blocked 类别并从总流量中剔除；维度支持总流量、代理、直连、拒绝/blocked、按节点、按目标（域名或 IP + 来源）、按小时/日。
- 已实现：`storage/src/traffic-store.ts` 定义 `TrafficLedgerPort` 与内存实现；entry 层 `RdbTrafficStore` 用 `@kit.ArkData` `relationalStore` 持久化 `traffic_sessions`/`traffic_hourly`/`traffic_daily`/`traffic_connections`/`traffic_meta`，按 session 游标幂等批量写入、关闭补记、保留期清理与 schema `version` 迁移（v1 建表）。
- 已预留：RDB 各汇总表与连接表含可空 `app_id` 列；当前不实现按应用归属采集与展示。

### 7.4 页面边界

- **流量页**：已实现 `TrafficPage`：今日/7 天/30 天/全部范围；总流量（proxy+direct）、代理、直连、拒绝/blocked 单列；按节点、按目标与来源徽标（SNI/HTTP Host/DNS/IP）、按日与最近 48 小时历史；不展示按应用维度。
- **连接页**：已实现 `ConnectionsPage`：展示活动/最近关闭连接、单连接累计上传/下载字节、命中规则、出站链、出站分类与状态；拒绝尝试标注 blocked，不伪造应用归属。v0.8.5 起 TUN 的 TCP 路径在路由前用强制开启的专用 sniffer 读取首包前缀嗅探 SNI/HTTP Host，使连接记录对 TLS/HTTP 连接显示域名而非裸 IP（内核内建嗅探仅在 fake-ip 池内触发，裸 IP + Global 模式不会触发，故需专用嗅探）；UDP/QUIC 与非 HTTP/TLS 连接仍显示 IP。
- 两个页面通过 `AppStore` 与 `TrafficService` 共用同一 RDB 账本/内核采集数据源，不各自维护第二份聚合状态。

## 8. 构建与质量门禁

- `npm run check`：TypeScript 类型检查、分层门禁、HAP 骨架门禁、Vitest 单测。
- `npm run build:kernel`：用工作区 `.toolchain/` 的 Rust 工具链与 OHOS NDK 交叉编译 `kernel/` 为 `libhmclash_kernel.a`（BoringSSL 使用 `patches/boring-sys-5.6.1` 关闭 benchmark 探测；lwIP 使用无空格 sysroot）。
- `npm run build:hap`：调用 DevEco 自带 Node/JBR 的 hvigor 执行 `assembleHap`；CMake 将静态库链接进 `libhmclash_napi.so` 并打包 `libc++_shared.so`；构建后由 `scripts/verify-native.mjs` 校验内核符号、NAPI 注册与 HAP 内容。配置后 `SignHap` 产出 `entry-default-signed.hap`；未配置真实签名时产出 unsigned HAP，仓库只提供 `build-profile.json5` 的 `debug` / `release` 签名配置模板（本地改为真实签名的步骤见 `signing/README.md`），真实证书、profile、密码与签名文件被 `.gitignore` 忽略、不入库。

## 9. 已知限制

- 自动策略组 `url-test`/`fallback`/`load-balance` 仍不可作为独立可手动选择的 `select` 组；通过内核组快照只读展示其当前成员/健康/延迟，`load-balance` 不归约为单一节点。已连接切换依赖断开重连，不支持热切换。
- 分享链接生成的 Clash YAML 不含 `GLOBAL` 组；HMClash 自动补建 `GLOBAL`（订阅已声明则保留），无可用代理时全局模式明确拒绝连接；分享链接节点默认 `udp: true` 以支持 DNS/QUIC。
- 节点测速是 HTTP 延迟/可用性探测，不是带宽测速；默认覆盖当前激活 select 策略组的可测成员，内置策略不参与；结果只在界面内存保留。含 GEOIP 规则与 mihomo DNS 代理标签的订阅可正常加载并完成离线测速。
- 连接记录/流量历史：内核侧采集保留单会话活动连接与最多 4096 条已关闭记录，账本保留期默认 30 天（可设 7/30/90 天）；连接时长基于内核 RFC3339 start/end 计算（`connection-duration.ts`），仍不含应用归属（RDB 预留 `app_id` 可空列）。
- 流量目标来源中 `sni` 表示嗅探得到的主机名（内核不区分 TLS SNI 与 HTTP Host 嗅探时统一归为此来源），`http_host` 用于 HTTP/HTTPS 入站携带的主机，`dns` 用于客户端/DNS 解析得到的域名，`ip` 表示无可靠域名仅保留 IP；UDP/QUIC 与非 HTTP/TLS 连接没有可靠域名。
- 订阅刷新：前台每 6 小时检查、恢复前台检查 + WorkScheduler 持久化延迟任务（`HmWorkSchedulerAbility`），前后台共用 `RefreshCoordinator` 与持久化锁/状态；后台执行时点由系统决定，不承诺精确每 6 小时；旧档案未保存 URL 的需重新导入后才能刷新；分享链接暂不支持 `hysteria2`/`tuic` 与带 `plugin` 的 `ss`。
- 独立日志页与有界持久化日志已实现；rule-provider 提供只读状态与手动更新，不做本地规则编辑；DNS/IPv6 设置与默认 DNS/国内外分流已接线，深色模式/语言/通知/启动行为仍不做空开关。
- `Country.mmdb`/`geosite.dat` 不随公开仓库分发：`npm run fetch:geodata` 可从 MetaCubeX/meta-rules-dat 获取并校验，生成校验 manifest 放进 rawfile；`npm run build:hap` 在缺失时自动尝试下载（`HMCLASH_SKIP_GEODATA_FETCH=1` 可跳过），失败时降级继续构建。应用安装器校验后原子替换，失败保留既有有效资源；缺失时按类型跳过 GEOIP/GEOSITE 规则。
- 后台保活受系统连续任务策略约束，不承诺强制常驻；按应用分流与按应用流量统计尚未实现。
- 图标为脚本生成的矢量占位资产，非专业设计稿；仓库只提供 `debug`/`release` 签名配置模板，真实证书、profile 与密码不入库且已被 `.gitignore` 忽略，调试 profile 绑定设备 UDID，换设备或证书过期需按 `signing/README.md` 重新签名。
