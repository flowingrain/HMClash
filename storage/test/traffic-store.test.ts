import { describe, expect, it } from 'vitest';
import type { TrafficAggregateBucket, TrafficConnectionRecord } from '@hmclash/clash-core';
import {
  DEFAULT_TRAFFIC_RETENTION_DAYS,
  MemoryTrafficLedger,
  clampRetentionDays,
  summarizeTrafficLedger,
  type TrafficLedgerBatch,
} from '../src/traffic-store';

function bucket(overrides: Partial<TrafficAggregateBucket> = {}): TrafficAggregateBucket {
  return {
    hourStart: 1_700_000_000_000 - (1_700_000_000_000 % 3_600_000),
    day: '2023-11-14',
    category: 'proxy',
    node: 'hk',
    target: 'example.com',
    targetSource: 'sni',
    upload: 100,
    download: 400,
    blockedUpload: 0,
    blockedDownload: 0,
    ...overrides,
  };
}

function connection(overrides: Partial<TrafficConnectionRecord> = {}): TrafficConnectionRecord {
  return {
    sessionId: 's1',
    connectionId: 'c1',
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
    rule: 'MATCH',
    rulePayload: '',
    chains: ['hk', 'PROXY'],
    start: 'start',
    end: '',
    upload: 100,
    download: 400,
    ...overrides,
    notes: overrides.notes ?? [],
  };
}

function batch(overrides: Partial<TrafficLedgerBatch> = {}): TrafficLedgerBatch {
  return {
    sessionId: 's1',
    cursor: 1,
    startedAt: 1_700_000_000_000,
    upload: 100,
    download: 400,
    blockedUpload: 0,
    blockedDownload: 0,
    buckets: [bucket()],
    connections: [connection()],
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

describe('MemoryTrafficLedger', () => {
  it('writes batches once and skips repeated or older cursors without double counting', async () => {
    const ledger = new MemoryTrafficLedger();
    await ledger.ensureSchema();
    await ledger.writeBatch(batch({ cursor: 5 }));
    await ledger.writeBatch(batch({ cursor: 5 }));
    await ledger.writeBatch(batch({ cursor: 4 }));
    let snapshot = await ledger.querySnapshot();
    expect(snapshot.categories).toEqual([
      { category: 'proxy', upload: 100, download: 400, blockedUpload: 0, blockedDownload: 0 },
    ]);
    expect(snapshot.sessions[0].lastCursor).toBe(5);
    expect(snapshot.sessions[0].upload).toBe(100);

    await ledger.writeBatch(
      batch({
        cursor: 6,
        upload: 50,
        download: 25,
        buckets: [bucket({ upload: 50, download: 25 })],
        connections: [connection({ cursor: 6, upload: 150, download: 425, closed: true })],
      }),
    );
    snapshot = await ledger.querySnapshot();
    expect(snapshot.categories[0].upload).toBe(150);
    expect(snapshot.categories[0].download).toBe(425);
    expect(snapshot.sessions[0].upload).toBe(150);
  });

  it('aggregates by category, node, target/source and hour/day with range filtering', async () => {
    const ledger = new MemoryTrafficLedger();
    const t1 = 1_700_000_000_000 - (1_700_000_000_000 % 3_600_000);
    const t2 = t1 + 3_600_000;
    await ledger.writeBatch(
      batch({
        cursor: 10,
        buckets: [
          bucket({ hourStart: t1, day: '2023-11-14', upload: 100, download: 50 }),
          bucket({ hourStart: t1, day: '2023-11-14', target: '9.9.9.9', targetSource: 'ip', node: 'DIRECT', category: 'direct', upload: 20, download: 10 }),
          bucket({ hourStart: t2, day: '2023-11-14', target: 'ads.example.com', node: 'REJECT', category: 'blocked', upload: 0, download: 0, blockedUpload: 64, blockedDownload: 8 }),
        ],
      }),
    );
    const all = await ledger.querySnapshot();
    expect(all.categories).toHaveLength(3);
    expect(all.nodes.find((item) => item.node === 'DIRECT')?.upload).toBe(20);
    expect(all.targets.find((item) => item.target === '9.9.9.9')?.targetSource).toBe('ip');
    expect(all.hourly).toHaveLength(2);
    expect(all.daily).toHaveLength(1);
    expect(all.daily[0].upload).toBe(120);
    expect(all.daily[0].blockedUpload).toBe(64);

    const fromSecondHour = await ledger.querySnapshot({ fromMs: t2 });
    expect(fromSecondHour.hourly).toHaveLength(1);
    expect(fromSecondHour.categories).toHaveLength(1);
    expect(fromSecondHour.categories[0].category).toBe('blocked');
  });

  it('lists connections by recency, marks session end and clears/prunes data', async () => {
    const ledger = new MemoryTrafficLedger();
    await ledger.writeBatch(batch({ cursor: 1, timestamp: 1000, connections: [connection({ connectionId: 'old' })] }));
    await ledger.writeBatch(
      batch({
        sessionId: 's1',
        cursor: 2,
        timestamp: 5000,
        buckets: [],
        connections: [connection({ connectionId: 'new', cursor: 2 })],
      }),
    );
    const recent = await ledger.listConnections(1);
    expect(recent).toHaveLength(1);
    expect(recent[0].connectionId).toBe('new');

    await ledger.markSessionEnded('s1', 6000);
    let snapshot = await ledger.querySnapshot();
    expect(snapshot.sessions[0].endedAt).toBe(6000);

    const removed = await ledger.prune(2000);
    expect(removed).toBeGreaterThan(0);
    const connections = await ledger.listConnections(100);
    expect(connections.map((item) => item.connectionId)).toEqual(['new']);

    await ledger.clearAll();
    snapshot = await ledger.querySnapshot();
    expect(snapshot.sessions).toEqual([]);
    expect(snapshot.hourly).toEqual([]);
    expect(snapshot.categories).toEqual([]);
    expect(await ledger.listConnections()).toEqual([]);
  });

  it('summarizes actual traffic excluding blocked attempts and keeps blocked/reject separate', async () => {
    const ledger = new MemoryTrafficLedger();
    await ledger.writeBatch(
      batch({
        cursor: 1,
        buckets: [
          bucket({ category: 'proxy', upload: 100, download: 50 }),
          bucket({ category: 'direct', node: 'DIRECT', upload: 10, download: 20 }),
          bucket({ category: 'blocked', node: 'REJECT', upload: 0, download: 0, blockedUpload: 64, blockedDownload: 8 }),
        ],
      }),
    );
    const totals = summarizeTrafficLedger(await ledger.querySnapshot());
    expect(totals.totalUpload).toBe(110);
    expect(totals.totalDownload).toBe(70);
    expect(totals.proxyUpload).toBe(100);
    expect(totals.directDownload).toBe(20);
    expect(totals.blockedUpload).toBe(64);
    expect(totals.rejectDownload).toBe(8);
  });

  it('clamps retention days and defaults to 30', async () => {
    expect(clampRetentionDays(Number.NaN)).toBe(DEFAULT_TRAFFIC_RETENTION_DAYS);
    expect(clampRetentionDays(0)).toBe(1);
    expect(clampRetentionDays(999)).toBe(365);
    const ledger = new MemoryTrafficLedger();
    expect(await ledger.getRetentionDays()).toBe(30);
    await ledger.setRetentionDays(7);
    expect(await ledger.getRetentionDays()).toBe(7);
  });
});
