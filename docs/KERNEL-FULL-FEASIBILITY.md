# 内核完整能力可行性验证（2026-12-16）

> 目的：回答「为什么不直接用完整内核」以及「现在把内核补到完整能力是否可行」。本文记录参考 Android 客户端、meow-rs feature 现状、实际交叉编译试验与结论。未分配版本号；立项前先更新 [VERSION-CONTRACT.md](./VERSION-CONTRACT.md)。

## 1. 结论

- **meow-rs 完整能力：条件可行，建议作为下一步首选。** 当前 `kernel/` 已直接依赖 `meow-rs` 的 config/proxy/dns/listener/tunnel/lwip crate；补全能力主要是打开 `meow-config` / `meow-proxy` / `meow-dns` 的 feature（协议、DNS、传输）并重新交叉编译，不需要更换内核架构或 NAPI 契约。
- **本次未能完成端到端编译验证的直接原因**：`kernel/Cargo.toml` 当前锁定的是最小 feature 集；切到默认（接近 full）feature 后 Cargo 需要新增 **55 个依赖**，离线缓存缺少其中 `aead v0.6.1` 等包，而在线拉取经代理 `127.0.0.1:7897` 失败（SSL handshake / transfer too slow）。这是**依赖获取环境问题**，不是已证实的 OHOS 编译不兼容。
- **Go mihomo 直接移植：暂不建议作为近期路线。** 本机没有 Go 工具链，项目未验证过 Go 运行时/ cgo 共享库在 OHOS（musl）上的构建与 `VpnExtensionAbility`/NAPI 回调接入；成本与不确定性明显高于补 meow-rs feature。先补 meow-rs，若仍缺 mihomo 行为再单独做 Go 可行性 spike。

## 2. 参考 Android 客户端（高 Star）

