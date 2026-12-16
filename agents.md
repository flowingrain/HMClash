# HMClash 智能体协作规则

本文件是 HMClash 工作区（`e:\CodeBase\HMClash`）版本与提交规则的唯一权威位置。所有 AI 智能体在本工作区必须遵守。

## 一、自动提交（默认行为）

用户已授权本工作区「每次调整后自动提交」，不再逐次询问确认。

- 任何文档或代码调整完成并通过验证后，立即执行 `git add -A` 并提交，不输出「等待确认」。
- 提交前必须先运行 `npm run check`；涉及 HAP 构建的调整还需运行 `npm run build:hap`。
- 提交流程：`git add -A` → `git commit`。
- commit message 首行格式 `vX.Y: 简述`，禁止使用中文引号（会导致 PowerShell 截断参数）。
- MINOR 版本打 tag：`git tag vX.Y`；PATCH 版本不打 tag。
- 版本历史映射记录在提交信息中；验收证据与版本契约见 [docs/VERSION-CONTRACT.md](docs/VERSION-CONTRACT.md)；用户自己创建的初始提交（`6f3c990 1`）不改写，版本号从其后的提交开始递增。

自动提交授权不覆盖以下不可逆操作，这些必须逐次取得用户明确同意：

- 改写历史（`rebase` / `amend` / `filter-branch`）；
- 删除 tag、`reset --hard`、`push --force`；
- `git push` 到远程；
- 工作区之外的文件操作。

## 二、版本号规则

- 格式 `vMAJOR.MINOR[.PATCH]`。
- MAJOR：研究对象 / 方向 / 架构的代际变更。
- MINOR：同一方向内的实质迭代（改章节、重画图、修订论证、补实验设计）。
- PATCH：无实质内容变化的微调（题录字段、排版格式、忽略规则）。
- 具体版本序列与功能归属见 [docs/VERSION-PLAN.md](docs/VERSION-PLAN.md)。
- 禁止在内容未发生代际变化时递增 MAJOR；禁止跳过历史映射表自行发明编号。

## 三、工程约束（与提交规则配套）

以下约束由 `npm run check` 强制检查，调整代码时不得绕过：

1. `core/` 与 `shared/` 不 import `@ohos` / `@kit`，可在纯 Node 下跑单测；
2. `storage/` 只依赖 `core/`，不 import 平台 API；
3. `features/` 之间互不依赖；
4. `entry/src/main/module.json5` 必须声明 `ohos.permission.INTERNET` 与 `type: "vpn"` 的扩展能力；
5. 真实 ArkTS 语法与模块接线由 `npm run build:hap` 验证，不能用 Node 测试替代。

## 四、已知待办（不得静默宣称完成）

- v0.2.5、v0.3.1～v0.3.5、v0.4、v0.5 已完成并经用户验收；v0.6 连接方式切换已实现并真机验收通过；
- 自动签名已配置，构建产出 `entry-default-signed.hap`，已真机安装启动验证；
- 图标由 `scripts/generate-icon.py` 自绘替换（盾牌+闪电），非专业设计稿；
- 节点选择已实现（select 策略组 + 持久化 + 内核 select C ABI），真机验收通过；只覆盖 proxies 直接声明的 select 组，provider 成员未展开，切换需断开重连；
- v0.7.1 状态一致性与核心数据已实现（构建与单测验证，真机验收通过）：实时速率、当前节点摘要、节点/模式切换确认、测速五态、结构化连接记录、删除确认、清理底部过期文案；
- v0.7.2 侧边栏与页面拆分已实现（构建与单测验证，真机验收通过）：`AppShell` 抽屉/常驻侧栏、首页/代理/配置/连接/规则/设置页与 `AppStore` 共享状态层；
- v0.7.3 视觉规范与响应式已实现（构建与单测验证，真机验收通过）：主题常量集中在 `shared/src/theme.ts`，页面无硬编码语义色，统一 `StatusBadge` 胶囊与自适应滚动布局；
- v0.7.4 导航交互与信息去重已实现（构建与单测验证，真机验收通过）：顶栏汉堡图标 + 当前页标题、侧栏紧凑列表（去 hint 卡片、选中浅蓝）、遮罩点击关闭与边缘滑动、页面/品牌标题不重复；导航尺度在 `theme.ts` 的 `NAV`，图标在 `navigation.ts` 的 `glyph`；不加底部导航，日志页仍不放入口；
- v0.8.1～v0.8.4 流量统计子系统已实现（构建与单测验证，真机验收通过）：内核 `TrafficCollector` 游标增量采集、纯 TS `TrafficStatsEngine`、RDB 五表账本与保留期/清理、`TrafficPage` 流量页与重构的 `ConnectionsPage` 连接页；连接记录/流量仍不含时长与应用归属（RDB 预留 `app_id` 可空列）；
- v0.9.4 内核日志与连接诊断备注可观测已实现（构建与单测验证，真机验收通过）：`kernel/src/diagnostics.rs` 全局 tracing 订阅器捕获 worker 线程日志、采集快照附带 `logs`/`notes`，连接页就地展开备注并显示最近内核日志，不新增诊断按钮或日志页；分享链接解析出的节点默认 `udp: true` 以支持 DNS/QUIC；
- v0.8.5 TUN 连接域名可观测已实现（构建验证，真机验收通过）：TUN TCP 路径用强制开启的专用 sniffer 嗅探 SNI/HTTP Host，连接页对 TLS/HTTP 连接显示域名而非裸 IP；UDP/QUIC 与非 HTTP/TLS 仍显示 IP，应用归属仍不支持；
- v0.9.5 GeoIP/GeoSite 规则兼容已实现（构建与单测验证，真机验收通过）：本机缺少 Country.mmdb/geosite.dat 时，导入与读取配置会跳过依赖这些数据库的规则并补 MATCH,PROXY 兜底，避免测速/连接因配置加载失败；
- v0.9.6 内置 Country.mmdb 资源已实现（构建验证，真机验收通过）：rawfile 随 HAP 打包（本地资源不入 Git），UI/`:vpn` 启动复制到 `filesDir/meow` 并调用 `hmclash_kernel_set_home_dir`；缺失时自动回退 v0.9.5 降级；`geosite.dat` 仍未内置；
- 日志/规则编辑等未接线功能无真实后端。未接线功能不得做空入口；

调整代码时若涉及上述项，必须同步更新 [README.md](README.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 的状态描述，避免文档与代码脱节。
