# HMClash

HarmonyOS NEXT 上的 Clash（Mihomo）客户端，使用 ArkTS UI 与基于 Rust [meow-rs](https://github.com/meow-rs) 的 native 代理内核。

## 功能

- Clash YAML、订阅链接及 `vless://` / `vmess://` / `trojan://` / `ss://` 分享链接导入
- 订阅手动刷新与前台定时刷新
- 规则 / 全局 / 直连模式切换
- 策略组选择与观察：`select` 组可手动切换并持久化；`url-test` / `fallback` / `load-balance` 通过内核快照只读展示当前成员与健康状态
- 节点延迟测速（未连接 VPN 时由 UI 进程离线探测，已连接时走 `:vpn` 内核）
- VPN 虚拟网卡、TUN 转发、TUN 侧 TCP/UDP DNS 处理与域名嗅探
- 连接记录、内核日志、连接诊断备注与流量统计（RDB 历史账本）
- `Country.mmdb` / `geosite.dat` 本地 GeoIP/GeoSite 数据加载（`npm run fetch:geodata` 下载校验，`build:hap` 缺失时自动补齐），以及 mihomo DNS 配置标签兼容

## 快速开始

```bash
npm install
npm run check
npm run fetch:geodata  # 获取并校验 GeoIP/GeoSite 数据（build:hap 缺失时也会自动尝试）
npm run build:kernel   # 首次或内核源码变化后交叉编译 Rust 内核
npm run build:hap
```

- `npm run check`：TypeScript 类型检查、分层门禁、HAP 骨架门禁、Vitest 单测。
- `npm run build:kernel`：需要本机准备 `.toolchain/`（Rust OHOS 工具链与目标）和 `.vendor/meow-rs/`；产物为 `libhmclash_kernel.a`，并由 CMake 静态链接进 `libhmclash_napi.so`。详见 [scripts/ohos-rust-env.md](scripts/ohos-rust-env.md)。
- `npm run fetch:geodata`：从 [MetaCubeX/meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat) 下载 `geosite.dat` 与 `geoip.metadb`（保存为 `Country.mmdb`），校验后生成 `geodata-manifest.json` 并放入 `entry/src/main/resources/rawfile/`；这些二进制产物被 `.gitignore` 忽略。
- `npm run build:hap`：调用 DevEco Studio 的 hvigor 构建并校验原生库与 HAP（可用 `DEVECO_HOME` 指定 DevEco Studio 安装目录）；检测到 Geo 资源缺失时会自动执行 `fetch:geodata`（详见下节）。

## GeoIP / GeoSite 数据

`Country.mmdb` 与 `geosite.dat` 体积较大，不随公开仓库分发；应用执行 `GEOIP` / `GEOSITE` 规则需要它们。

数据来源（`latest` 发布通道）：

- GeoIP（保存为 `Country.mmdb`）：<https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geoip.metadb>
- GeoSite：<https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geosite.dat>
- 项目主页：<https://github.com/MetaCubeX/meta-rules-dat>

推荐直接运行：

```bash
npm run fetch:geodata
```

脚本会下载并校验两个文件，写入 `entry/src/main/resources/rawfile/` 并生成 `geodata-manifest.json`。`npm run build:hap` 发现三个产物缺失时会自动调用该脚本；也可以手动下载后按上面的文件名放入同目录。

- 离线或不想联网时设置 `HMCLASH_SKIP_GEODATA_FETCH=1` 可跳过构建自动下载；
- 自动下载失败不会中断构建，应用会按可用性跳过缺失的 `GEOIP` / `GEOSITE` 规则并用 `MATCH,PROXY` 兜底；
- 下载会读取 `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` 环境变量；Windows 未设置这些环境变量时会自动使用系统代理（如本机 Clash/VPN 的系统代理），直连 GitHub 不稳定时请确认系统代理已开启；
- 更新数据只需重新执行 `npm run fetch:geodata`。

## 签名

仓库中的 `build-profile.json5` 只提供 `debug` / `release` 两套签名配置模板，不包含证书、私钥或密码；`signing/` 下的真实签名文件（以及 `*.p12`、`*.p7b`、`*.cer` 等）已加入 `.gitignore`，不会随代码提交。

要构建签名 HAP，需要把模板改为真实签名：

1. 准备调试或发布证书、profile、keystore（可使用 DevEco Studio 自动签名或自行申请），放到 `signing/debug/`、`signing/release/` 或本机路径。
2. 将 `build-profile.json5` 中对应签名配置的 `certpath`、`profile`、`storeFile`、`keyAlias`、`keyPassword`、`storePassword` 占位符替换为本地真实值，并把 `app.products[0].signingConfig` 指向 `debug` 或 `release`（也可通过 DevEco 项目结构选择）。
3. 真实签名路径、密码和签名文件只保留在本地，不要提交；详细步骤见 [signing/README.md](signing/README.md)。

未配置真实签名时 `npm run build:hap` 产出 unsigned HAP。调试 profile 绑定设备 UDID，换设备或证书过期需要重新签名。

## 项目结构

```text
entry/                  HAP：EntryAbility、HmVpnExtAbility、NAPI bridge、Preferences/RDB 存储
features/clash/         HAR：页面 UI、配置服务、订阅调度、VPN 控制器与共享状态
storage/                HAR：配置档案端口与流量账本接口
core/clash-core/        纯 TS：YAML 解析、配置模型、分享链接、GeoIP/DNS 兼容、状态机、流量统计
shared/                 纯 TS：主题、导航、格式化、日志与错误文本
kernel/                 Rust staticlib：meow-rs 内核桥接、TUN/lwIP、C ABI
patches/                boring-sys / BoringSSL OHOS 交叉编译补丁
scripts/                检查、构建与原生产物校验脚本
signing/                本地签名目录说明（真实签名材料被忽略）
docs/                   架构、设计、版本与验收文档
```

分层约束：`core/` 与 `shared/` 不引用 `@ohos`/`@kit`；`storage/` 只依赖 `core/`；`features/` 之间互不依赖，由 `scripts/check-layering.mjs` 检查。

## 已知限制

- 节点选择覆盖 `type: select` 策略组（含展开后的 `proxy-providers` `use` / `include-all` 成员）；`url-test` / `fallback` / `load-balance` 只读观察，不可手动切换；切换节点需要断开重连。
- 分享链接暂不支持 `hysteria2://`、`tuic://` 及带 `plugin` 的 `ss://`；订阅内容不支持这些格式时会跳过条目。
- 测速是 HTTP 延迟/可用性探测，不是带宽测速。
- 规则本地编辑、主题/语言/通知/启动行为设置尚未实现，不提供空入口；日志页与有界日志持久化、rule-provider 只读状态与手动更新已实现。
- 按应用分流与按应用流量统计尚未实现；连接与流量统计不包含应用归属（连接时长已基于内核时间计算）。
- UDP/QUIC 及非 HTTP/TLS 流量在连接页只能显示 IP，无法始终还原域名。

更多设计与验收信息见：

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/UI-INTERACTION-DESIGN.md](docs/UI-INTERACTION-DESIGN.md)
- [docs/VERSION-PLAN.md](docs/VERSION-PLAN.md)
- [docs/V1.0-SCOPE.md](docs/V1.0-SCOPE.md)
- [docs/VERSION-CONTRACT.md](docs/VERSION-CONTRACT.md)
