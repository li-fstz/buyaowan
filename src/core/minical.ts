/** tiny 日历：把一个月渲染成 6×7 的小格子（CLI 与 TUI 共用） */

import type { ISODate } from './types.ts';
import { monthMatrix, weekday } from './date.ts';

export type MarkKind = 'buy' | 'whitelist' | 'blacklist' | 'today' | 'risk';

export interface Mark {
  date: ISODate;
  kind: MarkKind;
  label?: string;
}

export interface CalendarCell {
  date: ISODate;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  mark?: Mark;
}

export interface MiniCalendar {
  year: number;
  month: number; // 1-12
  /** 6 行 × 7 列（周一开头） */
  weeks: CalendarCell[][];
}

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

/** 构造一个月的 tiny 日历 */
export function buildMiniCalendar(
  year: number,
  month: number,
  today: ISODate,
  marks: Mark[] = [],
): MiniCalendar {
  const markMap = new Map(marks.map((m) => [m.date, m]));
  const weeks = monthMatrix(year, month).map((row) =>
    row.map((date) => {
      const cell: CalendarCell = {
        date,
        day: Number(date.slice(8, 10)),
        inMonth: Number(date.slice(5, 7)) === month,
        isToday: date === today,
      };
      const mark = markMap.get(date);
      if (mark) cell.mark = mark;
      else if (date === today) cell.mark = { date, kind: 'today' };
      return cell;
    }),
  );
  return { year, month, weeks };
}

/** 日历头部的中文标题 */
export function calendarTitle(year: number, month: number): string {
  return `${year} 年 ${month} 月`;
}

/** 星期表头 */
export function weekLabels(): string[] {
  return WEEK_LABELS;
}

/** 某个格子显示的符号 */
export function markSymbol(kind: MarkKind): string {
  switch (kind) {
    case 'buy':
      return '●';
    case 'whitelist':
      return '○';
    case 'blacklist':
      return '✕';
    case 'risk':
      return '!';
    case 'today':
      return '□';
    default:
      return ' ';
  }
}

/** 日历格子里的文字，例如「12 ●」 */
export function cellText(cell: CalendarCell): string {
  const symbol = cell.mark ? markSymbol(cell.mark.kind) : ' ';
  return `${String(cell.day).padStart(2, ' ')} ${symbol}`;
}

/** 是否周末 */
export function isWeekend(date: ISODate): boolean {
  const w = weekday(date);
  return w === 0 || w === 6;
}
