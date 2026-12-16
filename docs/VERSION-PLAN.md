# HMClash 版本计划

沿用 AudioKing 的粒度约定：三级版本是单次提交可闭环的原子功能步；二级版本是阶段性功能合集；一级版本代表架构或对外契约的代际变化。

> 各版本的验收证据、非范围与降级规则以 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md) 为准；本文件只维护路线与交付状态。

## 版本路线总览

| 版本 | 核心定位 | 关键交付 / 门禁 | 状态 |
|---|---|---|---|
| **v0.2.5** | 端到端链路与失败恢复闭环 | 签名 HAP 安装、VPN 转发与流量计数、断开恢复、四类失败场景恢复与 UI 提示 | 已验收（真机端到端与失败恢复通过） |
| **v0.3.1** | 常用代理协议支持 | 打通 `ss`、`vmess`、`trojan` 各至少 1 个真实节点（此前仅视为链路验证版） | 已完成（用户验收）：协议 feature 与静态库覆盖到位 |
| **v0.3.2** | TUN 侧 UDP / DNS 处理 | VPN 内 DNS 解析成功、QUIC/UDP 明确转发或拒绝、无 DNS 泄漏 | 已完成（用户验收）：lwIP UDP 分发、DNS 53 本地解析或规则转发、每流回读 |
| **v0.3.3** | 真实规则分流与连接记录 | 真实连接按 `PROXY`/`DIRECT`/`REJECT` 分流生效；命中规则与出站可观测 | 已完成（用户验收）：连接记录 `hmclash_kernel_connections`、首页「连接记录」展示、移除 TS 第二套规则匹配；规则模拟器已移除 |
| **v0.3.4** | 订阅刷新管理 | 手动刷新、定时刷新、刷新失败保留旧配置、记录最近更新时间 | 已完成（用户验收）：档案保留 URL、首页手动刷新、6 小时定时刷新、失败保留旧配置并展示 `updatedAt` |
| **v0.3.5** | 后台保活与回收应对 | 后台维持 30 分钟 VPN；系统回收后按约定恢复或明确提示 | 已完成（用户验收）：连续任务 `MULTI_DEVICE_CONNECTION`、取消/挂起事件、回收时失败提示 |
| **v0.4** | 单节点分享链接解析导入 | `ss`/`vmess`/`trojan` 各至少 1 条真实分享链接导入并真机连通；单条/换行/base64 列表可导入；非法链接明确报错（不阻塞 v1.0） | 已完成（用户验收）：vless/vmess/trojan/ss 分享链接（单条/换行/base64 包装/订阅返回）转 Clash YAML |
| **v0.5** | 节点延迟测速 | 未连接 VPN 也可对当前 select 策略组可测成员并发探测 HTTP 延迟，列表展示 `ms` 或「超时/失败」；测速不改变选择/不中断连接；已连接走 `:vpn` 内核，未连接走 UI 进程离线探测 | 已完成（用户验收）：内核 `hmclash_kernel_test_delay` / `hmclash_kernel_probe_delays` |
| **v0.6** | 规则 / 全局 / 直连连接方式切换 | 首页切换 `rule` / `global` / `direct`，按配置档案持久化；连接时下发内核；已连接切换自动重连生效 | 已实现（构建验证，真机验收通过）：首页按钮、`ClashProfile.mode`、`clashMode` want 参数、`hmclash_kernel_set_mode` |
| **v0.7.1** | 状态一致性与核心数据 | 实时速率、当前节点摘要、节点/模式切换确认、配置操作修正、测速状态区分、过期文案清理 | 已实现（构建与单测验证，真机验收通过）：累计/实时速率分列、当前节点摘要、切换等待扩展确认并回传失败、测速五态、结构化连接记录、删除确认、过期底部文案移除 |
| **v0.7.2** | 侧边栏与页面拆分 | 侧边栏导航壳 + 首页/代理/配置/连接/设置（仅已接线项）；规则只读列表；共享状态层；不建空页面（流量页待 v0.8 后加入） | 已实现（构建与单测验证，真机验收通过）：`SideBarContainer` 抽屉/常驻侧栏、六个页面、`AppStore` 共享状态层 |
| **v0.7.3** | 视觉规范与响应式 | 统一语义色/圆角/间距；滚动与宽屏自适应；清理底部过期说明；深色模式另议 | 已实现（构建与单测验证，真机验收通过）：`shared/src/theme.ts` 统一语义色/圆角/间距/字号、`StatusBadge` 胶囊徽标、居中最大宽度与滚动容器 |
| **v0.7.4** | 导航交互与信息去重 | 顶栏改汉堡图标+当前页标题（46vp 触摸区）；侧边栏改紧凑列表（图标+文字、去 hint 卡片、选中浅蓝）；遮罩点击关闭与边缘滑动手势；页面标题/品牌标题不重复 | 已实现（构建与单测验证，真机验收通过）：`AppShell` 自绘抽屉+遮罩+`PanGesture`，`shared/src/theme.ts` 新增 `NAV` 尺度常量、`navigation.ts` 新增列表图标，首页与五页去除重复标题、品牌信息移到侧栏与设置页关于区块；不新增日志入口、不加底部导航 |
| **v0.7.5** | 构建产物新鲜度门禁 | `build:hap` 报成功但复用陈旧 HAP 时自动 clean 重建，避免新代码未入包 | 已实现：`scripts/build-hap.mjs` 比较 HAP 与源码 mtime，陈旧则 clean+重建一次；起因是 v0.7.4 导航改动构建成功但 HAP 未更新 |
| **v0.8.1** | 内核连接字节与采集契约 | 连接上传/下载字节、session_id/connection_id/cursor、实际 outbound/action、目标与 host_source；关闭最终值与不截断采集 | 已实现（构建与单测验证，真机验收通过）：内核 `TrafficCollector` 100ms 采样 + `hmclash_kernel_traffic_collect` 游标增量接口，含 upload/download、action/leaf、hostSource、blocked 与关闭最终值 |
| **v0.8.2** | 流量统计引擎 | 纯 TS 增量/幂等/分类/聚合；代理/直连/拒绝/blocked 分类正确；覆盖关闭、重启、重置、重复轮询 | 已实现（构建与单测验证）：`core/clash-core/src/traffic-engine.ts` 增量状态机、blocked 单列、目标来源归一化与按小时/日/节点/目标聚合 |
| **v0.8.3** | RDB 历史账本 | `relationalStore` 会话/小时/日汇总；重启保留；周期批量写入与关闭补记；保留期与清理 | 已实现（构建与单测验证，真机验收通过）：storage 端口 + `RdbTrafficStore`（会话/小时/日/连接明细/meta，schema 版本）、扩展 `TrafficRuntime` 周期采集写入、设置页保留期与清理 |
| **v0.8.4** | 流量页与连接页 | 一级导航增加「流量」；流量汇总与节点/目标历史；连接页单连接流量；共享同一统计源；不展示应用维度假数据 | 已实现（构建与单测验证，真机验收通过）：新增 `TrafficPage` 与导航入口，`ConnectionsPage` 改用游标采集+账本统一数据源，`AppStore` 共享流量快照与连接记录 |
| **v0.8.5** | TUN 连接的域名可观测 | 连接页对 TLS/HTTP 连接显示嗅探到的 SNI/Host，而非只显示裸 IP | 已实现（构建验证，真机验收通过）：`kernel/src/lib.rs` 的 TUN 路径用强制开启的专用 sniffer 读取首包前缀并嗅探，`sniff_host` 进入连接记录；应用归属仍不支持，QUIC/UDP 与非 HTTP/TLS 连接仍是 IP |
| **v0.9.1** | UI 设计规范与导航骨架 | 独立 UI/交互设计文档落地为唯一规范；手机底部导航 + 二级页返回、宽屏侧栏、统一 token | 已实现（构建与单测验证，真机验收通过）：`docs/UI-INTERACTION-DESIGN.md`、`shared/src/theme.ts`、`shared/src/navigation.ts`、`AppShell` 底部导航/应用栏/返回/宽屏侧栏 |
| **v0.9.2** | 首页、代理、配置页改造 | 高频三页按设计文档重做视觉与交互，保持真实状态与原有操作 | 已实现（构建与单测验证，真机验收通过）：首页状态卡/快捷入口/当前节点与配置卡片、代理组胶囊与节点搜索、配置表单卡片与确认流程 |
| **v0.9.3** | 连接、流量、规则、设置页统一 | 观测页筛选与列表统一组件/token，设置页分组与反馈统一 | 已实现（构建与单测验证，真机验收通过）：连接页全部/活动/已关闭筛选、流量页范围分段与汇总卡片、规则页搜索、设置页分组 |
| **v0.9.4** | 内核日志与连接诊断备注可观测 | 采集内核 tracing 日志与每条连接 `ConnNotes`，在连接页就地展开查看，不新增诊断按钮 | 已实现（构建与单测验证，真机验收通过）：`kernel/src/diagnostics.rs` 全局 tracing 订阅器捕获 worker 线程日志、采集快照附带 `logs`/`notes`、连接卡片展开备注与「内核日志」列表；分享链接节点默认 `udp: true` 以支持 DNS/QUIC |
| **v0.9.5** | GeoIP/GeoSite 规则兼容 | 本机缺少 `Country.mmdb` / `geosite.dat` 时不再让整份订阅加载失败 | 已实现（构建与单测验证，真机验收通过）：导入/读取时跳过依赖缺失地理数据库的 `GEOIP`/`GEOSITE` 规则，规则列表为空时补 `MATCH,PROXY` 兜底，并在导入提示中说明 |
| **v0.9.6** | 内置 Country.mmdb 资源 | 随包携带 `Country.mmdb` 并在运行时安装到应用可写的 meow home，保留 GEOIP 规则语义 | 已实现（构建与真机离线测速验证）：`geodata-install.ets` 复制 rawfile 到 `filesDir/meow`（UI/`:vpn` 两个进程均调用），内核新增 `hmclash_kernel_set_home_dir`；数据库缺失时仍走 v0.9.5 跳过降级 |
| **v0.9.7** | 延迟测速配置兼容 | 含 GEOIP 规则与 mihomo DNS 代理标签的订阅可正常加载并完成离线测速 | 已实现（构建、单测与真机离线测速验证）：显式注入 `geodata.mmdb-path`，启用内核 `dns-encrypted`，转换 `#DIRECT`/`#RULES`/`#代理名` 后缀并保留规则路由语义 |
| **v0.10.1** | Release Blocker：provider 兼容 | `proxy-providers` 的 `use` / `include-all` 成员展开、更新与失败回退 | 已实现（构建、单测、接线验证）：核心 `providers.ts` 解析/过滤/去重/展开；ProfileService 获取缓存与失败回退、单 provider 刷新；内核 provider 缓存目录接线 |
| **v0.10.2** | Release Blocker：全局模式语义 | 全局模式可用代理出站、显式 `GLOBAL` 组语义、无可用代理明确报错 | 已实现（构建、单测、接线验证）：`mode.ts` 构建 GLOBAL 与默认出站、校验无代理/DIRECT/REJECT；ProfileService 注入 GLOBAL 并校验切换；VPN 连接前复核并报错 |
| **v0.10.3** | Release Blocker：Geo 资源管理 | `Country.mmdb` / `geosite.dat` 统一分发、版本/完整性校验与失败降级 | 已实现（构建、单测、接线验证）：`geodata-resources.ts` 格式/size/FNV 校验与回退决策；安装器校验后原子替换并保留旧资源；GEOIP/GEOSITE 按可用性分别降级；`fetch:geodata` 获取并生成 manifest |
| **v0.10.4** | Release Blocker：真实订阅兼容基准 | 脱敏真实订阅夹具 + 可复用端到端回归入口，覆盖解析→provider 展开→策略组→规则/资源→内核启动→实际代理行为 | 已实现（构建与单测验证）：脱敏夹具 + `compat-benchmark.test.ts` 回归入口覆盖 provider/rule-provider/DNS/GEO/协议/regression；真机待验收 |
| **v0.10.5** | Release Blocker：VPN 生命周期 | 连接/断开/授权/失败/前后台/内核退出/通道终止/网络切换下状态一致 | 已实现（构建、单测、接线验证）：状态机补充 channel_terminated；Extension 销毁上报终止事件；控制器忽略 stopping 阶段迟到失败并转为可重试 failed；生命周期单测覆盖授权拒绝/建立失败/系统终止/重试 |
| **v0.10.6** | Release Blocker：选择/模式失效归一 | 持久化选择基于当前配置与 provider 成员归一；失效回退可见且可持久化；连接只下发合法值，UI 与实际出站一致 | 已实现（构建、单测、接线验证）：`normalizeSelections` 归一失效/未知选择并回退；ProfileService 归一后持久化并给出警告；v0.10.2 全局校验复用；连接只下发合法选择 |
| **v0.10.7** | Release Blocker：连接级流量计数与基础分类 | 内核计数器为源的单连接字节、proxy/direct/reject/blocked 分类、按节点/目标/时间汇总与历史持久化 | 已实现（构建、单测、接线验证）：采集→引擎→汇总回归覆盖单连接字节、幂等、blocked 单列不计总量；真机待验收；按应用/站点强识别/QUIC 增强不在范围 |
| **v0.10.8** | Release Blocker：运行配置一致性 | 区分拉取/解析/校验/内核加载/实际生效五态并正确提示 | 已实现（构建、单测、接线验证）：`refresh-state.ts` 五态模型与摘要；刷新记录各阶段并区分已保存/待生效；已连接刷新后重连并回写内核加载与实际生效结果；真机待验收 |
| **v0.11.1** | Enhancement：日志页与持久化 | 独立日志页、有界持久化、清理与导出（不阻塞 v1.0） | 已实现（构建、单测、接线验证）：`log-ledger.ts` 脱敏/去重/500 条/7 天；Preferences 持久化；`LogService` 合并/清空/导出文件；导航日志页与首页快捷入口 |
| **v0.11.2** | Enhancement：连接时长 | 连接 `CreatedAt`/`ClosedAt`、活动/关闭时长与 RDB 迁移（不阻塞 v1.0） | 已实现（构建、单测、接线验证）：`connection-duration.ts` 基于内核 RFC3339 start/end 计算关闭/活动时长；缺失或异常结束时间返回未知不伪造；连接页展示时长徽标；RDB 已持久化 start/end 字段 |
| **v0.11.3** | Enhancement：默认 DNS 与分流策略 | 缺省订阅默认国内 DIRECT/国外 PROXY 与自动 DNS；自定义 DNS/IPv6 为高级覆盖并真实下发（不阻塞 v1.0） | 已实现（构建、单测、接线验证）：`default-policy.ts` 仅在订阅缺少 DNS/规则时注入默认 DNS 与国内外分流，保留显式配置；`network-settings.ts` 校验/改写高级设置；设置页与重连生效；真机待验收 |
| **v0.11.4** | Enhancement：rule-provider 管理 | 规则只读、rule-provider 状态/更新、规则匹配解释（不阻塞 v1.0） | 已实现（构建、单测、接线验证）：`rule-providers.ts` 解析/状态/匹配解释/内容校验；ProfileService 手动拉取校验并仅缓存不写订阅；规则页展示状态与更新按钮 |
| **v0.11.5** | Enhancement：刷新调度与 WorkScheduler | 前台定时/恢复检查 + WorkScheduler 持久化后台延迟任务；统一 `RefreshCoordinator` 与持久化锁/状态；失败保留旧配置、不重启 VPN、不承诺精确执行（不阻塞 v1.0） | 已实现（构建、单测、接线验证）：`refresh-schedule.ts` 持久化状态/锁；`RefreshCoordinator` 统一入口；`HmWorkSchedulerAbility` 独立进程重建上下文并调用既有 `ProfileService.refresh`；Entry 注册持久化任务；真机待验收 |
| **v1.0** | 正式发布 | 达成 v0.2.5～v0.3.5、v0.7.1～v0.7.3、v0.8.1～v0.8.4、v0.9.1～v0.9.7 与 v0.10.1～v0.10.8 的退出条件，并通过图标规范资产、无 UDID 依赖 release 签名构建与真机安装、换机/证书过期重签文档门禁；v0.11.x 不阻塞发布 | 未发布 |

