# HMClash

HarmonyOS NEXT 上的 Clash(Mihomo) 客户端骨架，配置模型参考 Mihomo 官方文档。

## 当前状态

已完成配置导入/解析、规则匹配、连接状态机、Preferences 持久化、首页 UI，以及基于 `VpnExtensionAbility` 的虚拟网卡与默认路由接线。v0.2.4 已把 meow-rs 内核（出站：HTTP/SOCKS5/DIRECT/REJECT/ss/vmess/trojan/vless，vless 启用 xtls-rprx-vision 与 REALITY；入站：mixed/http/socks5 监听）链接进 native 桥接层：`HmVpnExtAbility` 把 `VpnConnection.create()` 返回的 TUN fd 交给内核，native 层用 lwIP 读写裸 IP 包，并把终止的 TCP 连接交给 meow-rs 隧道按配置规则转发；出站 socket 经 `VpnConnection.protect` 绕开 VPN，引导 DNS 经 `connection.getAddressesByName` 解析。订阅与分享链接导入支持 Clash YAML 及每行一条 `vless://` / `vmess://` / `trojan://` / `ss://` 的链接列表（含 base64 包装）：导入和读取旧档案时自动转换为 Clash YAML（`PROXY` select 策略组 + `DIRECT`/`REJECT` + `MATCH,PROXY`），旧档案无需重新导入即可显示节点。**v0.3.2 已接入 TUN 侧 UDP 与 DNS**：lwIP 收到的 UDP 数据报按连接流交给 meow-rs 规则引擎；配置开启 DNS 时 53 端口由内核解析器本地应答，否则按规则转发，并支持每流回读应答写回 TUN（已完成，用户验收）。DevEco 自动签名已接入并产出 signed HAP，图标已替换为自绘矢量图标（盾牌+闪电），真机安装与启动验证已通过。v0.1.8 增加 `select` 策略组的节点选择：首页展开节点列表即可切换，选择按配置档案持久化，连接时通过 `clashSelections` 参数下发给内核并调用 `hmclash_kernel_select` 应用；已连接时切换会断开重连。v0.5 增加节点延迟测速：在「节点选择」卡片点击「测速」（无需先连接 VPN），对当前策略组的可测成员并发执行 HTTP 延迟探测，并在列表显示毫秒数或「超时/失败」，用于判断哪个节点可用。v0.2.5 真机端到端转发与失败恢复已验收通过；v0.3.1 所需协议 feature（`ss`/`vmess`/`trojan`/`vless` 含 vision+reality）已完成并用户验收。v0.3.3 首页新增「连接记录」卡片：已连接时「刷新」可查看活动/最近关闭连接的目标、命中规则与出站链路，用于确认真实规则分流。原纯 TS `rules.ts` 匹配实现与规则模拟器均已移除，规则匹配只保留 native meow-rs 一套引擎。首页顶部新增连接方式切换（规则 / 全局 / 直连）：按配置档案持久化，连接时通过 `clashMode` 下发内核 `hmclash_kernel_set_mode` 应用；已连接时切换会自动断开重连生效。v0.3.4 增加订阅刷新：订阅档案保留 URL，首页每个订阅支持「刷新」，应用存活期间每 6 小时定时刷新；拉取失败、格式不支持或未解析出节点/策略组时保留旧配置并提示，成功后记录并展示最近更新时间。v0.3.5 增加后台保活：VPN 连接成功后申请连续任务，断开/失败时停止；监听系统取消/挂起事件，连续任务被回收时把状态置为失败并提示重连，避免“假连接”。**v0.3.1～v0.3.5 与 v0.4、v0.5 已完成（用户验收）；v0.6 连接方式切换已真机验收通过。**

## 快速开始

```bash
npm install
npm run check
npm run build:kernel   # 首次或内核源码变化后交叉编译 Rust 内核到 kernel/target
npm run build:hap
```

