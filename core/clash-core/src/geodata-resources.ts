/** GeoIP/GeoSite 资源文件名、完整性校验与安装回退决策（纯 TS）。 */

export type GeodataKind = 'mmdb' | 'geosite';

export interface GeodataExpected {
  readonly size: number;
  readonly fnv1a: string;
}

export interface GeodataManifest {
  readonly version?: string;
  readonly files: Readonly<Record<string, GeodataExpected>>;
}

export interface GeodataValidation {
  readonly ok: boolean;
  readonly reason: string;
}

export interface GeodataInstallDecision {
  readonly useCandidate: boolean;
  readonly reason: string;
}

const MMDB_MARKER = [0xab, 0xcd, 0xef];
const MAX_STATIC_SIZE = 64 * 1024 * 1024;

/** 轻量 FNV-1a 32 位校验（与构建脚本写入的 manifest 对齐）。 */
export function fnv1aHex(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function looksLikeMmdb(bytes: Uint8Array): boolean {
  if (bytes.length < 1024) return false;
  for (let i = 0; i <= bytes.length - MMDB_MARKER.length; i += 1) {
    if (
      bytes[i] === MMDB_MARKER[0] &&
      bytes[i + 1] === MMDB_MARKER[1] &&
      bytes[i + 2] === MMDB_MARKER[2]
    ) {
      return true;
    }
  }
  return false;
}

function looksLikeGeosite(bytes: Uint8Array): boolean {
  if (bytes.length < 32) return false;
  // geosite.dat 是 protobuf 列表，不接受明显文本/HTML 响应。
  const head = bytes.slice(0, 64);
  let printable = 0;
  for (let i = 0; i < head.length; i += 1) {
    if (head[i] >= 0x20 && head[i] <= 0x7e) printable += 1;
  }
  return printable < head.length * 0.9;
}

/** 校验资源字节：格式标志 + 可选 manifest 的大小/FNV 校验。 */
export function validateGeodataAsset(
  kind: GeodataKind,
  bytes: Uint8Array,
  expected?: GeodataExpected,
): GeodataValidation {
  if (bytes.length === 0) return { ok: false, reason: '资源为空' };
  if (bytes.length > MAX_STATIC_SIZE) return { ok: false, reason: '资源体积异常' };
  if (kind === 'mmdb' && !looksLikeMmdb(bytes)) {
    return { ok: false, reason: '不是有效的 MaxMind DB' };
  }
  if (kind === 'geosite' && !looksLikeGeosite(bytes)) {
    return { ok: false, reason: '不是有效的 GeoSite 数据' };
  }
  if (expected !== undefined) {
    if (bytes.length !== expected.size) {
      return { ok: false, reason: `大小不匹配：期望 ${expected.size}，实际 ${bytes.length}` };
    }
    if (fnv1aHex(bytes) !== expected.fnv1a.toLowerCase()) {
      return { ok: false, reason: '校验和不匹配' };
    }
  }
  return { ok: true, reason: '' };
}

/** 新资源有效才替换，否则保留既有可用资源；两者都无效则标记缺失等待降级。 */
export function decideGeodataInstall(
  candidate: GeodataValidation,
  hasExistingValid: boolean,
): GeodataInstallDecision {
  if (candidate.ok) return { useCandidate: true, reason: '' };
  if (hasExistingValid) {
    return { useCandidate: false, reason: `新资源无效（${candidate.reason}），保留已有资源` };
  }
  return { useCandidate: false, reason: `资源缺失或无效（${candidate.reason}），降级跳过对应规则` };
}

export function geodataFileName(kind: GeodataKind): string {
  return kind === 'mmdb' ? 'Country.mmdb' : 'geosite.dat';
}

/** 解析构建产物 manifest；非法内容返回 null（此时仅做格式校验）。 */
export function parseGeodataManifest(text: string): GeodataManifest | null {
  try {
    const parsed = JSON.parse(text) as { version?: unknown; files?: unknown };
    if (parsed === null || typeof parsed !== 'object' || parsed.files === null) return null;
    const rawFiles = parsed.files as Record<string, unknown>;
    const files: Record<string, GeodataExpected> = {};
    for (const name of Object.keys(rawFiles)) {
      const entry = rawFiles[name] as { size?: unknown; fnv1a?: unknown };
      if (
        entry === null ||
        typeof entry !== 'object' ||
        typeof entry.size !== 'number' ||
        typeof entry.fnv1a !== 'string' ||
        !Number.isFinite(entry.size) ||
        entry.size <= 0
      ) {
        return null;
      }
      files[name] = { size: entry.size, fnv1a: entry.fnv1a };
    }
    return {
      version: typeof parsed.version === 'string' ? parsed.version : undefined,
      files,
    };
  } catch {
    return null;
  }
}

export function expectedForKind(
  manifest: GeodataManifest | null,
  kind: GeodataKind,
): GeodataExpected | undefined {
  return manifest === null ? undefined : manifest.files[geodataFileName(kind)];
}
