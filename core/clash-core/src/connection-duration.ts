/** 连接持续时间：以内核记录的开始/结束时间为依据，不伪造缺失的关闭时间。 */

export interface ConnectionTimes {
  readonly closed: boolean;
  readonly start: string;
  readonly end: string;
}

/** 解析内核 RFC3339 时间字符串；非法或空字符串返回 null。 */
export function parseConnectionTime(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

/**
 * 已关闭连接：End - Start；活动连接：now - Start；
 * 关闭但缺少/非法结束时间或结束早于开始时间时返回 null（不伪造精确关闭时间）。
 */
export function connectionDurationMs(
  record: ConnectionTimes,
  now: number = Date.now(),
): number | null {
  const started = parseConnectionTime(record.start);
  if (started === null) return null;
  if (record.closed) {
    const ended = parseConnectionTime(record.end);
    if (ended === null || ended < started) return null;
    return ended - started;
  }
  const current = Number.isFinite(now) ? now : Date.now();
  if (current < started) return null;
  return current - started;
}
