/** 日期工具：全部基于 UTC 计算，避免本地时区/夏令时造成 ±1 天漂移。 */

import type { ISODate } from './types.ts';

const MS_PER_DAY = 86_400_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isISODate(value: string): boolean {
  if (!ISO_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** 解析为 UTC 零点时间戳 */
export function parseDate(date: ISODate): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function toISO(timestamp: number): ISODate {
  const dt = new Date(timestamp);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date: ISODate, days: number): ISODate {
  return toISO(parseDate(date) + days * MS_PER_DAY);
}

/** b - a，单位天 */
export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((parseDate(b) - parseDate(a)) / MS_PER_DAY);
}

/** 0=周日 … 6=周六 */
export function weekday(date: ISODate): number {
  return new Date(parseDate(date)).getUTCDay();
}

/** 本地今天 */
export function todayISO(): ISODate {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 当月天数 */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * 生成月历网格（周一为每周第一天），返回 6 行 × 7 列。
 * 上/下月补位的日期同样返回，调用方按是否同月决定是否置灰。
 */
export function monthMatrix(year: number, month: number): ISODate[][] {
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  // getUTCDay: 0=周日 → 转成以周一为 0 的偏移
  const offset = (weekday(first) + 6) % 7;
  const start = addDays(first, -offset);
  const rows: ISODate[][] = [];
  for (let w = 0; w < 6; w += 1) {
    const row: ISODate[] = [];
    for (let d = 0; d < 7; d += 1) {
      row.push(addDays(start, w * 7 + d));
    }
    rows.push(row);
  }
  return rows;
}

/** 中文短日期：12月11日 */
export function formatCN(date: ISODate): string {
  const [, m, d] = date.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

/** 星期中文：周一 */
export function weekdayCN(date: ISODate): string {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][weekday(date)];
}

/** 生成 ID（够用即可，不追求密码学强度） */
export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}
