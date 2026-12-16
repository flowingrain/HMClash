/** 订阅刷新五态模型：拉取 / 解析 / 校验 / 内核加载 / 实际生效。 */

export type RefreshStageId = 'fetch' | 'parse' | 'validate' | 'kernelLoad' | 'effective';
export type RefreshStageStatus = 'pending' | 'success' | 'failed' | 'skipped';

export interface RefreshStage {
  readonly id: RefreshStageId;
  readonly label: string;
  readonly status: RefreshStageStatus;
  readonly detail: string;
}

export interface RefreshReport {
  readonly profileId: string;
  readonly updatedAt: number;
  readonly stages: readonly RefreshStage[];
  /** 已保存的新配置是否需要重连或下次连接才在内核生效。 */
  readonly requiresReconnect: boolean;
  readonly persisted: boolean;
}

const STAGE_LABELS: Readonly<Record<RefreshStageId, string>> = {
  fetch: '拉取',
  parse: '解析',
  validate: '校验',
  kernelLoad: '内核加载',
  effective: '实际生效',
};

export const REFRESH_STAGE_ORDER: readonly RefreshStageId[] = [
  'fetch',
  'parse',
  'validate',
  'kernelLoad',
  'effective',
];

export function createRefreshReport(profileId: string, updatedAt: number = 0): RefreshReport {
  return {
    profileId,
    updatedAt,
    stages: REFRESH_STAGE_ORDER.map((id) => ({
      id,
      label: STAGE_LABELS[id],
      status: 'pending',
      detail: '',
    })),
    requiresReconnect: false,
    persisted: false,
  };
}

export function setRefreshStage(
  report: RefreshReport,
  id: RefreshStageId,
  status: RefreshStageStatus,
  detail: string = '',
  options?: { persisted?: boolean; requiresReconnect?: boolean },
): RefreshReport {
  const stages = report.stages.map((stage) =>
    stage.id === id ? { ...stage, status, detail } : stage,
  );
  return {
    ...report,
    stages,
    persisted: options?.persisted ?? report.persisted,
    requiresReconnect: options?.requiresReconnect ?? report.requiresReconnect,
  };
}

function stageById(report: RefreshReport, id: RefreshStageId): RefreshStage {
  for (const stage of report.stages) {
    if (stage.id === id) return stage;
  }
  return { id, label: STAGE_LABELS[id], status: 'pending', detail: '' };
}

export function isRefreshEffective(report: RefreshReport): boolean {
  return stageById(report, 'effective').status === 'success';
}

/** 面向界面的分阶段文案，明确“已保存”不等于“已生效”。 */
export function summarizeRefreshReport(report: RefreshReport): string {
  const parts: string[] = [];
  for (const stage of report.stages) {
    const mark =
      stage.status === 'success'
        ? '完成'
        : stage.status === 'failed'
          ? '失败'
          : stage.status === 'skipped'
            ? '跳过'
            : '待完成';
    parts.push(`${stage.label}：${mark}${stage.detail.length > 0 ? `（${stage.detail}）` : ''}`);
  }
  const tail = isRefreshEffective(report)
    ? '新配置已在内核实际生效'
    : report.persisted
      ? report.requiresReconnect
        ? '新配置已保存，尚未在内核生效，需要重连/下次连接'
        : '新配置已保存，尚未在内核生效'
      : '新配置尚未保存';
  return `${parts.join('；')}。${tail}`;
}
