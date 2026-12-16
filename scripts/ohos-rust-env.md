# OHOS Rust 交叉编译环境（v0.2 最小验证）

本文记录在本机把 Rust 内核交叉编译到 HarmonyOS aarch64 的可复现配置与已验证结论。工具链产物与 meow-rs 源码体积过大，不入库；配置思路与命令在此固化。

## 已验证结论（2026-12-14 / 2026-12-15）

| 项 | 结果 |
|---|---|
| Rust 工具链 | 已装到工作区 `.toolchain/`，rustc 1.100.1 |
| OHOS target | `aarch64-unknown-linux-ohos` 已安装（stable-msvc 与 stable-gnu 两套 host 均装） |
| OHOS native SDK | DevEco 自带：`D:\Program Files\Huawei\DevEco Studio\sdk\default\openharmony\native`（含 clang/llvm-ar/sysroot/cmake） |
| 纯 Rust 程序 → OHOS ELF | 成功。smoke 产物为 `ELF 64-bit LSB pie executable, ARM aarch64, interpreter /lib/ld-musl-aarch64.so.1` |
| meow-rs 纯 Rust 部分 | 可编译（host 侧 `meow-common` check 通过） |
| meow-rs minimal 全量 → OHOS | 成功（2026-12-15）：patch boring-sys 后全量通过，产出 `meow`（ELF 64-bit LSB pie executable, ARM aarch64, interpreter /lib/ld-musl-aarch64.so.1, 9.0 MB）与 `libssl.a`/`libcrypto.a` |
| HMClash 内核静态库（v0.2.4） | 成功（2026-12-15）：`npm run build:kernel` 产出 `kernel/target/aarch64-unknown-linux-ohos/release/libhmclash_kernel.a`（约 54 MB，含 meow-rs + lwIP + BoringSSL），CMake 链接进 `libhmclash_napi.so` 并打包入 HAP |

## 关键配置（踩过的坑）

1. **不能用系统 MSVC linker**：本机无 Visual Studio / MSVC `link.exe`，Git Bash 的 `/usr/bin/link` 会被误用。解法：安装 `stable-x86_64-pc-windows-gnu` host 工具链，让 build script 走 MinGW（本机在 `D:\msys64\mingw64\bin`）。
2. **pinned toolchain 需单独加 target**：meow-rs 的 `rust-toolchain.toml` 固定 1.100.1，用 `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu` 覆盖，避免 rustup 自动装无 target 的整套工具链。
3. **linker 必须是 Windows 可执行的 wrapper**：`.sh` 报 `%1 不是有效的 Win32 应用程序`，改用 `.bat` 包装 DevEco clang 并内置 `-target`/`--sysroot`/`-D__MUSL__`。最终链接还需 wrapper 带 `-L <DevEco>/native/llvm/lib/aarch64-linux-ohos`，并提供 `BORING_BSSL_RUST_CPPLIB=c++`（OHOS 无 `libstdc++`，boring-sys 默认会在 Linux 目标上请求它）。
4. **C 依赖要设 CC/CXX**：通过 cargo config 的 `[env] CC_aarch64_unknown_linux_ohos` / `CXX_...` 指向同一个 OHOS clang wrapper，否则 blake3 的 NEON C 代码找不到 `arm_neon.h`。不要把带空格的 sysroot 路径写进 CFLAGS（会被拆成多个参数）。
5. **下载必须走代理**：本机 git/curl 需 `http://127.0.0.1:7897`；rustup 与 crates.io 均依赖它。

## 根因与既定方案

meow-rs `minimal` feature 仍硬依赖 BoringSSL（其 README 明确：TLS 只用 BoringSSL，full/minimal 都需要 cmake + C++ 编译器）。交叉编译到 OHOS 时，boring-sys 调用 cmake 配置 `third_party/benchmark`，正则后端探测失败：

```
CMake Error at third_party/benchmark/CMakeLists.txt:325 (message):
  Failed to determine the source files for the regular expression backend
```

根因（已核对 boring-sys 5.2.0 与 CMake 缓存）：不是 `try_run` 在目标设备上无法运行。boring-sys 显式 `define("CMAKE_CROSSCOMPILING", "true")`，benchmark 的 `cxx_feature_check` 因此走 `try_compile` 分支；该探测在链接阶段因 OHOS clang wrapper（`.toolchain/aarch64-ohos-cc.bat`）未带 `-lc++` 而失败，`ld.lld` 报大量 `std::__n1::*` 未定义符号，导致 `HAVE_STD_REGEX` / `HAVE_GNU_POSIX_REGEX` / `HAVE_POSIX_REGEX` 全为 FALSE。

`CMAKE_ARGS=-DBUILD_TESTING=OFF` 不生效：cmake crate 0.1.58 不读取该环境变量，boring-sys 的 `build/main.rs` 也未消费它。

