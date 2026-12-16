/** 有界日志账本：敏感信息脱敏、按会话去重、容量上限与保留期。 */
import type { KernelLogEntry } from './traffic';

export interface LedgerLogEntry extends KernelLogEntry {
  /** 日志所属内核会话；持久化后用于跨会话去重与排序。 */
  readonly sessionId?: string;
}

export const LOG_CAPACITY = 500;
export const LOG_RETENTION_DAYS = 7;

const SECRET_PATTERNS: readonly RegExp[] = [
  /(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi,
  /(password|passwd|pwd|uuid|token|secret|authorization)(\s*[:=]\s*)([^\s,;]+)/gi,
  /(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi,
];

export function redactLogText(text: string): string {
  let result = text;
  result = result.replace(SECRET_PATTERNS[0], (_whole, scheme: string) => `${scheme} ***`);
  result = result.replace(SECRET_PATTERNS[1], (_whole, key: string, sep: string) =>
    `${key}${sep}***`,
  );
  result = result.replace(SECRET_PATTERNS[2], (_whole, scheme: string) => `${scheme}***@`);
  return result;
}

export function sanitizeLogEntry(entry: KernelLogEntry, sessionId?: string): LedgerLogEntry {
  const clean: LedgerLogEntry = {
    seq: Number.isFinite(entry.seq) ? Math.trunc(entry.seq) : 0,
    at: Number.isFinite(entry.at) ? Math.trunc(entry.at) : 0,
    level: entry.level,
    target: redactLogText(entry.target),
    message: redactLogText(entry.message),
    ...(sessionId !== undefined ? { sessionId } : {}),
  };
  return clean;
}

function entryKey(entry: LedgerLogEntry): string {
  return `${entry.sessionId ?? ''}\u0000${entry.seq}\u0000${entry.at}\u0000${entry.message}`;
}

/** 合并并脱敏日志，去重后保留最近 `capacity` 条；输入顺序不保证时按时间/序号排序。 */
export function mergeLedgerLogs(
  existing: readonly LedgerLogEntry[],
  incoming: readonly LedgerLogEntry[],
  capacity: number = LOG_CAPACITY,
): LedgerLogEntry[] {
  const seen = new Set<string>();
  const merged: LedgerLogEntry[] = [];
  for (const entry of existing) {
    const clean = sanitizeLogEntry(entry, entry.sessionId);
    const key = entryKey(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(clean);
  }
  for (const entry of incoming) {
    const clean = sanitizeLogEntry(entry, entry.sessionId);
    const key = entryKey(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(clean);
  }
  merged.sort((a, b) => (a.at === b.at ? a.seq - b.seq : a.at - b.at));
  const limit = Number.isFinite(capacity) && capacity > 0 ? Math.trunc(capacity) : LOG_CAPACITY;
  return merged.slice(-limit);
}

export function pruneLedgerLogs(
  entries: readonly LedgerLogEntry[],
  now: number,
  retentionDays: number = LOG_RETENTION_DAYS,
): LedgerLogEntry[] {
  const days = Number.isFinite(retentionDays) && retentionDays > 0 ? retentionDays : LOG_RETENTION_DAYS;
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  const kept: LedgerLogEntry[] = [];
  for (const entry of entries) {
    if (entry.at >= cutoff) kept.push(entry);
  }
  return kept;
}

export function formatLogsForExport(entries: readonly LedgerLogEntry[]): string {
  return entries
    .map((entry) => {
      const time = entry.at > 0 ? new Date(entry.at).toISOString() : '-';
      const session = entry.sessionId !== undefined && entry.sessionId.length > 0
        ? ` [${entry.sessionId}]`
        : '';
      return `${time}${session} ${entry.level.toUpperCase()} ${entry.target}: ${entry.message}`;
    })
    .join('\n');
}
