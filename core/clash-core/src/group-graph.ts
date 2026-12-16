/** 策略组图校验：重复组名、悬空引用的成员与嵌套循环引用（应用层预检）。 */
import type { ClashConfig } from './types';

const BUILTIN_POLICIES = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'COMPATIBLE',
]);

export interface GroupGraphValidation {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly cycles: readonly (readonly string[])[];
  readonly danglingMembers: readonly string[];
  readonly duplicateGroups: readonly string[];
}

export function validateGroupGraph(config: ClashConfig): GroupGraphValidation {
  const errors: string[] = [];
  const groupsByName = new Map<string, string[]>();
  const duplicateGroups: string[] = [];
  for (const group of config.proxyGroups) {
    const members = group.proxies.filter((name) => name.length > 0);
    if (groupsByName.has(group.name)) {
      duplicateGroups.push(group.name);
      errors.push(`策略组名重复：${group.name}`);
      continue;
    }
    groupsByName.set(group.name, members);
  }

  const proxyNames = new Set(config.proxies.map((proxy) => proxy.name));
  const danglingSet = new Set<string>();
  for (const group of config.proxyGroups) {
    const members = groupsByName.get(group.name);
    if (members === undefined) continue;
    for (const member of members) {
      if (
        groupsByName.has(member) ||
        proxyNames.has(member) ||
        BUILTIN_POLICIES.has(member) ||
        (member === 'GLOBAL' && !groupsByName.has('GLOBAL'))
      ) {
        continue;
      }
      const key = `${group.name} -> ${member}`;
      if (!danglingSet.has(key)) {
        danglingSet.add(key);
        errors.push(`策略组成员未定义：${key}`);
      }
    }
  }
  const danglingMembers = [...danglingSet];

  const cycles: string[][] = [];
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const visit = (name: string): void => {
    state.set(name, 1);
    stack.push(name);
    for (const member of groupsByName.get(name) ?? []) {
      if (!groupsByName.has(member)) continue;
      const memberState = state.get(member) ?? 0;
      if (memberState === 0) {
        visit(member);
      } else if (memberState === 1) {
        const index = stack.indexOf(member);
        const cycle = stack.slice(index >= 0 ? index : 0).concat(member);
        const key = [...cycle].sort().join('\u0000');
        if (!cycles.some((existing) => [...existing].sort().join('\u0000') === key)) {
          cycles.push(cycle);
        }
      }
    }
    stack.pop();
    state.set(name, 2);
  };
  for (const name of groupsByName.keys()) {
    if ((state.get(name) ?? 0) === 0) visit(name);
  }
  for (const cycle of cycles) {
    errors.push(`策略组循环引用：${cycle.join(' -> ')}`);
  }
  return {
    ok: errors.length === 0,
    errors,
    cycles,
    danglingMembers,
    duplicateGroups,
  };
}

export function describeGroupGraphIssue(validation: GroupGraphValidation): string {
  if (validation.ok) return '';
  return validation.errors[0] ?? '策略组配置无效';
}