## v0.1 配置与通道骨架（历史）

| 步 | 原子交付 | 状态 |
|---|---|---|
| v0.1.1 | 工程骨架、分层门禁、HAP 骨架门禁、构建入口 | 已实现 |
| v0.1.2 | 纯 TS YAML 子集解析、Clash 配置模型、base64 订阅解码 | 已实现 |
| v0.1.3 | 规则匹配（DOMAIN / IP-CIDR / MATCH）与状态机 | 已实现 |
| v0.1.4 | Preferences 配置档案存储、首页导入/选择/删除 UI | 已实现 |
| v0.1.5 | VpnExtensionAbility 虚拟网卡与默认路由接线 | 已实现 |
| v0.1.6 | 自动签名配置、占位图标替换、真机启动验证 | 已实现：signed HAP 产出、图标自绘替换、真机安装启动验证均完成 |
| v0.1.7 | http(s) 订阅链接导入 | 已实现：URL 识别与拉取端口在 core，OHOS http 实现在 features；一次性拉取，不含自动更新；分享链接列表解析已由 v0.4 提前补齐（vless/vmess/trojan/ss 转 Clash YAML） |
| v0.1.8 | select 策略组节点选择 | 已实现（构建与真机验收通过）：首页节点列表、按档案持久化、`clashSelections` 下发、内核 `hmclash_kernel_select`；provider 成员未展开，切换需断开重连 |

