/**
 * 主题：尺寸、颜色。
 *
 * 关键：**触摸目标最小 44pt**（iOS HIG）/ 48dp（Android）。
 * 这是终端验不了、手机必须守的硬指标——所以写进常量，不靠每个组件自觉。
 */

export const touch = {
  /** 触摸目标最小边长 */
  minTarget: 44,
  /** 图标按钮的视觉尺寸（外层仍要撑到 minTarget） */
  icon: 20,
  /** 卡片之间的间距 */
  gap: 12,
  /** 卡片内边距 */
  pad: 16,
  /** 列表行高 */
  row: 52,
} as const;

export const color = {
  bg: '#111111',
  card: '#1c1c1e',
  cardAlt: '#2c2c2e',
  border: '#3a3a3c',
  text: '#f5f5f7',
  textDim: '#8e8e93',
  accent: '#0a84ff',
  accentSoft: '#0a84ff22',
  danger: '#ff453a',
  success: '#30d158',
  chipOff: '#2c2c2e',
  chipOn: '#0a84ff',
} as const;

export const font = {
  title: 17,
  body: 15,
  label: 13,
  mono: 14,
} as const;

/** 间距刻度 */
export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;
