/**
 * 购药规划算法（零依赖）。
 *
 * 只回答一件事：**哪天去买药**。而且只给真实日期 —— 没有任何缓冲参数。
 *
 * 推理链：
 *   1. 库存还能吃几天            →  断药日 runOutDate
 *   2. 断药日之前最后一个可买日   →  死线 deadline
 *   3. 今天 → 死线之间所有可买日  →  候选清单 buyDays
 *   4. 今天之后的第一个可买日     →  nextAllowedDate（可能晚于死线 = 会断药）
 *
 * 状态只看事实，不看阈值：
 *   risk  = 死线不存在（断药前一个可买日都没有）
 *   tight = 候选只剩 1 个（最后一次机会）
 *   safe  = 候选 ≥ 2 个
 */

import type {
  CalendarEvent,
  ISODate,
  Medication,
  PlanOptions,
  PlanStatus,
  PurchasePlan,
  PurchasePolicy,
} from './types.ts';
import { addDays, diffDays } from './date.ts';
import { collectCandidates, dayStatus, type PlanContext } from './calendar.ts';
import { breakdown } from './supply.ts';

/** 实际生效的购买策略：默认只有白名单日能买 */
export function resolvePolicy(
  policy: PurchasePolicy,
  _events: CalendarEvent[],
): 'open' | 'whitelist-only' {
  return policy;
}

/** 规划单个药品 */
export function planMedication(
  med: Medication,
  ctx: PlanContext,
  options: PlanOptions,
): PurchasePlan {
  const today = options.today;
  const supply = breakdown(med, today);
  const daysLeft = supply.daysLeft;

  const lastDoseDate = daysLeft > 0 ? addDays(today, daysLeft - 1) : addDays(today, -1);
  const runOutDate = addDays(lastDoseDate, 1);

  const policy = resolvePolicy(options.policy, ctx.events);
  // 扫描窗口要够长，否则库存很多时死线会被窗口边缘截断
  const scanDays = Math.max(options.horizonDays, daysLeft + 7);
  const dayMarks = collectCandidates(today, scanDays, ctx, policy);
  const allowedDates = dayMarks.filter((d) => d.allowed).map((d) => d.date);

  // 今天之后的第一个可买日（哪怕已经晚于断药日）
  const nextAllowedDate = allowedDates[0] ?? null;

  // 死线：断药日之前最后一个能买的日子
  const deadline = [...allowedDates].reverse().find((d) => d <= lastDoseDate) ?? null;

  // 候选清单：今天 → 死线之间所有能买的日子
  const buyDays = deadline
    ? allowedDates.filter((d) => d >= today && d <= deadline)
    : [];

  const canBuyToday = buyDays.includes(today);
  const hasWhitelistEvents = ctx.events.some((e) => e.kind === 'whitelist');
  const warnings: string[] = [];

  // ── 状态：只看事实 ────────────────────────────────────────
  let status: PlanStatus = 'safe';
  if (!deadline) {
    status = 'risk';
    if (!hasWhitelistEvents && policy === 'whitelist-only') {
      // 原因写在 reason 里就够了，命令行会额外给操作建议
    } else if (nextAllowedDate) {
      warnings.push(
        `下一个能买的是 ${nextAllowedDate}，但药只够吃到 ${lastDoseDate} —— 中间会断药`,
      );
    } else {
      warnings.push(`药吃到 ${lastDoseDate} 之前没有可买日`);
    }
  } else if (buyDays.length === 1) {
    status = 'tight';
    warnings.push(`只剩 ${deadline} 这一个机会`);
  }

  // 库存已经完全空了
  if (daysLeft <= 0) {
    status = 'risk';
    warnings.push(`药已经吃完了（${lastDoseDate} 就没药了）`);
  }

  const reason = buildReason({
    buyDate: deadline,
    nextAllowedDate,
    deadline,
    daysLeft,
    lastDoseDate,
    runOutDate,
    canBuyToday,
    buyDays,
    hasWhitelistEvents,
    policy,
  });

  return {
    medicationId: med.id,
    name: med.name,
    spec: med.spec,
    supply,
    lastDoseDate,
    runOutDate,
    deadline,
    buyDays,
    nextAllowedDate,
    canBuyToday,
    status,
    reason,
    warnings,
    dayMarks,
  };
}

interface ReasonInput {
  buyDate: ISODate | null;
  deadline: ISODate | null;
  nextAllowedDate: ISODate | null;
  daysLeft: number;
  lastDoseDate: ISODate;
  runOutDate: ISODate;
  canBuyToday: boolean;
  buyDays: ISODate[];
  hasWhitelistEvents: boolean;
  policy: 'open' | 'whitelist-only';
}

function buildReason(input: ReasonInput): string {
  const {
    buyDate, deadline, nextAllowedDate, daysLeft, lastDoseDate, runOutDate, canBuyToday, buyDays,
    hasWhitelistEvents, policy,
  } = input;

  if (!deadline) {
    if (!hasWhitelistEvents && policy === 'whitelist-only') {
      return '还没有登记任何白名单事件——默认全禁，所以哪天都不能买';
    }
    return nextAllowedDate
      ? `药吃到 ${lastDoseDate}（断药日 ${runOutDate}），但下一个能买的是 ${nextAllowedDate}，中间没有可买日`
      : `药吃到 ${lastDoseDate}（断药日 ${runOutDate}），断药前没有任何可买日`;
  }

  const parts: string[] = [];
  parts.push(`死线 ${deadline}`);
  parts.push(`${buyDays.length} 个可买日`);
  if (canBuyToday) {
    parts.push('今天就能买');
  } else if (nextAllowedDate) {
    parts.push(`下一个能买的是 ${nextAllowedDate}`);
  }
  return parts.join(' · ');
}

/** 规划全部药品 */
export function planAll(
  meds: Medication[],
  ctx: PlanContext,
  options: PlanOptions,
): PurchasePlan[] {
  return meds.map((med) => planMedication(med, ctx, options));
}

/** 死线与候选清单里，两个日期相隔多久（给提示用） */
export function daysUntilDeadline(plan: PurchasePlan, today: ISODate): number | null {
  if (!plan.deadline) return null;
  return diffDays(today, plan.deadline);
}
