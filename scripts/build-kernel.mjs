/**
 * 交叉编译 HMClash Rust 内核（静态库）到 OHOS aarch64。
 *
 * 复用工作区 `.toolchain/` 的 Rust 工具链与 DevEco 自带 OHOS NDK：
 *   node scripts/build-kernel.mjs
 * 产物：kernel/target/aarch64-unknown-linux-ohos/release/libhmclash_kernel.a
 *
 * 可用 DEVECO_HOME 覆盖 DevEco Studio 安装路径；CARGO_BIN 覆盖 cargo 路径。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const devecoHome = process.env.DEVECO_HOME || 'D:\\Program Files\\Huawei\\DevEco Studio';
const toolchain = path.join(root, '.toolchain');
// 优先使用工作区内无空格路径的 OHOS SDK 副本；bindgen/cmake 对带空格
// 的 sysroot 路径会拆参数，`.toolchain/ohos-native` 是它的稳定镜像。
const ndk = fs.existsSync(path.join(toolchain, 'ohos-native', 'sysroot'))
  ? path.join(toolchain, 'ohos-native')
  : path.join(devecoHome, 'sdk', 'default', 'openharmony', 'native');
const cargoHome = path.join(toolchain, 'cargo');
const cargoExe =
  process.env.CARGO_BIN ||
  (fs.existsSync(path.join(cargoHome, 'bin', 'cargo.exe'))
    ? path.join(cargoHome, 'bin', 'cargo.exe')
    : 'cargo');

const mingwBin = 'D:\\msys64\\mingw64\\bin';
const basePath = process.env.PATH || process.env.Path || '';
const env = {
  ...process.env,
  RUSTUP_HOME: process.env.RUSTUP_HOME || path.join(toolchain, 'rustup'),
  CARGO_HOME: process.env.CARGO_HOME || cargoHome,
  RUSTUP_TOOLCHAIN: process.env.RUSTUP_TOOLCHAIN || 'stable-x86_64-pc-windows-gnu',
  LIBCLANG_PATH: process.env.LIBCLANG_PATH || path.join(ndk, 'llvm', 'bin'),
  BORING_BSSL_SYSROOT: process.env.BORING_BSSL_SYSROOT || path.join(ndk, 'sysroot'),
  BORING_BSSL_RUST_CPPLIB: process.env.BORING_BSSL_RUST_CPPLIB || 'c++',
  BINDGEN_EXTRA_CLANG_ARGS:
    process.env.BINDGEN_EXTRA_CLANG_ARGS ||
    `--target=aarch64-linux-ohos --sysroot=${path.join(ndk, 'sysroot').replaceAll('\\', '/')} -D__MUSL__`,
};
const gitCmd = 'C:\\Program Files\\Git\\cmd';
const extraPath = [mingwBin, gitCmd].filter((dir) => fs.existsSync(dir));
env.PATH = [...extraPath, basePath].filter(Boolean).join(';');
delete env.Path;
// 代理仅为 crates/git 拉取兜底；离线缓存齐全时不会触发网络。
if (!env.HTTPS_PROXY) env.HTTPS_PROXY = 'http://127.0.0.1:7897';
if (!env.HTTP_PROXY) env.HTTP_PROXY = 'http://127.0.0.1:7897';

const rawArgs = process.argv.slice(2);
const online = rawArgs.includes('--online');
const extraArgs = rawArgs.filter((arg) => arg !== '--online');
const args = [
  'build',
  '--target',
  'aarch64-unknown-linux-ohos',
  '--release',
  '--locked',
  ...(online ? [] : ['--offline']),
  ...extraArgs,
];

console.log(`[kernel] ${cargoExe} ${args.join(' ')}`);
// cwd 必须在 kernel/ 下，这样 kernel/.cargo/config.toml 里的
// [patch.crates-io] 相对路径才按 kernel/ 工作区解析到 ../patches/。
const result = spawnSync(cargoExe, args, { cwd: path.join(root, 'kernel'), env, stdio: 'inherit' });
if (result.status !== 0) {
  if (result.error) console.error(`[kernel] ${result.error.message}`);
  process.exit(result.status === null ? 1 : result.status);
}

const lib = path.join(
  root,
  'kernel',
  'target',
  'aarch64-unknown-linux-ohos',
  'release',
  'libhmclash_kernel.a',
);
if (!fs.existsSync(lib)) {
  console.error(`[kernel] 缺少产物：${lib}`);
  process.exit(1);
}
const stat = fs.statSync(lib);
console.log(`[kernel] OK: ${path.relative(root, lib)} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
