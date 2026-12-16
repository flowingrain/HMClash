import { BusinessError } from '@kit.BasicServicesKit';
import { connection } from '@kit.NetworkKit';
import { DEFAULT_DELAY_TEST_URL, parseDelayResults, type DelayOutcome } from '@hmclash/shared';
import {
  probeDelays as nativeProbeDelays,
  resolveDone as nativeResolveDone,
  type DelayTestResult,
} from 'libhmclash_napi.so';

/**
 * 离线节点测速：在 VPN 未连接时由 UI 进程直接构建配置并探测节点延迟。
 * 探测使用原生 meow-rs 的同一套 probe_and_record 逻辑，结果为五态可区分的数据。
 */
export async function probeNodeDelays(
  config: string,
  names: string[],
  timeoutMs: number,
): Promise<Record<string, DelayOutcome>> {
  const result: DelayTestResult = await nativeProbeDelays(
    config,
    JSON.stringify(names),
    DEFAULT_DELAY_TEST_URL,
    timeoutMs,
    {
      resolve: (host: string, ticket: number): void => {
        connection.getAddressesByName(host).then((addresses: connection.NetAddress[]) => {
          const ips: string[] = [];
          for (const item of addresses) {
            if (typeof item.address === 'string' && item.address.length > 0) {
              ips.push(item.address);
            }
          }
          const ok = ips.length > 0;
          nativeResolveDone(ticket, ok, ips.join(','), ok ? '' : 'no address');
        }, (error: BusinessError) => {
          nativeResolveDone(ticket, false, '', error.message ?? 'resolve failed');
        });
      },
    },
  );
  if (!result.ok || result.results === undefined) {
    throw new Error(`测速失败：${result.code ?? 'UNKNOWN'} ${result.message ?? ''}`);
  }
  return parseDelayResults(result.results, names);
}