`npm run check` 包含：TypeScript 类型检查、分层门禁、HAP 骨架门禁、Vitest 单测。`npm run build:kernel` 需要工作区 `.toolchain/`（Rust 1.100.1 + `aarch64-unknown-linux-ohos`）与 `.vendor/meow-rs`，产物为 `libhmclash_kernel.a`，由 CMake 静态链接进 `libhmclash_napi.so`。`npm run build:hap` 使用 DevEco 自带 Node/JBR 调 `hvigorw assembleHap`（内核静态库缺失或过期时会先自动补建），完成后会校验内核符号与 HAP 打包内容，可用 `DEVECO_HOME` 覆盖安装路径。

导入配置有两种方式：在首页「导入」面板粘贴 YAML / base64 文本或分享链接（单条或换行列表），或填写 `http(s)://` 订阅链接由应用拉取内容。链接拉取使用 `@kit.NetworkKit`，`core/clash-core` 只保留纯 URL 识别与 `SubscriptionFetcher` 端口；订阅导入时保存 URL，支持首页手动「刷新」与 6 小时定时刷新（应用存活期间），刷新失败保留旧配置。分享链接由 `core/clash-core/src/share-links.ts` 统一解析并转换为 Clash YAML。

导入并选择配置后，首页「节点选择」会列出配置中 `type: select` 的策略组及成员（代理、内置策略或嵌套策略组）。选择会按配置档案保存，并在连接 VPN 时应用；已连接时切换节点会断开重连。**限制**：只列出 `proxies:` 中声明的 select 组，`proxy-providers` 的 `use` / `include-all` 成员未展开；节点切换已真机验收通过。

在「节点选择」卡片点击「测速」会对当前策略组的可测成员（代理与嵌套策略组，不含 `DIRECT`/`REJECT` 等内置策略）并发执行 HTTP 延迟探测（默认 `http://www.gstatic.com/generate_204`，单节点超时 5000 ms），结果显示在每个成员右侧：可用节点显示毫秒数，不可用显示「超时/失败」。**无需先连接 VPN**：未连接时由 UI 进程直接构建配置做离线探测；已连接时交给 `:vpn` 内核探测，避免出站流量绕回 TUN。测速不会切换当前节点，也不会中断 VPN 连接；VPN 正在连接/断开时按钮暂不可用。**限制**：目前是延迟/可用性探测而非带宽速率测试，需联网；含 GEOIP 规则与 mihomo DNS 代理标签的订阅已在真机离线测速验证（v0.9.7）。

订阅链接拉取时请求头带 `User-Agent: clash.meta/1.19.0`，让机场优先返回 Clash YAML；若返回的是 `vless://` / `vmess://` / `trojan://` / `ss://` 分享链接列表（含 base64 包装）也会自动转换。暂不支持 `hysteria2://`、`tuic://` 等其它协议与带 `plugin` 的 `ss` 链接：无法解析的条目会被跳过并在导入时显式提示，全部无效时拒绝导入而不生成空配置档案。

仓库提供 `build-profile.json5` 的 `debug` / `release` 两套签名配置模板，但不包含真实证书、私钥和密码；本地签名材料放在 `.gitignore` 已忽略的 `signing/` 目录，具体步骤见 [signing/README.md](signing/README.md)。未配置 `products[0].signingConfig` 时 `npm run build:hap` 产出 unsigned HAP，安装前需要在 DevEco Studio 中为本机配置签名。图标已由 `scripts/generate-icon.py` 以矢量路径绘制并替换（盾牌+闪电、蓝紫渐变），修改脚本后重跑即可重绘三个尺寸的应用图标。

## 架构

```text
entry/                  HAP：EntryAbility、HmVpnExtAbility、Preferences 存储
  ▲ 装配
features/clash/         HAR：首页 UI、配置服务、VPN 连接控制器
  ▲
storage/                HAR：配置档案端口 + 内存实现
  ▲
core/clash-core/        纯 TS：YAML 子集解析、配置模型、规则匹配、状态机
shared/                 纯 TS：格式化、日志、错误文本
```

硬约束：`core/` 与 `shared/` 不 import `@ohos`/`@kit`；`storage/` 只依赖 `core/`；`features/` 之间互不依赖。门禁脚本为 `scripts/check-layering.mjs`。

