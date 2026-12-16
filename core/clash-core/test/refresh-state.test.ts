import { describe, expect, it } from 'vitest';
import {
  createRefreshReport,
  isRefreshEffective,
  setRefreshStage,
  summarizeRefreshReport,
} from '../src/refresh-state';

describe('刷新五态模型', () => {
  it('separates fetched/parsed/validated/persisted from kernel load and effective', () => {
    let report = createRefreshReport('p1');
    expect(report.stages.map((stage) => stage.label)).toEqual([
      '拉取',
      '解析',
      '校验',
      '内核加载',
      '实际生效',
    ]);
    expect(report.persisted).toBe(false);
    report = setRefreshStage(report, 'fetch', 'success');
    report = setRefreshStage(report, 'parse', 'success');
    report = setRefreshStage(report, 'validate', 'success', '', {
      persisted: true,
      requiresReconnect: true,
    });
    expect(report.persisted).toBe(true);
    expect(report.requiresReconnect).toBe(true);
    expect(isRefreshEffective(report)).toBe(false);
    expect(summarizeRefreshReport(report)).toContain('新配置已保存，尚未在内核生效');
    expect(summarizeRefreshReport(report)).toContain('内核加载：待完成');
  });

  it('marks kernel load and effective only after actual reconnect/load', () => {
    let report = createRefreshReport('p1');
    report = setRefreshStage(report, 'validate', 'success', '', { persisted: true });
    report = setRefreshStage(report, 'kernelLoad', 'success', '已重连加载新配置');
    expect(isRefreshEffective(report)).toBe(false);
    report = setRefreshStage(report, 'effective', 'success', '连接记录确认新出站');
    expect(isRefreshEffective(report)).toBe(true);
    expect(summarizeRefreshReport(report)).toContain('新配置已在内核实际生效');
  });

  it('records failed stage without claiming persistence or effect', () => {
    let report = createRefreshReport('p1');
    report = setRefreshStage(report, 'fetch', 'failed', 'HTTP 500');
    expect(isRefreshEffective(report)).toBe(false);
    expect(report.persisted).toBe(false);
    expect(summarizeRefreshReport(report)).toContain('拉取：失败（HTTP 500）');
    expect(summarizeRefreshReport(report)).toContain('新配置尚未保存');
  });
});