v0.1 不宣称“可用代理客户端”：内核未接入，连上 VPN 后不会转发流量。

## v0.2 内核接入（Rust 路线）

| 步 | 原子交付 | 状态 |
|---|---|---|
| v0.2.1 | Rust + OHOS target 最小验证：纯 Rust 程序编成 OHOS ELF | 已验证（本次） |
| v0.2.2 | Rust 内核（meow-rs/clash-rs）全量交叉编译到 OHOS，产出 native 库 | 已验证：patch boring-sys 后 meow-rs minimal 全量编译通过，产出 OHOS ELF（见 scripts/ohos-rust-env.md） |
| v0.2.3 | NAPI 桥接层，暴露启动/停止/流量回调 | 已实现：native 模块编译入 HAP，ArkTS 经 want 传配置与 TUN fd，流量回调经 emitter 上报（引擎未链接） |
| v0.2.4 | `HmVpnExtAbility` 读写 TUN fd，跑通 HTTP/SOCKS5 转发 | 已实现（构建验证）：`kernel/` Rust 内核静态库链接进 `libhmclash_napi.so`；lwIP 读写 TUN fd，TCP 流交 meow-rs 规则引擎，配置可含 HTTP/SOCKS5/ss/vmess/trojan/vless(vision+reality) 出站与 mixed/http/socks5 入站；支持 vless/vmess/trojan/ss 分享链接订阅转 Clash YAML；NAPI 异步启动 + protect/resolve 回调；TUN UDP/DNS 未接入，待 v0.2.5 真机验证 |
| v0.2.5 | 真机端到端验证与失败恢复 | 已验收：真机端到端转发、流量计数、断开恢复及四类失败场景恢复通过 |

