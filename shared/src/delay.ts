/** 节点延迟测速的共享常量、结果解析与展示格式化。 */

export const DEFAULT_DELAY_TEST_URL = 'http://www.gstatic.com/generate_204';
export const DEFAULT_DELAY_TEST_TIMEOUT_MS = 5000;

/** 节点测速的五个展示状态：未测速 / 测速中 / 成功 / 超时 / 失败。 */
export type DelayState = 'untested' | 'testing' | 'success' | 'timeout' | 'failed';

export interface DelayOutcome {
  readonly state: 'success' | 'timeout' | 'failed';
  readonly delayMs: number;
  /** 失败时可读原因（超时无额外原因）。 */
  readonly message?: string;
}

/** 延迟结果为 0 或缺失表示超时/失败；正数单位为毫秒。 */
export function formatDelayLabel(delayMs: number | null | undefined): string {
  if (delayMs === undefined || delayMs === null) return '';
  if (!Number.isFinite(delayMs) || delayMs <= 0) return '超时/失败';
  return `${Math.trunc(delayMs)} ms`;
}

/** 把测速状态格式化为列表右侧标签，五态文案互不混同。 */
export function formatDelayState(state: DelayState, delayMs: number = 0): string {
  switch (state) {
    case 'testing':
      return '测速中…';
    case 'success':
      return Number.isFinite(delayMs) && delayMs > 0 ? `${Math.trunc(delayMs)} ms` : '成功';
    case 'timeout':
      return '超时';
    case 'failed':
      return '失败';
    default:
      return '未测速';
  }
}

/** 节点列表中单个成员的五态展示标签。 */
export function formatOptionDelay(
  testable: boolean,
  testing: boolean,
  outcome: DelayOutcome | undefined,
): string {
  if (!testable) return '内置策略';
  if (testing) return formatDelayState('testing');
  if (outcome === undefined) return formatDelayState('untested');
  return formatDelayState(outcome.state, outcome.delayMs);
}

function parseOutcome(value: unknown): DelayOutcome {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value > 0) {
      return { state: 'success', delayMs: Math.trunc(value) };
    }
    return { state: 'timeout', delayMs: 0 };
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const state = record['state'];
    const delay = Number(record['delayMs'] ?? 0);
    if (state === 'success' && Number.isFinite(delay) && delay > 0) {
      return { state: 'success', delayMs: Math.trunc(delay) };
    }
    if (state === 'timeout') return { state: 'timeout', delayMs: 0 };
    if (state === 'failed') {
      const rawMessage = record['message'];
      if (typeof rawMessage === 'string' && rawMessage.length > 0) {
        return { state: 'failed', delayMs: 0, message: rawMessage };
      }
      return { state: 'failed', delayMs: 0 };
    }
    if (state === 'success') {
      return { state: 'failed', delayMs: 0, message: '测速结果缺少有效延迟' };
    }
    return { state: 'failed', delayMs: 0, message: '未知测速状态' };
  }
  return { state: 'failed', delayMs: 0, message: '测速结果格式无效' };
}

/**
 * 解析内核返回的测速结果 JSON。
 * 新格式为 `{ "节点名": { "state": "success|timeout|failed", "delayMs": 12, "message"?: "..." } }`；
 * 同时兼容旧格式 `{ "节点名": 毫秒 }`（0 归为超时）。缺项节点按「失败」补齐。
 */
export function parseDelayResults(
  raw: string,
  names: readonly string[] = [],
): Record<string, DelayOutcome> {
  const result: Record<string, DelayOutcome> = {};
  if (raw.trim().length === 0) {
    for (const name of names) {
      result[name] = { state: 'failed', delayMs: 0, message: '未返回测速结果' };
    }
    return result;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error('解析测速结果失败');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('解析测速结果失败');
  }
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    result[key] = parseOutcome(record[key]);
  }
  for (const name of names) {
    if (result[name] === undefined) {
      result[name] = { state: 'failed', delayMs: 0, message: '未返回测速结果' };
    }
  }
  return result;
}
