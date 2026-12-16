/** 导航壳与设置页的纯数据定义（无平台依赖，可单测）。 */

export type NavPageId =
  | 'home'
  | 'proxies'
  | 'profiles'
  | 'connections'
  | 'traffic'
  | 'rules'
  | 'logs'
  | 'settings';

export interface NavEntry {
  readonly id: NavPageId;
  readonly label: string;
  /** 侧边栏与页面用的简短说明，只描述已实现能力。 */
  readonly hint: string;
  /** 列表导航用的单字形图标（Unicode 符号，无需额外资源）。 */
  readonly glyph: string;
}

/**
 * 一级入口：流量页在 v0.8 统计后端就绪后加入；日志页待日志后端就绪后加入。
 * glyph 采用通用符号字形，避免引入图标资源依赖；仅用于侧边栏与底部导航的视觉锚点。
 * 统一选用简洁几何/线条字形，避免会被系统渲染成彩色仿真表情的 emoji 码位（如 ⚙）。
 */
export const NAV_ENTRIES: readonly NavEntry[] = [
  { id: 'home', label: '首页', hint: '连接仪表盘与快捷操作', glyph: '⌂' },
  { id: 'proxies', label: '代理', hint: 'select 策略组、节点与测速', glyph: '⇄' },
  { id: 'profiles', label: '配置', hint: '导入、激活与订阅刷新', glyph: '☰' },
  { id: 'connections', label: '连接', hint: '活动与最近关闭连接', glyph: '⇋' },
  { id: 'traffic', label: '流量', hint: '分类汇总、节点/目标与历史', glyph: '∿' },
  { id: 'rules', label: '规则', hint: '当前配置规则只读列表', glyph: '≡' },
  { id: 'logs', label: '日志', hint: '内核日志、清理与导出', glyph: '▤' },
  { id: 'settings', label: '设置', hint: '仅已接线项', glyph: '◎' },
];

/** 手机底部导航的一级入口（顺序即展示顺序）。二级页从首页快捷入口/设置进入。 */
export const PRIMARY_NAV_IDS: readonly NavPageId[] = ['home', 'proxies', 'profiles', 'settings'];

export const SECONDARY_NAV_IDS: readonly NavPageId[] = ['connections', 'traffic', 'rules', 'logs'];

export function isPrimaryNav(id: NavPageId): boolean {
  return PRIMARY_NAV_IDS.includes(id);
}

export function navEntriesByIds(ids: readonly NavPageId[]): NavEntry[] {
  const entries: NavEntry[] = [];
  for (const id of ids) {
    for (const entry of NAV_ENTRIES) {
      if (entry.id === id) entries.push(entry);
    }
  }
  return entries;
}

export function primaryNavEntries(): NavEntry[] {
  return navEntriesByIds(PRIMARY_NAV_IDS);
}

export function secondaryNavEntries(): NavEntry[] {
  return navEntriesByIds(SECONDARY_NAV_IDS);
}

export function navEntryGlyph(id: NavPageId): string {
  for (const entry of NAV_ENTRIES) {
    if (entry.id === id) return entry.glyph;
  }
  return '⌂';
}

/** 宽屏/横屏常驻侧栏的最小宽度（vp）。 */
export const PERSISTENT_SIDEBAR_MIN_WIDTH_VP = 600;

export function shouldUsePersistentSidebar(widthVp: number): boolean {
  return Number.isFinite(widthVp) && widthVp >= PERSISTENT_SIDEBAR_MIN_WIDTH_VP;
}

export function navEntryLabel(id: NavPageId): string {
  for (const entry of NAV_ENTRIES) {
    if (entry.id === id) return entry.label;
  }
  return '首页';
}

export interface SettingsInfoItem {
  readonly id: string;
  readonly label: string;
  readonly value: string;
}

/** 设置页仅展示真实已接线项；未接线的 DNS/主题/语言/通知等不在此列。 */
export const SETTINGS_INFO: readonly SettingsInfoItem[] = [
  {
    id: 'mode',
    label: '连接方式',
    value: '规则 / 全局 / 直连，按配置档案保存，连接时下发给内核；已连接切换会自动重连。',
  },
  {
    id: 'subscription-refresh',
    label: '订阅自动刷新',
    value: '应用进程存活期间每 6 小时刷新一次保存了订阅链接的档案；失败保留旧配置。',
  },
  {
    id: 'node-selection',
    label: '节点选择范围',
    value: '仅覆盖配置中 proxies 直接声明的 select 策略组；自动组与 provider 成员暂不展开。',
  },
  {
    id: 'delay-test',
    label: '延迟测速',
    value: 'HTTP 延迟/可用性探测（默认 5000 ms 超时），不是带宽测速，不改变节点选择或连接。',
  },
  /** 日志页在 v0.11 接入后成为二级入口；侧边栏与首页快捷入口均可到达。 */
  {
    id: 'logs',
    label: '日志范围',
    value: '内核日志脱敏后本地有界保存（最近 500 条、7 天），独立日志页支持清空与导出文本文件。',
  },
  {
    id: 'traffic-ledger',
    label: '流量历史账本',
    value: '总流量、节点/目标汇总与连接明细保存在本地 RDB，按保留期自动清理，可手动清空历史。',
  },
];

export const TRAFFIC_RETENTION_OPTIONS: readonly number[] = [7, 30, 90];

export const SUBSCRIPTION_REFRESH_INFO_HOURS = 6;
