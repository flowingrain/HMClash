import { describe, expect, it } from 'vitest';
import { parseTrafficCollection, type TrafficConnectionRecord, type TrafficCollectionSnapshot } from '../src/traffic';
import {
  TrafficStatsEngine,
  aggregateTrafficDeltas,
  resolveTrafficTarget,
  summarizeTrafficDeltas,
} from '../src/traffic-engine';

function makeRecord(overrides: Partial<TrafficConnectionRecord> = {}): TrafficConnectionRecord {
  return {
    sessionId: 'sess-1',
    connectionId: 'c-1',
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
    start: 'start',
    end: '',
    upload: 0,
    download: 0,
    ...overrides,
    notes: overrides.notes ?? [],
  };
}

function snapshot(records: TrafficConnectionRecord[], sessionId = 'sess-1', cursor = 0): TrafficCollectionSnapshot {
  return { sessionId, cursor, records, logs: [] };
}

describe('TrafficStatsEngine deltas', () => {
  it('computes delta = B_t - B_t-1 and idempotently ignores repeats and cursor replay', () => {
    const engine = new TrafficStatsEngine(() => 1_000);
    const first = engine.processSnapshot(
      snapshot([makeRecord({ cursor: 1, upload: 100, download: 400 })]),
    );
    expect(first).toHaveLength(1);
    expect(first[0].upload).toBe(100);
    expect(first[0].download).toBe(400);

    // 同一快照重复喂入不重复记账
    expect(engine.processSnapshot(snapshot([makeRecord({ cursor: 1, upload: 100, download: 400 })]))).toEqual([]);

    const second = engine.processSnapshot(
      snapshot([makeRecord({ cursor: 2, upload: 150, download: 500 })]),
    );
    expect(second[0].upload).toBe(50);
    expect(second[0].download).toBe(100);

    // 旧游标重放不重复
    expect(engine.processSnapshot(snapshot([makeRecord({ cursor: 1, upload: 100, download: 400 })]))).toEqual([]);
    expect(engine.processSnapshot(snapshot([makeRecord({ cursor: 2, upload: 150, download: 500 })]))).toEqual([]);
  });

  it('captures final delta when a connection closes', () => {
    const engine = new TrafficStatsEngine(() => 5_000);
    engine.processSnapshot(snapshot([makeRecord({ cursor: 1, upload: 100, download: 100 })]));
    const closed = engine.processSnapshot(
      snapshot([makeRecord({ cursor: 2, upload: 120, download: 180, closed: true })]),
    );
    expect(closed).toHaveLength(1);
    expect(closed[0].upload).toBe(20);
    expect(closed[0].download).toBe(80);
    expect(closed[0].closed).toBe(true);
    expect(engine.activeConnections()).toEqual([]);
    expect(engine.connections()[0].closed).toBe(true);
    expect(engine.connections()[0].upload).toBe(120);
  });

  it('treats counter rollback as a reset instead of producing negative bytes', () => {
    const engine = new TrafficStatsEngine(() => 2_000);
    engine.processSnapshot(snapshot([makeRecord({ cursor: 1, upload: 1000, download: 2000 })]));
    const reset = engine.processSnapshot(
      snapshot([makeRecord({ cursor: 2, upload: 30, download: 40 })]),
    );
    expect(reset[0].upload).toBe(30);
    expect(reset[0].download).toBe(40);
  });

  it('keeps the same connection id in a new VPN session independent', () => {
    const engine = new TrafficStatsEngine(() => 3_000);
    const first = engine.processSnapshot(
      snapshot([makeRecord({ sessionId: 'sess-a', connectionId: 'c-1', cursor: 1, upload: 100, download: 0 })]),
    );
    const second = engine.processSnapshot(
      snapshot([makeRecord({ sessionId: 'sess-b', connectionId: 'c-1', cursor: 1, upload: 70, download: 10 })], 'sess-b', 1),
    );
    expect(first[0].upload).toBe(100);
    expect(second).toHaveLength(1);
    expect(second[0].sessionId).toBe('sess-b');
    expect(second[0].upload).toBe(70);
    expect(second[0].download).toBe(10);
  });

  it('classifies by actual leaf/action and separates reject attempts into blocked', () => {
    const engine = new TrafficStatsEngine(() => 4_000);
    const deltas = engine.processSnapshot(
      snapshot([
        makeRecord({ connectionId: 'proxy-1', leaf: 'hk', action: 'proxy', upload: 100, download: 900 }),
        makeRecord({ connectionId: 'direct-1', leaf: 'DIRECT', action: 'direct', upload: 50, download: 10 }),
        makeRecord({ connectionId: 'reject-1', leaf: 'REJECT', action: 'reject', blocked: true, upload: 64, download: 8 }),
      ]),
    );
    expect(deltas.map((delta) => delta.category)).toEqual(['proxy', 'direct', 'blocked']);
    const totals = summarizeTrafficDeltas(deltas);
    expect(totals.proxyUpload).toBe(100);
    expect(totals.directDownload).toBe(10);
    expect(totals.totalUpload).toBe(150);
    expect(totals.totalDownload).toBe(910);
    expect(totals.blockedUpload).toBe(64);
    expect(totals.blockedDownload).toBe(8);
    expect(totals.rejectUpload).toBe(64);
  });

  it('ignores malformed records from parser and handles zero-byte records without emitting deltas', () => {
    const parsed = parseTrafficCollection(
      JSON.stringify({
        sessionId: 'sess-1',
        cursor: 1,
        records: [
          { connectionId: '', action: 'proxy', upload: 10 },
          makeRecord({ cursor: 1, upload: 0, download: 0 }),
        ],
      }),
    );
    const engine = new TrafficStatsEngine(() => 6_000);
    expect(engine.processSnapshot(parsed)).toEqual([]);
    expect(engine.connections()).toHaveLength(1);
  });
});

