import { common } from '@kit.AbilityKit';
import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import {
  decideGeodataInstall,
  expectedForKind,
  geodataFileName,
  parseGeodataManifest,
  validateGeodataAsset,
  type GeodataKind,
  type GeodataManifest,
  type GeodataValidation,
} from '@hmclash/clash-core';
import { describeError, logInfo, logWarn } from '@hmclash/shared';
import { kernelBridge } from '../native/kernel-bridge';

export interface GeodataInstallState {
  readonly mmdbPath: string;
  readonly mmdbAvailable: boolean;
  readonly geositeAvailable: boolean;
}

interface InstallResult {
  readonly available: boolean;
  readonly path: string;
}

function readRaw(context: common.Context, name: string): Uint8Array | null {
  try {
    const bytes = context.resourceManager.getRawFileContentSync(name);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } catch {
    return null;
  }
}

function readFileIfExists(path: string): Uint8Array | null {
  try {
    if (!fileIo.accessSync(path)) return null;
    const file = fileIo.openSync(path, fileIo.OpenMode.READ_ONLY);
    try {
      const stat = fileIo.statSync(file.fd);
      if (stat.size <= 0) return null;
      const buffer = new ArrayBuffer(stat.size);
      fileIo.readSync(file.fd, buffer);
      return new Uint8Array(buffer);
    } finally {
      fileIo.closeSync(file);
    }
  } catch {
    return null;
  }
}

function writeAtomic(path: string, bytes: Uint8Array): void {
  const tmp = `${path}.tmp`;
  const file = fileIo.openSync(
    tmp,
    fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC,
  );
  try {
    const payload = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    fileIo.writeSync(file.fd, payload);
  } finally {
    fileIo.closeSync(file);
  }
  try {
    fileIo.renameSync(tmp, path);
  } catch (error) {
    try {
      fileIo.unlinkSync(tmp);
    } catch {
      // 清理临时文件失败不覆盖原始错误。
    }
    throw new Error(describeError(error));
  }
}

function installOne(
  context: common.Context,
  home: string,
  kind: GeodataKind,
  manifest: GeodataManifest | null,
): InstallResult {
  const name = geodataFileName(kind);
  const path = `${home}/${name}`;
  const expected = expectedForKind(manifest, kind);
  const existingBytes = readFileIfExists(path);
  const existingValid =
    existingBytes !== null && validateGeodataAsset(kind, existingBytes).ok;
  const candidateBytes = readRaw(context, name);
  let candidateValidation: GeodataValidation;
  if (candidateBytes === null) {
    candidateValidation = { ok: false, reason: 'rawfile 中未提供资源' };
  } else {
    candidateValidation = validateGeodataAsset(kind, candidateBytes, expected);
  }
  const decision = decideGeodataInstall(candidateValidation, existingValid);
  if (decision.useCandidate && candidateBytes !== null) {
    try {
      writeAtomic(path, candidateBytes);
      logInfo(`已安装地理资源：${path}`);
      const installed: InstallResult = { available: true, path };
      return installed;
    } catch (error) {
      const reason = `写入 ${name} 失败：${describeError(error)}`;
      logWarn(reason);
      const kept: InstallResult = { available: existingValid, path };
      return kept;
    }
  }
  if (decision.reason.length > 0) logWarn(`${name}: ${decision.reason}`);
  const fallback: InstallResult = { available: existingValid, path };
  return fallback;
}

/**
 * 统一安装 GeoIP/GeoSite 资源：校验后原子替换，失败保留已有可用文件；
 * 必须返回两个资源的可用状态，供配置降级只跳过真正缺失的类型。
 */
export function installGeodata(context: common.Context): GeodataInstallState {
  try {
    const home = `${context.filesDir}/meow`;
    let homeExists = false;
    try {
      homeExists = fileIo.accessSync(home);
    } catch {
      homeExists = false;
    }
    if (!homeExists) {
      try {
        fileIo.mkdirSync(home, true);
      } catch (error) {
        // 目录可能已被其它进程（:vpn / workScheduler）创建；确认存在后继续。
        let nowExists = false;
        try {
          nowExists = fileIo.accessSync(home);
        } catch {
          nowExists = false;
        }
        if (!nowExists) throw new Error(describeError(error));
      }
    }
    const manifestText = readRaw(context, 'geodata-manifest.json');
    let manifest: GeodataManifest | null = null;
    if (manifestText !== null) {
      const text = util.TextDecoder.create('utf-8').decodeToString(manifestText);
      manifest = parseGeodataManifest(text);
    }
    const mmdb = installOne(context, home, 'mmdb', manifest);
    const geosite = installOne(context, home, 'geosite', manifest);
    kernelBridge().setHomeDir(home);
    return {
      mmdbPath: mmdb.available ? mmdb.path : '',
      mmdbAvailable: mmdb.available,
      geositeAvailable: geosite.available,
    };
  } catch (error) {
    logWarn(`安装地理资源失败：${describeError(error)}`);
    return { mmdbPath: '', mmdbAvailable: false, geositeAvailable: false };
  }
}
