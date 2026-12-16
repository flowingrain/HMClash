import { describe, expect, it } from 'vitest';
import { parseTrafficCollection } from '../../core/clash-core/src/traffic';
import {
  TrafficStatsEngine,
  aggregateTrafficDeltas,
  summarizeTrafficDeltas,
} from '../../core/clash-core/src/traffic-engine';

function rawCollection(records: Record<string, unknown>[], cursor: number): string {
  return JSON.stringify({
    sessionId: 'sess-1',
    cursor,
    records: records.map((record) => ({
      sessionId: 'sess-1',
      ...record,
    })),
    logs: [],
  });
}

describe('连接级流量计数与基础分类链路', () => {
  it('从内核采集快照到分类汇总：单连接字节、proxy/direct/blocked 分离且不重复记账', () => {
    let now = 1_000_000;
    const engine = new TrafficStatsEngine(() => now);
    const proxy = {
      connectionId: 'c1',
      cursor: 1,
      closed: false,
      network: 'tcp',
      authority: 'example.com:443',
      host: 'example.com',
      hostSource: 'sni',
      dstIp: '93.184.216.34',
      dstPort: 443,
      leaf: 'HK-01',
      action: 'proxy',
      blocked: false,
      rule: 'DOMAIN-SUFFIX',
      rulePayload: 'example.com',
      chains: ['HK-01', 'PROXY'],
      start: 't1',
      end: '',
      upload: 100,
      download: 1000,
      notes: [],
    };
    const direct = {
      ...proxy,
      connectionId: 'c2',
      cursor: 1,
      authority: 'intranet.example:80',
      host: 'intranet.example',
      hostSource: 'http_host',
      leaf: 'DIRECT',
      action: 'direct',
      rule: 'IP-CIDR',
      rulePayload: '10.0.0.0/8',
      chains: ['DIRECT'],
      upload: 40,
      download: 60,
    };
    const reject = {
      ...proxy,
      connectionId: 'c3',
      cursor: 1,
      authority: 'ads.example:443',
      host: 'ads.example',
      hostSource: 'dns',
      leaf: 'REJECT',
      action: 'reject',
      blocked: true,
      rule: 'RULE-SET',
      rulePayload: 'ads',
      chains: ['REJECT'],
      upload: 30,
      download: 20,
    };

    const first = parseTrafficCollection(rawCollection([proxy, direct, reject], 1));
    const deltas = engine.processSnapshot(first);
    expect(deltas).toHaveLength(3);
    expect(deltas.find((item) => item.connectionId === 'c1')?.upload).toBe(100);
    expect(deltas.find((item) => item.connectionId === 'c3')?.category).toBe('blocked');

    // 重复轮询不重复记账；连接关闭后的最终增量完整补记
    expect(engine.processSnapshot(first)).toEqual([]);
    now = 1_010_000;
    const closed = parseTrafficCollection(
      rawCollection(
        [
          { ...proxy, cursor: 2, closed: true, upload: 130, download: 1200, end: 't2' },
          { ...direct, cursor: 2, closed: true, upload: 40, download: 60, end: 't2' },
          { ...reject, cursor: 2, closed: true, upload: 30, download: 20, end: 't2' },
        ],
        2,
      ),
    );
    const finalDeltas = engine.processSnapshot(closed);
    const finalProxy = finalDeltas.find((item) => item.connectionId === 'c1');
    expect(finalProxy?.upload).toBe(30);
    expect(finalProxy?.download).toBe(200);
    expect(finalProxy?.closed).toBe(true);
    expect(engine.connections().find((item) => item.connectionId === 'c1')?.upload).toBe(130);

    const allDeltas = [...deltas, ...finalDeltas];
    const totals = summarizeTrafficDeltas(allDeltas);
    expect(totals.proxyUpload).toBe(130);
    expect(totals.proxyDownload).toBe(1200);
    expect(totals.directUpload).toBe(40);
    expect(totals.directDownload).toBe(60);
    expect(totals.blockedUpload).toBe(30);
    expect(totals.blockedDownload).toBe(20);
    // blocked 不计入实际传输总量
    expect(totals.totalUpload).toBe(170);
    expect(totals.totalDownload).toBe(1260);

    const aggregated = aggregateTrafficDeltas(allDeltas);
    expect(aggregated.find((item) => item.node === 'HK-01')?.category).toBe('proxy');
    expect(aggregated.find((item) => item.node === 'DIRECT')?.category).toBe('direct');
    expect(aggregated.find((item) => item.node === 'HK-01')?.upload).toBe(130);
    expect(
      aggregated.some(
        (item) => item.target === 'example.com' && item.targetSource === 'sni' && item.category === 'proxy',
      ),
    ).toBe(true);
    expect(
      aggregated.some(
        (item) => item.target === '93.184.216.34' && item.targetSource === 'ip' && item.category === 'proxy',
      ),
    ).toBe(false);
  });
});
