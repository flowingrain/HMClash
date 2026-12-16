/**
 * 获取并校验 GeoIP / GeoSite 资源到 entry/src/main/resources/rawfile（产物不入 Git）。
 * 用法：node scripts/fetch-geodata.mjs [--dir <输出目录>] [--offline <已有文件目录>]
 *
 * 下载后校验最小格式标志与 gzip/zip 响应拒绝，并生成 geodata-manifest.json，
 * 记录 size 与 FNV-1a 供应用安装时校验；sha256 记录在日志中便于构建发布核对。
 */
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import * as http from 'node:http';
import path from 'node:path';

const SOURCES = [
  {
    file: 'Country.mmdb',
    kind: 'mmdb',
    url: 'https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geoip.metadb',
  },
  {
    file: 'geosite.dat',
    kind: 'geosite',
    url: 'https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geosite.dat',
  },
];

function fnv1aHex(bytes) {
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function looksLikeMmdb(bytes) {
  if (bytes.length < 1024) return false;
  const marker = Buffer.from([0xab, 0xcd, 0xef]);
  return bytes.indexOf(marker) >= 0;
}

function looksLikeGeosite(bytes) {
  if (bytes.length < 32) return false;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return true; // gzip
  if (bytes.slice(0, 4).equals(Buffer.from('PK\u0003\u0004'))) return false; // zip/html 类错误响应
  if (bytes.slice(0, 15).toString('utf8').toLowerCase().includes('<!doctype')) return false;
  return true;
}

function validate(kind, bytes) {
  if (bytes.length === 0) return '资源为空';
  if (kind === 'mmdb' && !looksLikeMmdb(bytes)) return '不是有效的 MaxMind DB';
  if (kind === 'geosite' && !looksLikeGeosite(bytes)) return '不是有效的 GeoSite 数据';
  return '';
}

function parseArgs(argv) {
  let outDir = path.join(process.cwd(), 'entry', 'src', 'main', 'resources', 'rawfile');
  let offlineDir = '';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dir' && argv[i + 1]) outDir = path.resolve(argv[++i]);
    if (argv[i] === '--offline' && argv[i + 1]) offlineDir = path.resolve(argv[++i]);
  }
  return { outDir, offlineDir };
}

function detectWindowsSystemProxy() {
  if (process.platform !== 'win32') return '';
  try {
    const output = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', windowsHide: true },
    );
    if (!/ProxyEnable\s+REG_DWORD\s+0x1/i.test(output)) return '';
    const match = output.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
    if (!match) return '';
    const raw = match[1].trim();
    if (raw.includes('=')) {
      const entries = raw.split(';');
      for (const entry of entries) {
        const lower = entry.toLowerCase();
        if (lower.startsWith('https=')) return `http://${entry.slice(6)}`;
      }
      for (const entry of entries) {
        if (entry.toLowerCase().startsWith('http=')) return `http://${entry.slice(5)}`;
      }
      return '';
    }
    return raw.startsWith('http://') || raw.startsWith('https://') ? raw : `http://${raw}`;
  } catch {
    return '';
  }
}

function configureProxy() {
  if (typeof http.setGlobalProxyFromEnv !== 'function') return;
  const hasEnvProxy = Boolean(
    process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY ||
    process.env.https_proxy || process.env.http_proxy || process.env.all_proxy,
  );
  if (hasEnvProxy) {
    http.setGlobalProxyFromEnv();
    return;
  }
  const systemProxy = detectWindowsSystemProxy();
  if (systemProxy.length === 0) return;
  process.env.HTTPS_PROXY = systemProxy;
  process.env.HTTP_PROXY = systemProxy;
  http.setGlobalProxyFromEnv();
  console.log('[geodata] 检测到本机系统代理，下载将通过代理进行');
}

function describeError(error) {
  if (error instanceof Error) {
    const cause = error.cause;
    if (cause instanceof Error) return `${error.message}（${cause.message}）`;
    return error.message;
  }
  return String(error);
}

async function download(entry) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch(entry.url, {
        headers: { 'User-Agent': 'hmclash-build/1.0' },
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < 2) {
        console.warn(`[geodata] ${entry.file} 下载失败（第 ${attempt} 次）：${describeError(error)}，重试...`);
      }
    }
  }
  throw lastError;
}

async function obtain(entry, offlineDir) {
  const local = path.join(offlineDir || '.', entry.file);
  if (offlineDir && fs.existsSync(local)) return fs.readFileSync(local);
  const existing = path.join(process.cwd(), 'entry', 'src', 'main', 'resources', 'rawfile', entry.file);
  if (offlineDir && fs.existsSync(existing)) return fs.readFileSync(existing);
  return download(entry);
}

const { outDir, offlineDir } = parseArgs(process.argv.slice(2));
try {
  configureProxy();
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = { version: new Date().toISOString(), files: {} };
  for (const entry of SOURCES) {
    const bytes = await obtain(entry, offlineDir);
    const error = validate(entry.kind, bytes);
    if (error) throw new Error(`${entry.file} 无效：${error}`);
    const target = path.join(outDir, entry.file);
    fs.writeFileSync(target, bytes);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    manifest.files[entry.file] = { size: bytes.length, fnv1a: fnv1aHex(bytes), sha256 };
    console.log(`[geodata] ${entry.file}: ${bytes.length} bytes fnv1a=${manifest.files[entry.file].fnv1a} sha256=${sha256}`);
  }
  fs.writeFileSync(path.join(outDir, 'geodata-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`[geodata] manifest: ${path.join(outDir, 'geodata-manifest.json')}`);
} catch (error) {
  console.error(`[geodata] 获取失败：${describeError(error)}`);
  console.error(`[geodata] 可稍后重试 npm run fetch:geodata，或手动下载数据文件放入 ${outDir}`);
  process.exitCode = 1;
}