v0.2.1 的验证产物（工具链、源码）体积约 3.7 GB，不入库；配置与结论固化在 `scripts/ohos-rust-env.md`。

v0.2.2 的实施：`patches/boring-sys-5.6.1` 存放 boring-sys 5.6.1 的本地副本，唯一改动是在 `build/main.rs` 的 `cmake::Config::new` 后显式 `define("BUILD_TESTING", "OFF")`，通过 `kernel/.cargo/config.toml` 的 `[patch.crates-io]` 接入，不修改 `.vendor` 内容。根因是 benchmark 的正则探测在 `CMAKE_CROSSCOMPILING=true` 下走 `try_compile` 链接阶段失败（OHOS clang wrapper 未带 `-lc++`），不是 `try_run` 运行失败；跳过 benchmark 是最可控的最小改动。`RUN_HAVE_*` 与 `BENCHMARK_ENABLE_TESTING=OFF` 对该版本无效，未采用。v0.2.4 的内核构建入口为 `npm run build:kernel`（见 `kernel/Cargo.toml` 与 `scripts/build-kernel.mjs`）。

## v0.3 协议、分流与体验

| 步 | 原子交付 | 状态 |
|---|---|---|
| v0.3.1 | 常用代理协议支持（`ss` / `vmess` / `trojan`，含 meow-rs feature 启用与重新交叉编译） | 已完成（用户验收）：内核启用 `ss`/`trojan`/`vless`/`vless-vision`/`vmess` 并链接进 HAP，分享链接解析覆盖 ss/vmess/trojan/vless |
| v0.3.2 | TUN 侧 UDP/DNS 处理（DNS 解析、QUIC/UDP 转发或明确拒绝、无 DNS 泄漏） | 已完成（用户验收）：`run_tun_udp` 将 lwIP UDP 按 `(src,dst)` 分流到规则引擎，`dns.enabled` 时 53 端口本地解析，否则按规则转发；支持应答写回与流超时 |
| v0.3.3 | 真实连接规则分流可观测（`PROXY`/`DIRECT`/`REJECT` 真实验证） | 已完成（用户验收）：`hmclash_kernel_connections` 返回活动/最近关闭连接（目标、命中规则、出站链）；首页「连接记录」展示；`core/rules.ts` 与规则模拟器已移除 |
| v0.3.4 | 订阅刷新管理（手动/定时刷新、失败保留旧配置、最近更新时间） | 已完成（用户验收）：`ClashProfile` 增加 `url`/`updatedAt`；`ProfileService.refresh()` 校验后覆盖、失败抛错保留旧配置；`refreshSubscriptions()` 顺序刷新；首页「刷新」按钮 + `subscription-scheduler` 6 小时定时器 |
| v0.3.5 | 后台保活与系统回收应对（后台 30 分钟维持、回收后恢复或明确提示） | 已完成（用户验收）：连接成功后 `startBackgroundRunning(MULTI_DEVICE_CONNECTION)`，断开/失败停止；监听 `continuousTaskCancel/Suspend`，取消时置 failed 并清理 Extension |

