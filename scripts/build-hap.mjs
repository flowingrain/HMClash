/**
 * 用 DevEco 自带的 Node + JBR 调 hvigorw 构建 HAP。
 *
 * 复用 AudioKing 的构建入口：`hap-sign-tool.jar` 在 PATH 上的 JDK 21 下会因
 * `Invalid CEN header` 导致 SignHap 失败；把 DevEco 的 JBR 与 tools/node 放到
 * PATH 最前面后签名正常。
 *
 * 用法：
 *   node scripts/build-hap.mjs            # assembleHap
 *   node scripts/build-hap.mjs clean      # clean
 *
 * 可用 DEVECO_HOME 覆盖默认安装路径。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const devecoHome = process.env.DEVECO_HOME || 'D:\\Program Files\\Huawei\\DevEco Studio';
const hvigorJs = path.join(devecoHome, 'tools', 'hvigor', 'bin', 'hvigorw.js');
const jbrBin = path.join(devecoHome, 'jbr', 'bin');
const nodeBin = path.join(devecoHome, 'tools', 'node');
const nodeExe = path.join(nodeBin, 'node.exe');

for (const required of [hvigorJs, nodeExe, path.join(jbrBin, 'java.exe')]) {
  if (!fs.existsSync(required)) {
    console.error(`[build] DevEco 组件缺失：${required}`);
    console.error('[build] 请设置 DEVECO_HOME 指向 DevEco Studio 安装目录。');
    process.exit(1);
  }
}

const root = process.cwd();
const kernelLib = path.join(
  root,
  'kernel',
  'target',
  'aarch64-unknown-linux-ohos',
  'release',
  'libhmclash_kernel.a',
);
const kernelInputs = [
  'kernel/Cargo.toml',
  'kernel/Cargo.lock',
  'kernel/src/lib.rs',
  'patches/boring-sys-5.6.1/build/main.rs',
].map((relative) => path.join(root, relative));
const kernelLibMtime = fs.existsSync(kernelLib) ? fs.statSync(kernelLib).mtimeMs : 0;
const kernelStale = kernelInputs.some((input) => {
  return fs.existsSync(input) && fs.statSync(input).mtimeMs > kernelLibMtime;
});
if (kernelStale) {
  console.log('[build] kernel static library missing or stale, rebuilding');
  const kernelBuild = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-kernel.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
  if (kernelBuild.status !== 0) {
    process.exit(kernelBuild.status === null ? 1 : kernelBuild.status);
  }
}

const args = process.argv.slice(2);
const task = args.length > 0 ? args : ['assembleHap'];
const hvigorArgs = [...task, '--no-daemon'];
const env = { ...process.env, PATH: `${jbrBin};${nodeBin};${process.env.PATH}` };

// 新克隆的仓库没有 GeoIP/GeoSite 二进制产物；构建前尝试自动补齐，失败时降级继续。
const geodataDir = path.join(root, 'entry', 'src', 'main', 'resources', 'rawfile');
const geodataFiles = ['Country.mmdb', 'geosite.dat', 'geodata-manifest.json'];
if (!args.includes('clean')) {
  const missing = geodataFiles.filter((name) => {
    const file = path.join(geodataDir, name);
    return !fs.existsSync(file) || fs.statSync(file).size === 0;
  });
  if (missing.length > 0) {
    if (process.env.HMCLASH_SKIP_GEODATA_FETCH === '1') {
      console.warn(`[build] Geo 资源缺失（${missing.join(', ')}），已按 HMCLASH_SKIP_GEODATA_FETCH=1 跳过自动下载`);
    } else {
      console.log(`[build] Geo 资源缺失（${missing.join(', ')}），尝试自动下载：npm run fetch:geodata`);
      const fetched = spawnSync(process.execPath, [path.join(root, 'scripts', 'fetch-geodata.mjs')], {
        cwd: root,
        stdio: 'inherit',
      });
      if (fetched.status !== 0) {
        console.warn('[build] Geo 资源自动下载失败，继续构建；应用将跳过缺失的 GEOIP/GEOSITE 规则');
      }
    }
  }
}

/** 收集参与 HAP 的 ArkTS/TS 源码，用于识别陈旧产物。 */
function collectSources(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'oh_modules', 'build', '.cxx', '.git'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectSources(full, out);
    else if (/\.(ets|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** HAP 比任一源码旧即视为陈旧；hvigor 增量缓存曾在新代码未入包时仍报成功。 */
function hapIsStale() {
  const hap = path.join(root, 'entry', 'build', 'default', 'outputs', 'default', 'entry-default-unsigned.hap');
  if (!fs.existsSync(hap)) return false;
  const hapMtime = fs.statSync(hap).mtimeMs;
  const dirs = ['entry/src', 'features', 'core', 'shared', 'storage'];
  const sources = dirs.flatMap((d) => collectSources(path.join(root, d)));
  const newer = sources.filter((file) => fs.statSync(file).mtimeMs > hapMtime);
  if (newer.length > 0) {
    console.log(`[build] HAP 比 ${newer.length} 个源码文件旧，判定为陈旧产物`);
    return true;
  }
  return false;
}

function runHvigor() {
  console.log(`[build] ${task.join(' ')}`);
  return spawnSync(nodeExe, [hvigorJs, ...hvigorArgs], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
}

let result = runHvigor();
if (result.status === 0 && !args.includes('clean') && hapIsStale()) {
  console.log('[build] 检测到 hvigor 增量缓存产出陈旧 HAP，执行 clean 后重建一次');
  const clean = spawnSync(nodeExe, [hvigorJs, 'clean', '--no-daemon'], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  if (clean.status === 0) result = runHvigor();
}

if (result.status === null || result.status !== 0) {
  process.exit(result.status === null ? 1 : result.status);
}

const verify = spawnSync(process.execPath, [path.join(root, 'scripts', 'verify-native.mjs')], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(verify.status === null ? 1 : verify.status);
