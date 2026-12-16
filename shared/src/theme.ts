/** 视觉规范：语义色、圆角、间距与字号尺度，页面不得再分散硬编码。 */

export type SemanticTone = 'primary' | 'success' | 'danger' | 'warning' | 'neutral';

export interface ToneColors {
  readonly foreground: string;
  readonly background: string;
}

export interface ThemeColors {
  readonly primary: string;
  readonly primarySoft: string;
  readonly primaryOutline: string;
  readonly onPrimary: string;
  readonly success: string;
  readonly successSoft: string;
  readonly danger: string;
  readonly dangerSoft: string;
  readonly warning: string;
  readonly warningSoft: string;
  readonly neutral: string;
  readonly neutralSoft: string;
  readonly textPrimary: string;
  readonly textBody: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly textFaint: string;
  readonly background: string;
  readonly card: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly hero: string;
  readonly sidebarItem: string;
  readonly border: string;
  readonly divider: string;
  readonly scrim: string;
}

export const COLORS: ThemeColors = {
  primary: '#2563EB',
  primarySoft: '#DCE9FF',
  primaryOutline: '#9DBBF5',
  onPrimary: '#FFFFFF',
  success: '#1E8E3E',
  successSoft: '#E7F5EC',
  danger: '#D93025',
  dangerSoft: '#FDECEA',
  warning: '#E37400',
  warningSoft: '#FEF3E0',
  neutral: '#5F6368',
  neutralSoft: '#F1F3F5',
  textPrimary: '#111827',
  textBody: '#1F2937',
  textSecondary: '#5B6472',
  textMuted: '#7C8798',
  textFaint: '#9AA4B2',
  background: '#F3F5F9',
  card: '#FFFFFF',
  surface: '#F7F9FC',
  surfaceAlt: '#EEF2F7',
  hero: '#EEF5FF',
  sidebarItem: '#F3F6FB',
  border: '#E2E8F0',
  divider: '#EDF1F6',
  scrim: '#66000000',
};

export interface RadiusScale {
  readonly sm: number;
  readonly md: number;
  readonly lg: number;
  readonly pill: number;
}

export const RADIUS: RadiusScale = {
  sm: 10,
  md: 14,
  lg: 20,
  pill: 999,
};

export interface SpacingScale {
  readonly xs: number;
  readonly sm: number;
  readonly md: number;
  readonly lg: number;
  readonly xl: number;
  readonly xxl: number;
}

export const SPACING: SpacingScale = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
};

export interface FontScale {
  readonly xs: number;
  readonly sm: number;
  readonly md: number;
  readonly base: number;
  readonly lg: number;
  readonly xl: number;
  readonly heading: number;
  readonly display: number;
  readonly timer: number;
}

export const FONT: FontScale = {
  xs: 10,
  sm: 11,
  md: 12,
  base: 13,
  lg: 14,
  xl: 16,
  heading: 22,
  display: 26,
  timer: 44,
};

/** 页面内容最大宽度（vp），宽屏下居中避免卡片无限拉伸。 */
export const CONTENT_MAX_WIDTH_VP = 760;

/** 导航交互尺度：触摸目标、列表行高、图标尺寸与抽屉宽度。 */
export const NAV = {
  /** 可点击控件最小触摸目标（vp）。 */
  hitTarget: 48,
  /** 侧边栏菜单行高度（vp）。 */
  rowHeight: 52,
  /** 列表图标尺寸（vp）。 */
  glyphSize: 24,
  /** 图标与文字间距（vp）。 */
  glyphGap: 16,
  /** 宽屏常驻侧栏宽度（vp）。 */
  sidebarWidth: 220,
  /** 顶部应用栏高度（vp）。 */
  topBarHeight: 56,
  /** 应用栏动作按钮触摸区（vp）。 */
  topBarAction: 44,
  /** 手机底部导航高度（vp）。 */
  bottomBarHeight: 62,
  /** 底部导航图标尺寸（vp）。 */
  bottomBarIcon: 24,
  /** 底部导航文字字号（fp）。 */
  bottomBarLabel: 11,
} as const;

export function toneColors(tone: SemanticTone): ToneColors {
  switch (tone) {
    case 'primary':
      return { foreground: COLORS.primary, background: COLORS.primarySoft };
    case 'success':
      return { foreground: COLORS.success, background: COLORS.successSoft };
    case 'danger':
      return { foreground: COLORS.danger, background: COLORS.dangerSoft };
    case 'warning':
      return { foreground: COLORS.warning, background: COLORS.warningSoft };
    default:
      return { foreground: COLORS.textSecondary, background: COLORS.neutralSoft };
  }
}