describe('target normalization and aggregation', () => {
  it('keeps domain with source, keeps IP as IP, and never fakes an unknown target as a website', () => {
    expect(resolveTrafficTarget({ host: 'api.example.com', hostSource: 'sni', dstIp: '1.2.3.4', authority: 'api.example.com:443' })).toEqual({
      name: 'api.example.com',
      kind: 'domain',
      source: 'sni',
    });
    expect(resolveTrafficTarget({ host: '', hostSource: 'ip', dstIp: '9.9.9.9', authority: '9.9.9.9:53' })).toEqual({
      name: '9.9.9.9',
      kind: 'ip',
      source: 'ip',
    });
    expect(resolveTrafficTarget({ host: '8.8.8.8', hostSource: 'dns', dstIp: '8.8.8.8', authority: '8.8.8.8:53' }).source).toBe('ip');
    expect(resolveTrafficTarget({ host: '', hostSource: 'ip', dstIp: '', authority: '' })).toEqual({
      name: '未知目标',
      kind: 'ip',
      source: 'ip',
    });
  });

  it('aggregates reproducibly by node, target, source, hour and day', () => {
    const engine = new TrafficStatsEngine(() => 1_700_000_000_000);
    const deltas = engine.processSnapshot(
      snapshot([
        makeRecord({ connectionId: 'a', leaf: 'hk', cursor: 1, upload: 10, download: 20 }),
        makeRecord({ connectionId: 'b', leaf: 'hk', cursor: 1, upload: 5, download: 5 }),
        makeRecord({ connectionId: 'c', leaf: 'jp', host: '', hostSource: 'ip', dstIp: '9.9.9.9', cursor: 1, upload: 7, download: 3 }),
      ]),
    );
    const buckets = aggregateTrafficDeltas(deltas);
    const hk = buckets.find((bucket) => bucket.node === 'hk' && bucket.target === 'example.com');
    expect(hk?.upload).toBe(15);
    expect(hk?.download).toBe(25);
    expect(hk?.targetSource).toBe('sni');
    const jp = buckets.find((bucket) => bucket.node === 'jp');
    expect(jp?.target).toBe('9.9.9.9');
    expect(jp?.targetSource).toBe('ip');
    // 同输入重复聚合结果一致
    expect(aggregateTrafficDeltas(deltas)).toEqual(buckets);
  });
});
