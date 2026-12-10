/** 白名单 / 黑名单事件匹配（基于规则表达式） */

import type { CalendarEvent, DayCandidate, ISODate, PurchasePolicy, RuleSets } from './types.ts';
import { addDays } from './date.ts';
import { compile, parseExpr, type Expr, type Predicate, type RuleContext } from './expr.ts';

export interface PlanContext extends RuleContext {
  events: CalendarEvent[];
  /** 规则求值时的错误（坏规则不影响其它规则） */
  errors: string[];
}

/** 建一个求值上下文 */
export function createContext(
  ruleSets: RuleSets,
  events: CalendarEvent[],
  today: ISODate,
): PlanContext {
  return { ruleSets, events, today, cache: new Map(), stack: [], errors: [] };
}

/** 事件表达式编译成谓词（带缓存） */
export function eventPredicate(event: CalendarEvent, ctx: PlanContext): Predicate {
  const cache = ctx.cache;
  const key = `event:${event.id}:${event.expr}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const expr: Expr = parseExpr(event.expr, { knownNames: Object.keys(ctx.ruleSets) });
  const predicate = compile(expr, ctx);
  cache.set(key, predicate);
  return predicate;
}

/** 事件是否覆盖某天；坏规则只记录错误，不影响其它规则 */
export function eventCoversDate(event: CalendarEvent, date: ISODate, ctx: PlanContext): boolean {
  try {
    return eventPredicate(event, ctx)(date);
  } catch (err) {
    const message = `规则「${event.title}」求值失败：${(err as Error).message}`;
    if (!ctx.errors.includes(message)) ctx.errors.push(message);
    return false;
  }
}

export interface DayStatus {
  date: ISODate;
  whitelisted: boolean;
  blacklisted: boolean;
  whitelistTitles: string[];
  blacklistTitles: string[];
  /** 命中的标题 */
  titles: string[];
}

/**
 * 某天的黑白名单状态。
 * 规则：黑名单优先级 > 白名单。哪天同时命中，就是不能买。
 */
export function dayStatus(date: ISODate, ctx: PlanContext): DayStatus {
  const whitelistTitles: string[] = [];
  const blacklistTitles: string[] = [];

  for (const event of ctx.events) {
    if (!eventCoversDate(event, date, ctx)) continue;
    if (event.kind === 'whitelist') whitelistTitles.push(event.title);
    else blacklistTitles.push(event.title);
  }

  let whitelisted = whitelistTitles.length > 0;
  const blacklisted = blacklistTitles.length > 0;

  // 黑名单优先级更高：同时命中时按黑名单处理
  if (whitelisted && blacklisted) {
    whitelisted = false;
  }

  return {
    date,
    whitelisted,
    blacklisted,
    whitelistTitles,
    blacklistTitles,
    titles: [...whitelistTitles, ...blacklistTitles],
  };
}

/** 这天能不能买药 */
export function canBuyOn(
  date: ISODate,
  ctx: PlanContext,
  policy: PurchasePolicy = 'whitelist-only',
): boolean {
  const status = dayStatus(date, ctx);
  if (status.blacklisted) return false;
  if (policy === 'whitelist-only') return status.whitelisted;
  return true;
}

/** 列出窗口内所有允许购买的日子（升序） */
export function allowedDates(
  from: ISODate,
  days: number,
  ctx: PlanContext,
  policy: PurchasePolicy = 'whitelist-only',
): ISODate[] {
  const result: ISODate[] = [];
  for (let i = 0; i <= days; i += 1) {
    const date = addDays(from, i);
    if (canBuyOn(date, ctx, policy)) result.push(date);
  }
  return result;
}

/** 窗口内的候选日信息（含黑白名单标记），给 tiny 日历打点用 */
export function collectCandidates(
  from: ISODate,
  days: number,
  ctx: PlanContext,
  policy: PurchasePolicy = 'whitelist-only',
): DayCandidate[] {
  const result: DayCandidate[] = [];
  for (let i = 0; i <= days; i += 1) {
    const date = addDays(from, i);
    const status = dayStatus(date, ctx);
    result.push({
      date,
      whitelisted: status.whitelisted,
      blacklisted: status.blacklisted,
      allowed: canBuyOn(date, ctx, policy),
      title: status.titles[0],
    });
  }
  return result;
}
