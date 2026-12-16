import { describe, expect, it } from 'vitest';
import { parseTrafficCollection } from '../src/traffic';

function record(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: 'sess-1',
    connectionId: `c-${Math.random().toString(36).slice(2)}`,
    cursor: 1,
    closed: false,
    network: 'tcp',
    authority: 'example.com:443',
    host: 'example.com',
    hostSource: 'sni',
    dstIp: '93.184.216.34',
    dstPort: 443,
    leaf: 'hk',
    action: 'proxy',
    blocked: false,
    rule: 'DOMAIN-SUFFIX',
    rulePayload: 'example.com',
    chains: ['hk', 'PROXY'],
    start: '2026-12-16T00:00:00Z',
    end: '',
    upload: 100,
    download: 200,
    notes: [],
    ...overrides,
  };
}

describe('parseTrafficCollection', () => {
  it('parses counters, outflow classification, target and host source', () => {
    const snapshot = parseTrafficCollection(
      JSON.stringify({
        sessionId: 'sess-1',
        cursor: 3,
        records: [
          record({ cursor: 1 }),
          record({
            connectionId: 'c-direct',
            cursor: 2,
            host: '',
            hostSource: 'ip',
            authority: '9.9.9.9:53',
            dstIp: '9.9.9.9',
            leaf: 'DIRECT',
            action: 'direct',
          }),
          record({
            connectionId: 'c-reject',
            cursor: 3,
            closed: true,
            leaf: 'REJECT',
            action: 'reject',
            blocked: true,
            upload: 64,
            download: 0,
          }),
        ],
      }),
    );
    expect(snapshot.sessionId).toBe('sess-1');
    expect(snapshot.cursor).toBe(3);
    expect(snapshot.records).toHaveLength(3);
    expect(snapshot.records[0].upload).toBe(100);
    expect(snapshot.records[0].download).toBe(200);
    expect(snapshot.records[0].hostSource).toBe('sni');
    expect(snapshot.records[1].action).toBe('direct');
    expect(snapshot.records[1].hostSource).toBe('ip');
    expect(snapshot.records[2].action).toBe('reject');
    expect(snapshot.records[2].blocked).toBe(true);
    expect(snapshot.records[2].closed).toBe(true);
  });

  it('keeps more than 50/256 records without truncating parsed output', () => {
    const records: Record<string, unknown>[] = [];
    for (let i = 1; i <= 320; i += 1) {
      records.push(record({ connectionId: `c-${i}`, cursor: i, closed: true }));
    }
    const snapshot = parseTrafficCollection(
      JSON.stringify({ sessionId: 'sess-big', cursor: 320, records }),
    );
    expect(snapshot.records).toHaveLength(320);
    expect(snapshot.records[319].connectionId).toBe('c-320');
  });

  it('parses per-connection notes and kernel tracing logs', () => {
    const snapshot = parseTrafficCollection(
      JSON.stringify({
        sessionId: 'sess-1',
        cursor: 1,
        logs: {
          seq: 2,
          entries: [
            {
              seq: 1,
              at: 1000,
              level: 'WARN',
              target: 'hmclash_kernel',
              message: 'tun udp 10.23.0.2:51200 -> 223.5.5.5:53: dial via hk failed: udp disabled',
            },
          ],
        },
        records: [
          record({
            notes: [
              { time: '2026-12-16T00:00:00Z', kind: 'dns', text: 'youtube.com → 142.250.0.1' },
              { time: '2026-12-16T00:00:01Z', kind: 'dial', text: 'udp dial failed' },
            ],
          }),
        ],
      }),
    );
    expect(snapshot.logs[0].level).toBe('WARN');
    expect(snapshot.logs[0].message).toContain('udp disabled');
    expect(snapshot.records[0].notes).toHaveLength(2);
    expect(snapshot.records[0].notes[1].kind).toBe('dial');
  });

  it('drops malformed records instead of inventing data and rejects bad top-level payloads', () => {
    const snapshot = parseTrafficCollection(
      JSON.stringify({
        sessionId: 'sess-1',
        cursor: 1,
        records: [{ connectionId: '', action: 'proxy' }, { connectionId: 'bad-action', action: 'x' }],
      }),
    );
    expect(snapshot.records).toEqual([]);
    expect(() => parseTrafficCollection('not-json')).toThrow('解析流量采集快照失败');
    expect(() => parseTrafficCollection('{"sessionId":"","cursor":0,"records":[]}')).toThrow(
      '解析流量采集快照失败',
    );
    expect(() => parseTrafficCollection('{"sessionId":"s","cursor":0,"records":{}}')).toThrow(
      '解析流量采集快照失败',
    );
  });
});