## v0.4 单节点分享链接解析（已完成，用户验收）

已补齐 `vless://`、`vmess://`、`trojan://`、`ss://` 分享链接的解析与导入（单条、换行列表、base64 包装列表，以及返回分享链接列表的订阅），通过 `core/clash-core/src/share-links.ts` 同一入口转换为 Clash YAML；`vless` 为按用户实际订阅（13 条 vless + 1 条 vmess）提前支持，`hysteria2://` / `tuic://` 与带 `plugin` 的 `ss` 仍不支持。契约详见 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md) 的 v0.4 一节。

## v0.5 节点延迟测速（已完成，用户验收）

在首页「节点选择」卡片点击「测速」，即可对当前激活 `select` 策略组的可测成员（代理与嵌套策略组，不含内置策略）并发执行 HTTP 延迟探测（默认 `http://www.gstatic.com/generate_204`，单节点超时 5000 ms，并发 16），每个成员右侧显示 `ms` 或「超时/失败」。无需先连接 VPN：未连接时由 UI 进程调用内核 `hmclash_kernel_probe_delays` 离线构建配置并探测；已连接时通过公共事件交给 `:vpn` 进程内核 `hmclash_kernel_test_delay` 探测，避免 UI 进程出站流量绕回 TUN。测速只更新节点健康记录，不改变当前选择、不中断 VPN；VPN 正在连接/断开时按钮暂不可用。**限制**：这是延迟/可用性探测而非带宽测速；仅覆盖当前 `select` 组可测成员。契约详见 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md) 的 v0.5 一节。

