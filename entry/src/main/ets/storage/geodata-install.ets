import { common } from '@kit.AbilityKit';
import fileIo from '@ohos.file.fs';
import { describeError, logInfo, logWarn } from '@hmclash/shared';
import { kernelBridge } from '../native/kernel-bridge';

const RAWFILE_NAME = 'Country.mmdb';

/**
 * 把内置 GeoIP 数据库复制到应用可写的 meow 资源目录，并告诉内核使用该目录。
 * 返回可用的 Country.mmdb 绝对路径；失败时返回空字符串。
 * 必须在任何配置加载（连接、离线测速）之前调用，且 UI / :vpn 两个进程都要调用。
 */
export function installGeodata(context: common.Context): string {
  try {
    const home = `${context.filesDir}/meow`;
    fileIo.mkdirSync(home, true);
    const target = `${home}/${RAWFILE_NAME}`;
    let exists = false;
    try {
      exists = fileIo.accessSync(target);
    } catch (error) {
      exists = false;
    }
    if (!exists) {
      const bytes = context.resourceManager.getRawFileContentSync(RAWFILE_NAME);
      const file = fileIo.openSync(
        target,
        fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC,
      );
      const payload = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      );
      fileIo.writeSync(file.fd, payload);
      fileIo.closeSync(file.fd);
      logInfo(`已安装 GeoIP 数据库：${target}`);
    }
    kernelBridge().setHomeDir(home);
    return target;
  } catch (error) {
    logWarn(`安装 GeoIP 数据库失败：${describeError(error)}`);
    return '';
  }
}
