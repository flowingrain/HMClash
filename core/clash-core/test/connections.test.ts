import { describe, expect, it } from 'vitest';
import {
  connectionChainLabel,
  connectionRuleLabel,
  connectionStatusLabel,
  parseConnectionRecords,
} from '../src/connections';

const RAW = JSON.stringify({
  active: 1,
  closed: 1,
  records: [
    {
      id: 'c1',
      closed: false,
      network: 'tcp',
      authority: 'example.com:443',
      host: 'example.com',
      dstIp: '1.2.3.4',
      dstPort: 443,
      rule: 'DOMAIN-SUFFIX',
      rulePayload: 'example.com',
      chains: ['PROXY', 'hk'],
    },
    {
      id: 'c2',
      closed: true,
      network: 'udp',
      authority: '9.9.9.9:53',
      host: '',
      dstIp: '9.9.9.9',
      dstPort: 53,
      rule: 'MATCH',
      rulePayload: '',
      chains: ['DIRECT'],
    },
  ],
});

describe('parseConnectionRecords', () => {
  it('parses structured records and derives readable labels', () => {
    const snapshot = parseConnectionRecords(RAW);
    expect(snapshot.active).toBe(1);
    expect(snapshot.closed).toBe(1);
    expect(snapshot.records).toHaveLength(2);
    const first = snapshot.records[0];
    expect(first.authority).toBe('example.com:443');
    expect(connectionStatusLabel(first)).toBe('活动');
    expect(connectionRuleLabel(first)).toBe('DOMAIN-SUFFIX,example.com');
    expect(connectionChainLabel(first)).toBe('PROXY → hk');
    const second = snapshot.records[1];
    expect(connectionStatusLabel(second)).toBe('已关闭');
    expect(connectionRuleLabel(second)).toBe('MATCH');
    expect(connectionChainLabel(second)).toBe('DIRECT');
  });

  it('falls back for missing fields without inventing data', () => {
    const snapshot = parseConnectionRecords(
      JSON.stringify({
        records: [{ id: 'x', closed: true, host: '', dstIp: '', dstPort: 0, rule: '', chains: [] }],
      }),
    );
    expect(snapshot.active).toBe(0);
    expect(snapshot.closed).toBe(1);
    expect(snapshot.records[0].authority).toBe('未知目标');
    expect(connectionRuleLabel(snapshot.records[0])).toBe('未知规则');
    expect(connectionChainLabel(snapshot.records[0])).toBe('未知出站');
  });

  it('throws on malformed payloads', () => {
    expect(() => parseConnectionRecords('not-json')).toThrow('解析连接记录失败');
    expect(() => parseConnectionRecords('{"records":"bad"}')).toThrow('解析连接记录失败');
  });
});