## v0.6 连接方式切换（已实现，真机验收通过）

首页顶部增加「规则 / 全局 / 直连」三个连接方式按钮；选择按配置档案保存到 `ClashProfile.mode`（未覆盖时沿用配置内容中的 `mode`）。连接时 `VpnController` 通过 `clashMode` 参数传给 `:vpn` 扩展，扩展在内核启动后调用 `hmclash_kernel_set_mode` 应用；已连接时切换会自动断开并重连生效。无激活配置或 VPN 正在连接/断开时按钮不可用。

## v0.7 应用信息架构与 UI 状态一致性（规划）

| 步 | 原子交付 | 状态 |
|---|---|---|
| v0.7.1 | 状态一致性与核心数据：实时速率（累计值差分）、首页当前节点摘要、节点/模式切换等待扩展确认后再报成功、失败回传、配置档案操作修正（隐藏/禁用使用中项、删除确认、刷新失败状态）、每节点测速五态（未测速/测速中/成功/超时/失败）、连接记录结构化展示、清理首页过期说明 | 已实现（构建与单测验证，真机验收通过）；内核测速结果改为结构化 `{state, delayMs, message?}`，扩展 `setMode`/`select` 失败会中止启动并回传错误 |
| v0.7.2 | 侧边栏与页面拆分：`Navigation`/`SideBarContainer` 应用外壳（手机抽屉、宽屏常驻侧栏）；首页仪表盘、代理页、配置页、连接页、设置页（仅已接线项）、规则页（只读）；建立共享状态层，页面不各自维护业务状态；无后端支撑的日志页、未接线设置项与 v0.8 前的流量页不入入口 | 已实现（构建与单测验证，真机验收通过）：`AppShell` + `SideBarContainer`、首页/代理/配置/连接/规则/设置页、`AppStore` 统一状态（VPN/档案/模式/选择/测速/连接记录） |
| v0.7.3 | 视觉规范与响应式：统一语义色（主操作/成功/危险/辅助）、圆角与间距尺度，样式沉淀到资源/常量；首页与各页支持滚动和小屏/宽屏自适应；移除底部过期说明 | 已实现（构建与单测验证，真机验收通过）：语义色/圆角/间距/字号集中到 `shared/src/theme.ts`，页面无硬编码语义色；`StatusBadge` 统一状态胶囊；宽屏内容最大宽度 760vp 居中，各页滚动容器；危险操作与主动作视觉区分 |

