/**
 * CLI 输入的前处理。
 *
 * 只做一件事：把**相对日期**展开成绝对日期（下周末 → 2026-12-12 ~ 2026-12-13）。
 * 这是日期算术，不是规则文法。
 *
 * 规则本身一律写 S-表达式。引擎只认两种语法糖：
 *   2027-01-31                单日
 *   2027-01-31 ~ 2027-02-15   区间
 */

import type { ISODate } from './types.ts';
import { addDays, weekday } from './date.ts';
import { parseExpr } from './expr.ts';

function mondayOf(date: ISODate): ISODate {
  return addDays(date, -((weekday(date) + 6) % 7));
}

function nextWeekday(date: ISODate, target: number): ISODate {
  const delta = (target - weekday(date) + 7) % 7 || 7;
  return addDays(date, delta);
}

function thisWeekday(date: ISODate, target: number): ISODate {
  return addDays(mondayOf(date), (target + 6) % 7);
}

/** 相对日期说法 → 绝对日期 / 区间 */
export function normalizeRelative(input: string, today: ISODate): string {
  let text = input;

  text = text.replace(/下(?:个|個)?周末|下週末/g, () => {
    const sat = nextWeekday(today, 6);
    return `${sat} ~ ${addDays(sat, 1)}`;
  });
  text = text.replace(/本(?:个|個)?周末|这(?:个|個)?周末|這(?:個)?周末/g, () => {
    const sat = thisWeekday(today, 6);
    return `${sat} ~ ${addDays(sat, 1)}`;
  });

  text = text.replace(/大后天|大後天/g, addDays(today, 3));
  text = text.replace(/今天|今日/g, today);
  text = text.replace(/明天|明日/g, addDays(today, 1));
  text = text.replace(/后天|後天/g, addDays(today, 2));

  text = text.replace(
    /(下|本|这|這)(?:个|個)?(周|星期|礼拜)([一二三四五六日天])/g,
    (_all, prefix: string, _unit: string, dayChar: string) => {
      const map: Record<string, number> = {
        日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6,
      };
      const target = map[dayChar];
      return prefix === '下'
        ? addDays(mondayOf(today), 7 + ((target + 6) % 7))
        : thisWeekday(today, target);
    },
  );

  return text.trim();
}

export interface ParsedEvent {
  /** 规范化后的 S-表达式源码 */
  expr: string;
}

/**
 * 解析一条事件表达式。
 *
 * 接受：
 *   - 相对日期（下周末 / 下周五 / 今天 / 明天 / 后天）
 *   - 日期字面量、区间字面量
 *   - 规则集名
 *   - S-表达式
 */
export function parseEventExpr(
  input: string,
  today: ISODate,
  knownNames: string[] = [],
): ParsedEvent {
  const raw = input.trim();
  if (!raw) throw new Error('事件定义不能为空');

  const normalized = normalizeRelative(raw, today);

  try {
    const compiled = parseExpr(normalized, { knownNames });
    return { expr: compiled.source };
  } catch (err) {
    throw new Error(
      `看不懂「${raw}」：${(err as Error).message}\n` +
        '  规则要写 S-表达式，例如：\n' +
        '    (weekday 6 0)                                  每周六、周日\n' +
        '    法定假日                                        引用已定义的规则集\n' +
        '    (nth 1 month (& 周六 (! 工作日)))               每月第一个非工作日的周六\n' +
        '    2027-01-31 ~ 2027-02-15                        一段区间\n' +
        '    下周末                                          相对日期',
    );
  }
}