| 客户端 | Star 量级（来源） | 内核与接入方式 | 可借鉴点 |
|---|---|---|---|
| **Clash Meta for Android (CMFA)** | 约 47.9k（[clashapp.org](https://clashapp.org/zh-TW/clash-client/clash-meta-for-android.html)） | Kotlin/Java UI + Android `VpnService`；内核来自 `MetaCubeX/Clash.Meta` 的 `android-real` 分支，用 Golang 编译（[README](https://github.com/MetaCubeX/ClashMetaForAndroid)） | 代理页/连接页的密集信息组织、配置订阅管理、自动化 intent（`com.metacubex.clash.meta.action.*`） |
| **FlClash** | 约 42.1k（[star-history](https://www.star-history.com/chen08209/flclash/)） | Flutter + Material You UI（`prism_ui`）；使用 Concord core，构建同时需要 Go 1.27 与 Rust（[README](https://github.com/concord-net/FlClash)） | 移动端底部导航与仪表盘层级、动态主题、连接/DNS/日志实时视图、配置编辑与覆盖脚本、分平台打包 |

结论：两个项目都是**自有 UI + 成熟内核库**的架构；Android 侧内核通过 Go 编译产物（CMFA 为 Go，FlClash 为 Go core + Rust 库）接入 `VpnService`。它们的能力优势不在 UI 壳，而在内核功能面与长期平台适配；HMClash 需要补的是 meow-rs 的 feature 面与对应配置/规则能力。

## 3. meow-rs 能力面与当前缺口

meow-rs workspace 版本 `0.31.2`，`meow-app` 的 `full` bundle 包含（见 `.vendor/meow-rs/crates/meow-app/Cargo.toml`）：

- 协议：`ss`、`ss-obfs`、`ss-v2ray-plugin`、`trojan`、`vless`、`vless-vision`、`vless-encryption`、`vmess`、`snell`、`hysteria2`、`anytls`、`wireguard`、`masque`、`ech-tls-tunnel`、`mux`、`kcptun`、`shadow-tls`、`restls`、`jls`、`gost-plugin`
- DNS：`dns-server`、`dns-encrypted`、`dns-doh-h2`、`dns-quic`
- 进站/控制：`listener-http`、`listener-socks5`、`listener-tproxy`、`listener-mixed`、`listener-tun`、`listener-shadowsocks`、`listener-wireguard`、`listener-anytls`、`listener-vless`、`api-tls`
- 其他：`logbook`、`traffic-ledger`、`public-suffix`

HMClash 当前 `kernel/Cargo.toml`：

- `meow-config` 启用 `ss`、`trojan`、`vless`、`vless-vision`、`vmess`，其余默认关闭
- `meow-proxy`、`meow-dns` 使用 `default-features = false`
- `meow-listener` 仅启用 `listener-mixed`
- 不使用 `meow-app`，由 `kernel/src/lib.rs` 直接组合 `meow-config`/`meow-tunnel`/`meow-proxy`/`meow-dns`/`meow-lwip`
- 配置由 `kernel/src/lib.rs` 调用 `meow_config::load_config_from_str` 解析；TypeScript `core/clash-core` 只负责 UI 展示所需的 proxies/groups/rules 子集

因此「完整能力」对应的是 feature 映射清单（协议/DNS/传输），不是换内核：

1. **必选**：`meow-config`/`meow-proxy` 打开 `ss-obfs`、`ss-v2ray-plugin`、`vless-encryption`、`snell`、`hysteria2`、`ech-tls-tunnel`、`mux`、`kcptun`、`shadow-tls`、`restls`、`jls`、`gost-plugin`、`public-suffix`；`meow-dns` 打开 `encrypted`、`doh-h2`。
2. **按需**：`anytls`、`wireguard`、`masque`、`dns-quic`（会引入 `quiche`/`smoltcp`/`meow-anytls`/`meow-wireguard` 等，体积与编译时间上升）。
3. **不需要**：服务端 listener（wireguard/anytls/vless 进站）、`api-tls`、`logbook`、`traffic-ledger`——HMClash 使用自己的 TUN 接入、连接采集与 RDB 账本。
4. **配套**：TypeScript 侧分享链接/配置解析需覆盖新增协议字段；规则页/代理页只展示真实可用的策略组与 provider 展开能力（当前 provider 成员未展开）。

## 4. 本次实际验证记录

环境：Windows，`.toolchain/cargo`（Rust 1.100.1，OHOS target），OHOS NDK 由 DevEco 提供。

1. 基线构建：`npm run build:kernel`（当前锁定 feature）成功，产物 `libhmclash_kernel.a` 约 58.8 MB。
2. 临时将 `meow-config`、`meow-proxy`、`meow-dns` 改为默认 feature，执行 `npm run build:kernel`：
   - `--locked --offline` 失败：`cannot update the lock file ... because --locked was passed`（feature 扩张需要重解析锁文件）。
   - 去掉 `--locked` 后离线解析新增 **55** 个包，包括 `quiche v0.30.0`、`psl v2.1.232`、`yamux v0.14.1`、`ml-kem v0.3.8`、`blake3`、`shuffle` 相关加密包等；随后失败于 `failed to download aead v0.6.1`（离线缓存缺失）。
   - `--online` 尝试失败：经 `HTTPS_PROXY=http://127.0.0.1:7897` 出现 `SSL connect error` / `transfer too slow`，未下载到包，未进入编译阶段。
3. 试验后已恢复 `kernel/Cargo.toml`、`scripts/build-kernel.mjs` 与 `kernel/Cargo.lock`，并重新执行 `npm run build:kernel` 通过，工作区无残留改动。

## 5. 风险与下一步

| 风险 | 说明 | 缓解 |
|---|---|---|
| 依赖获取 | 需要联网更新 `Cargo.lock` 并填充 `.toolchain/cargo` 缓存；当前代理不可用 | 修复本地代理/镜像后执行一次 `npm run build:kernel -- --online` 更新锁文件与缓存，再回到离线可复现 |
| OHOS 交叉编译 | `quiche` 复用 BoringSSL，但需要其 CMake/NDK 路径与 `boring-sys` patch 兼容；尚未编译过 | 先只开 `ss-obfs`/`mux`/`dns-encrypted` 等低风险 feature 做增量验证，再开 `quiche` 相关 |
| 包体/内存 | full 会引入 QUIC、WireGuard/smoltcp、PSL、SQLite 等依赖，HAP 与常驻内存上升 | 按需裁剪（不引入 `meow-app` 的 API/logbook/traffic-ledger 服务端能力）；记录 `libhmclash_kernel.a`/SO 大小与启动内存 |
| 平台接入 | meow-rs 的 TUN/DNS/GEO 数据路径与 HMClash 现有 lwIP/sniffer/连接采集存在功能重叠 | 继续只使用库 crate，不引入 `meow-app` 守护进程；新增 feature 后逐项真机验收 |
| Go mihomo 路线 | 无 Go 工具链、无 OHOS 运行验证，NAPI 回调需重写 | 仅作为后续 spike；若 meow-rs 行为差距仍大再立项 |

**建议下一步**：修复 crates 拉取环境后，把「meow-rs 完整 feature 交叉编译与体积/内存基线」立为独立版本（在 `VERSION-CONTRACT.md` 增补条款后再分配版本号），不要直接改现有 v0.9 范围。