v0.7 的目标信息架构、状态真实性规则与页面能力边界详见 [ARCHITECTURE.md §6](./ARCHITECTURE.md)，验收条件见 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md) 的 v0.7.1～v0.7.3。规则编辑/规则集/provider、日志页、DNS/主题/语言/通知等设置项不在本轮承诺范围，须先补后端能力再立项。

## v0.8 流量统计子系统（规划）

| 步 | 原子交付 | 状态 |
|---|---|---|
| v0.8.1 | 内核连接字节与采集契约：暴露每条连接 `upload`/`download` 累计字节（活动实时更新、关闭保留最终值）、`session_id` / `connection_id` / 单调游标、实际 outbound leaf 与 `action/kind`、目标与 `host_source`；拒绝尝试字节标为 `blocked/discarded`；提供不截断/可重放采集接口，覆盖高并发与轮询间关闭 | 已实现（构建与单测验证，真机验收通过）：`kernel/src/traffic.rs` 维护会话与游标，NAPI `trafficCollect(afterCursor)` 动态扩容返回完整记录；核心解析器 `parseTrafficCollection` 覆盖 320 条不截断与异常输入 |
| v0.8.2 | 流量统计引擎（纯 TS）：`delta = B_t - B_{t-1}`、按 `(session_id, connection_id, cursor)` 幂等、连接关闭最终增量、计数器重置/VPN 重启/重复轮询处理；分类 proxy/direct/reject/blocked；聚合节点/目标(域名或 IP + 来源)/小时/日；按应用维度暂不实现但可预留可空字段 | 已实现（构建与单测验证）：单测覆盖重复轮询、旧游标重放、关闭最终增量、计数器回退、VPN 新会话、reject→blocked 与目标来源；聚合按 UTC 小时/日，总流量不含 blocked |
| v0.8.3 | RDB 历史账本：`storage` 端口 + `entry` 层 `relationalStore`（RDB/SQLite）实现；sessions、连接明细（可选/TTL）、小时/日汇总；周期批量写入与关闭补记；保留期、清理入口与 schema 版本迁移 | 已实现（构建与单测验证，真机验收通过）：批次按 session 游标幂等写入；`traffic_sessions`/`traffic_hourly`/`traffic_daily`/`traffic_connections`/`traffic_meta` 五表与 `version` 迁移；设置页 7/30/90 天保留期与确认清理；内存账本单测覆盖重复写入、聚合、清理与保留期 |
| v0.8.4 | 流量页与连接页：一级导航增加「流量」页（总流量、代理/直连/拒绝/blocked、按节点、按目标与识别来源、时间范围）；连接页展示单连接上传/下载字节、命中规则、出站链与状态；两页共用同一统计服务/数据源 | 已实现（构建与单测验证，真机验收通过）：流量页含今日/7/30 天/全部范围、四类汇总、按节点/目标/日/小时；连接页展示单连接字节、规则、出站链与状态（拒绝尝试单列）；两页经 `AppStore` + `TrafficService` 共用账本与内核采集源，界面无应用维度入口 |

v0.8 的数据流、采集契约与页面边界详见 [ARCHITECTURE.md §7](./ARCHITECTURE.md)，验收条件见 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md) 的 v0.8.1～v0.8.4。按应用统计不在本轮范围；按域名统计只做到可识别的部分是现实边界，IP 不得冒充网站。

## v0.9 UI / 交互重设计（已实现，真机验收通过）

