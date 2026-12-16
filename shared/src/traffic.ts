/** 流量展示：累计值与按采样时间差计算的瞬时速率。 */
import { formatBytes } from './format';

export interface TrafficSample {
  readonly rxBytes: number;
  readonly txBytes: number;
  readonly at: number;
}

export interface TrafficRates {
  readonly rxBytesPerSecond: number;
  readonly txBytesPerSecond: number;
}

function positiveDelta(current: number, previous: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return 0;
  const delta = current - previous;
  return delta > 0 ? delta : 0;
}

/**
 * 由两次累计字节采样计算瞬时速率（字节/秒）。
 * 首次采样、时间差非正或累计值回退（计数器重置）时返回 0，不产生负值。
 */
export function computeTrafficRates(
  previous: TrafficSample | null,
  current: TrafficSample,
): TrafficRates {
  if (previous === null) return { rxBytesPerSecond: 0, txBytesPerSecond: 0 };
  const elapsedMs = current.at - previous.at;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { rxBytesPerSecond: 0, txBytesPerSecond: 0 };
  }
  const rxDelta = positiveDelta(current.rxBytes, previous.rxBytes);
  const txDelta = positiveDelta(current.txBytes, previous.txBytes);
  return {
    rxBytesPerSecond: Math.round((rxDelta * 1000) / elapsedMs),
    txBytesPerSecond: Math.round((txDelta * 1000) / elapsedMs),
  };
}

export function formatRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSecond)}/s`;
}

/** 目标识别来源展示文案；IP 始终标明 IP，不冒充网站。 */
export function hostSourceLabel(source: string): string {
  if (source === 'sni') return 'SNI';
  if (source === 'http_host') return 'HTTP Host';
  if (source === 'dns') return 'DNS';
  if (source === 'ip') return 'IP';
  return '未知来源';
}

export function trafficCategoryLabel(category: string): string {
  if (category === 'proxy') return '代理';
  if (category === 'direct') return '直连';
  if (category === 'blocked') return '拒绝 / blocked';
  if (category === 'reject') return '拒绝';
  return category;
}
