import { describe, expect, it } from 'vitest';
import {
  formatLogsForExport,
  mergeLedgerLogs,
  pruneLedgerLogs,
  redactLogText,
  sanitizeLogEntry,
} from '../src/log-ledger';

describe('有界日志账本', () => {
  it('redacts secrets in messages, targets and URLs', () => {
    expect(redactLogText('password=hunter2 token: abc123')).not.toContain('hunter2');
    expect(redactLogText('password=hunter2 token: abc123')).not.toContain('abc123');
    expect(redactLogText('https://user:pass@example.com/path')).toBe('https://***@example.com/path');
    const entry = sanitizeLogEntry(
      { seq: 1, at: 100, level: 'warn', target: 'auth token=x', message: 'Authorization: Bearer secret' },
      's1',
    );
    expect(entry.message).not.toContain('secret');
    expect(entry.target).not.toContain('token=x');
    expect(entry.sessionId).toBe('s1');
  });

  it('deduplicates across sessions and keeps only newest capacity entries', () => {
    const existing = [
      { seq: 1, at: 10, level: 'info', target: 'a', message: 'a1', sessionId: 's1' },
      { seq: 2, at: 20, level: 'info', target: 'a', message: 'a2', sessionId: 's1' },
    ];
    const incoming = [
      { seq: 1, at: 10, level: 'info', target: 'a', message: 'a1', sessionId: 's1' },
      { seq: 1, at: 30, level: 'info', target: 'a', message: 's2 first', sessionId: 's2' },
      { seq: 2, at: 40, level: 'info', target: 'a', message: 's2 second', sessionId: 's2' },
    ];
    const merged = mergeLedgerLogs(existing, incoming, 3);
    expect(merged).toHaveLength(3);
    expect(merged.map((entry) => entry.message)).toEqual(['a2', 's2 first', 's2 second']);
    expect(mergeLedgerLogs(merged, incoming, 3)).toEqual(merged);
  });

  it('prunes by retention days and formats export text', () => {
    const now = 10 * 24 * 60 * 60 * 1000;
    const entries = [
      { seq: 1, at: now - 9 * 24 * 60 * 60 * 1000, level: 'info', target: 'a', message: 'old' },
      { seq: 2, at: now - 1 * 24 * 60 * 60 * 1000, level: 'warn', target: 'b', message: 'new' },
    ];
    const kept = pruneLedgerLogs(entries, now, 7);
    expect(kept.map((entry) => entry.message)).toEqual(['new']);
    expect(formatLogsForExport(kept)).toContain('WARN b: new');
    expect(formatLogsForExport(kept)).not.toContain('old');
  });
});