既定方案：patch boring-sys，`cmake::Config::new` 后显式 `cfg.define("BUILD_TESTING", "OFF")`，让 BoringSSL 顶层 `if(BUILD_TESTING)`（`deps/boringssl/CMakeLists.txt:380`）不引入 benchmark。`RUN_HAVE_*` 对该版本无效（探测变量是 `HAVE_*`），`BENCHMARK_ENABLE_TESTING=OFF` 也无效（BoringSSL 已在 `:404` 设为 OFF 且正则探测不受其控制），均不采用。`CMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY` 可绕过但该方案不改变归因、无需引入，仅作备选。

v0.2.4 的 `kernel/Cargo.lock` 解析到 boring-sys 5.6.1，因此本地 patch 副本为 `patches/boring-sys-5.6.1/`（改动位置相同），由 `kernel/.cargo/config.toml` 的 `[patch.crates-io]` 接入；构建必须在 `kernel/` 目录下执行（`npm run build:kernel` 已设置）。

## 复现命令（环境已就绪时）

```bash
npm run build:kernel
```

`scripts/build-kernel.mjs` 会自动设置：

- `RUSTUP_HOME=.toolchain/rustup`、`CARGO_HOME=.toolchain/cargo`、`RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu`，并把 `D:\msys64\mingw64\bin` 与 Git 的 `cmd` 目录放进 PATH（BoringSSL 的 git 打补丁流程需要 git；MinGW 的 `ld` 供 build script 链接）。
- `LIBCLANG_PATH` / `BORING_BSSL_SYSROOT` 优先指向 `.toolchain/ohos-native`（DevEco OHOS native SDK 的无空格镜像），并设置 `BINDGEN_EXTRA_CLANG_ARGS=--target=aarch64-linux-ohos --sysroot=<ohos-native>/sysroot -D__MUSL__`；否则 lwIP 的 bindgen 会因 `endian.h` 找不到而失败。
- `BORING_BSSL_RUST_CPPLIB=c++`（OHOS 无 `libstdc++`）。
- 默认 `--offline`（依赖已在 `.toolchain/cargo` 缓存中）；新增 crates 需要网络时加 `--online`（默认走 `http://127.0.0.1:7897`）。

内核 crate 位于 `kernel/`，通过 `kernel/.cargo/config.toml` 把 `boring-sys` 替换为 `patches/boring-sys-5.6.1`；不要修改被 gitignore 的 `.vendor/meow-rs/Cargo.toml`。

cargo config（`.toolchain/cargo/config.toml`）关键段：

```toml
[env]
CC_aarch64_unknown_linux_ohos = "E:\\CodeBase\\HMClash\\.toolchain\\aarch64-ohos-cc.bat"
CXX_aarch64_unknown_linux_ohos = "E:\\CodeBase\\HMClash\\.toolchain\\aarch64-ohos-cc.bat"

[target.aarch64-unknown-linux-ohos]
linker = "E:\\CodeBase\\HMClash\\.toolchain\\aarch64-ohos-clang.bat"
ar = "D:\\Program Files\\Huawei\\DevEco Studio\\sdk\\default\\openharmony\\native\\llvm\\bin\\llvm-ar.exe"
```

meow-rs 源码版本：`e82adf4b195a90fce43a7742de7eb059953a9744`（`github.com/meow-rs/meow-rs`）。

## 已实现的 patch

`patches/boring-sys-5.6.1/` 是 boring-sys 5.6.1 的本地副本，唯一改动在 `build/main.rs`：`cmake::Config::new` 后增加 `boringssl_cmake.define("BUILD_TESTING", "OFF")`。升级 boring-sys 时需按相同方式重新 patch，并同步 `kernel/Cargo.lock`。

## v0.2.4 内核构建与产物核对

```bash
npm run build:kernel   # Rust 内核静态库
npm run build:hap      # 缺失/过期时自动补建内核，链接后校验 HAP
npm run build:verify   # 独立核对：libhmclash_napi.so 含内核符号，HAP 含 .so
```

`kernel/` 的目标环境为 `aarch64-unknown-linux-ohos`（`target_env = "ohos"`）。OHOS 专属逻辑：安装 `SocketProtector`（回调 ArkTS `VpnConnection.protect(fd)`）与 bootstrap `HostResolver`（回调 `connection.getAddressesByName`），否则 meow-rs 按 fail-closed 拒绝创建出站 socket。NAPI `start` 在 async work 线程执行，避免阻塞 JS 线程导致 protect/resolve 回调无法返回。内核已启用 `ss` / `trojan` / `vless` / `vless-vision` / `vmess` 出站 feature；首次启用这些 feature 需要联网拉取新增 crates（`npm run build:kernel -- --online`），下载后离线可复现。TUN 只终止 TCP，UDP/DNS 转发尚未实现（v0.3）。