## 为什么还没有代理内核

HarmonyOS 官方文档明确说明：三方 VPN 能力只负责创建虚拟网卡与配置路由，**隧道连接过程与内部协议需要应用自行实现**。内核必须交叉编译为 OHOS native 库，再通过 NAPI 与 ArkTS 侧对接，并在 `HmVpnExtAbility` 中读写 `vpn-tun` 的 fd。本机已有 DevEco 自带的 OHOS NDK（`<DevEco>/sdk/default/openharmony/native`），所以缺的是内核工具链而非 SDK。内核接入点留在 `HmVpnExtAbility.start()`。

### v0.2 最小验证结论

已实测：安装 Rust 1.100.1 + `aarch64-unknown-linux-ohos` target 后，纯 Rust 程序可交叉编译为真正的 OHOS aarch64 ELF（`interpreter /lib/ld-musl-aarch64.so.1`）。因此 Rust 内核路线比 Go 更现实。meow-rs（Rust 版 mihomo 兼容内核）的 `minimal` feature 全量交叉编译已打通：通过 `patches/boring-sys-5.6.1` 显式关闭 `BUILD_TESTING`，跳过 BoringSSL 中 benchmark 的正则探测（该探测在 OHOS 交叉编译下链接失败），产出 `meow` OHOS ELF 与 `libssl.a`/`libcrypto.a`。v0.2.3 建立 NAPI 桥接层（`entry/src/main/cpp` 导出 start/stop/onTraffic/state，ArkTS 侧传配置与 TUN fd、流量回调经 emitter 上报首页）；v0.2.4 将 `kernel/` 的 Rust 内核静态库（meow-rs 配置/路由/代理 + lwIP 用户态协议栈）链接进 `libhmclash_napi.so`，内核在 TUN fd 上读写 IP 包，并按配置启动 HTTP/SOCKS5 入站监听；NAPI 层新增异步 `start(config, tunFd, callbacks)` 与 `protectDone`/`resolveDone` 回调桥，ArkTS 侧用 `VpnConnection.protect` 与 `connection.getAddressesByName` 提供出站保护与引导解析。**TUN 侧 UDP/DNS 已在 v0.3.2 接入并完成用户验收**。详细配置、踩坑与复现命令见 [scripts/ohos-rust-env.md](scripts/ohos-rust-env.md)。

工具链产物（`.toolchain/`）与 meow-rs 源码（`.vendor/`）体积约 3.7 GB，已加入 `.gitignore`，不入库。

## 路线图

| 版本 | 内容 |
|---|---|
| v0.1 | 配置导入/解析、规则预览、VPN 网卡接线、质量门禁（已完成） |
| v0.2 | Rust 内核（meow-rs/clash-rs）打通 OHOS 交叉编译 + NAPI 桥接，跑通基本转发（v0.2.4 内核链接与接管 TUN；v0.2.5 真机端到端转发与失败恢复已验收通过） |
| v0.3 | v0.3.1 常用代理协议、v0.3.2 UDP/DNS、v0.3.3 真实规则分流与连接记录、v0.3.4 订阅刷新、v0.3.5 后台保活（已完成，用户验收） |
| v0.4 | 单节点分享链接解析导入（已完成，用户验收） |
| v0.5 | 节点延迟测速（已完成，用户验收） |
| v0.6 | 规则 / 全局 / 直连连接方式切换（已实现构建验证，真机验收通过；分享链接生成的配置不含 `GLOBAL` 组，当前内核全局模式无 `GLOBAL` 时回退 DIRECT，「全局」不等于走代理） |
| v0.7 | 应用信息架构与 UI 状态一致性（v0.7.1～v0.7.4 已实现/构建与单测验证，真机验收通过） |
| v0.8 | 流量统计子系统（v0.8.1～v0.8.4 已实现/构建与单测验证，真机验收通过：内核字节采集契约、纯 TS 统计引擎、RDB 历史账本、流量页与连接页） |
| v0.9 | UI / 交互重设计（已实现，构建与单测验证，真机验收通过：独立设计规范、底部导航/宽屏侧栏、七个页面按规范改造；v0.9.4 增加内核日志与连接备注可观测；v0.9.5 缺少地理数据库时降级跳过 GEOIP/GEOSITE 规则；v0.9.6 随包安装 Country.mmdb 保留 GEOIP 规则；v0.9.7 显式注入 `geodata.mmdb-path`、启用内核加密 DNS 并兼容 mihomo DNS `#DIRECT`/`#RULES` 代理标签，真机离线测速通过） |
| v1.0 | 稳定性、隐私、用户文档与发布门禁（图标资产、release 签名）；应用分流在 v1.0 之后 |