UI 与交互规则独立维护在 [UI-INTERACTION-DESIGN.md](./UI-INTERACTION-DESIGN.md)，设计基线参考高 Star Android 客户端 FlClash（移动端底部导航与状态卡层级）与 Clash Meta for Android（代理/连接列表信息组织）。本版本把设计 token、导航骨架与七个页面按文档统一改造：手机竖屏使用应用栏 + 底部四项一级导航 + 二级页返回，宽屏使用常驻侧栏；页面只使用 `shared/src/theme.ts` 的语义色与尺度，所有操作继续绑定真实状态。验收条件见 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md) 的 v0.9.1～v0.9.3。

## v0.10 Release Blocker 实现（计划）

按 [V1.0-SCOPE.md](./V1.0-SCOPE.md) 的 Release Blocker 顺序实现，契约见 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md) 对应版本：

| 版本 | 原子交付 | 依赖 / 说明 |
|---|---|---|
| v0.10.1 | `proxy-providers` 成员展开与更新 | 配置模型、provider 刷新/失败回退、真实 provider 验证；版本内建立最小 provider 夹具 |
| v0.10.2 | 全局模式语义修正 | 全局代理语义、无可用代理报错、实际流量验收 |
| v0.10.3 | GeoIP / GeoSite 资源分发与校验 | `Country.mmdb` 与 `geosite.dat` 统一管理、完整性与失败降级 |
| v0.10.4 | 真实订阅配置兼容性基准与回归测试 | 脱敏夹具集 + 可重复端到端回归入口（解析到实际代理行为） |
| v0.10.5 | VPN 生命周期与状态一致性 | 全生命周期边界与 UI/内核状态真实一致 |
| v0.10.6 | 选择与连接方式失效归一 | 失效持久化选择回退并可见、只下发合法值、重连/重启/刷新后一致 |
| v0.10.7 | 连接级流量计数与基础分类 | 内核计数器为源的字节、分类、汇总与历史持久化 |
| v0.10.8 | 订阅更新与运行配置一致性 | 拉取/解析/校验/内核加载/实际生效五态与行为一致 |

## v0.11 Release Enhancement（可选，不阻塞 v1.0）

按 [V1.0-SCOPE.md](./V1.0-SCOPE.md) 的 Release Enhancement 尽量在 v1.0 前完成；未完成时可顺延至 v1.1，不作为 v1.0 阻塞项。契约见 VERSION-CONTRACT.md：

| 版本 | 原子交付 | 说明 |
|---|---|---|
| v0.11.1 | 独立日志页与有界持久化 | 容量上限、清理、导出 |
| v0.11.2 | 连接持续时间 | 创建/关闭时间、活动与关闭时长、RDB 迁移，不伪造关闭时间 |
| v0.11.3 | DNS / IPv6 设置真实接线 | 设置真实影响内核/VPN 行为并验证 |
| v0.11.4 | rule-provider 状态与更新管理 | 规则只读、provider 状态/更新、匹配解释；不做本地规则编辑 |
| v0.11.5 | 订阅刷新调度与生命周期管理 | 调度触发与失败提示；复用既有刷新/更新链路，不重复实现拉取、校验或 provider 更新 |

## v1.0 对外稳定与发布门禁

v1.0 范围按 [V1.0-SCOPE.md](./V1.0-SCOPE.md) 收敛为 Release Blocker / Release Enhancement / Deferred 三类，不追求功能列表齐全。

性能、崩溃、包体、隐私与用户文档；核心能力未达标前不进入 v1.0。发布前还须通过两项独立门禁：

- **图标资产**：提供符合 HarmonyOS 规范的分层图标/多尺寸资产，清理脚本占位产物并核验打包后的应用图标；不单独占用功能版本号。
- **签名与重签规范**：使用不绑定调试 UDID 的 release 证书与 profile；用该签名构建的 release HAP 在未列入调试 profile 的设备上安装并启动；文档写明换机、证书过期或证书/密钥变更后的重新签名步骤；仓库不提交真实密钥与签名材料。

## 候选与延后项

Deferred 项及延后说明统一维护在 [V1.0-SCOPE.md](./V1.0-SCOPE.md#deferred)，本文件不重复展开；其中按应用分流、按应用流量统计、完整 QUIC 域名识别与 meow-rs full feature 均未分配版本号，需单独立项评估后再进入后续版本计划。
