/**
 * 获取并校验 GeoIP / GeoSite 资源到 entry/src/main/resources/rawfile（产物不入 Git）。
 * 用法：node scripts/fetch-geodata.mjs [--dir <输出目录>] [--offline <已有文件目录>]
 *
 * 下载后校验最小格式标志与 gzip/zip 响应拒绝，并生成 geodata-manifest.json，
 * 记录 size 与 FNV-1a 供应用安装时校验；sha256 记录在日志中便于构建发布核对。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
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

async function obtain(entry, offlineDir) {
  const local = path.join(offlineDir || '.', entry.file);
  if (offlineDir && fs.existsSync(local)) return fs.readFileSync(local);
  const existing = path.join(process.cwd(), 'entry', 'src', 'main', 'resources', 'rawfile', entry.file);
  if (offlineDir && fs.existsSync(existing)) return fs.readFileSync(existing);
  const response = await fetch(entry.url, { headers: { 'User-Agent': 'hmclash-build/1.0' } });
  if (!response.ok) throw new Error(`下载失败 ${entry.file}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const { outDir, offlineDir } = parseArgs(process.argv.slice(2));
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