详细约束见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；路线与交付见 [docs/VERSION-PLAN.md](docs/VERSION-PLAN.md)，验收证据与降级规则见 [docs/VERSION-CONTRACT.md](docs/VERSION-CONTRACT.md)。

## UI / 交互（v0.9 已实现，真机验收通过）

页面结构、导航、组件与交互规范统一维护在 [docs/UI-INTERACTION-DESIGN.md](docs/UI-INTERACTION-DESIGN.md)，它是 UI 的唯一权威来源；`shared/src/theme.ts` 与 `shared/src/navigation.ts` 是规范的可执行 token 与入口定义。v0.7 的导航与状态一致性、v0.8 的流量与连接观测作为既有能力保留，v0.9 按新规范重做页面结构、视觉与交互（手机底部四项一级导航 + 顶部应用栏 + 二级页返回，宽屏常驻侧栏）。

日志页仍未实现；v0.9.4 起连接页可就地展开每条连接的 `ConnNotes` 并查看最近内核 tracing 日志，用于排查规则模式下的连接失败，不新增诊断按钮或空壳日志页。规则编辑、DNS/主题/语言等设置与应用归属也不在本轮范围。

## 流量统计子系统（v0.8 已实现，构建与单测验证，真机验收通过）

内核 `kernel/src/traffic.rs` 以 100 ms 周期采样 meow-rs 连接表，维护会话 `session_id`、`connection_id` 与单调 `cursor`，经 C ABI `hmclash_kernel_traffic_collect(after_cursor)` 返回不截断增量记录：单连接累计上传/下载字节（活动实时更新、关闭保留最终值）、实际出站 `leaf`/`action`（proxy/direct/reject）、目标与 `hostSource`（SNI/HTTP Host/DNS/IP），拒绝尝试标记 blocked。:vpn 扩展 `TrafficRuntime` 每秒拉取增量并运行纯 TS 统计引擎（`core/clash-core/src/traffic-engine.ts`：`delta = B_t - B_{t-1}`、按 `(session_id, connection_id, cursor)` 幂等、关闭最终增量、计数器重置与新会话处理、目标归一化与小时/日聚合），批量写入 `@kit.ArkData` `relationalStore` 账本（`traffic_sessions`/`traffic_hourly`/`traffic_daily`/`traffic_connections`/`traffic_meta`，按 session 游标幂等；保留期 7/30/90 天与设置页清理入口）。UI 的「流量」页展示总流量、代理/直连/拒绝（blocked 单列）、按节点、按目标与来源、按日/小时历史和时间范围；「连接」页展示活动/最近关闭连接的单条字节、命中规则、出站链与状态，两页共用 `TrafficService`/`AppStore` 数据源。

**边界**：按应用统计不在本轮范围（RDB 预留 `app_id` 可空列，UI 不展示应用维度）；按域名统计只覆盖可识别的 SNI/Host/DNS 映射——v0.8.5 起 TUN 的 TCP 连接在路由前嗅探 TLS SNI / HTTP Host，连接页对这类连接显示真实域名而非裸 IP；UDP/QUIC 与非 HTTP/TLS 连接没有可靠域名，仍保留 IP 并标明来源，不冒充网站。实现细节见 [ARCHITECTURE.md §7](docs/ARCHITECTURE.md)，验收见 `VERSION-CONTRACT.md` 的 v0.8.1～v0.8.4。
