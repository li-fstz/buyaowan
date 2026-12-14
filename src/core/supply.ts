/** 库存换算：整盒 + 散片 → 可服用天数 */

/**
 * 库存是「盘点日当天的存量快照」，不是随时间自动衰减的计数器。
 *
 * boxes/loosePills 记的是 countedAt 那天的实际存量；
 * 从那天到今天，每过一天扣一次日剂量，漏服的日子（missedDoses）不扣。
 * 没有 countedAt 就不做时间扣减（视为今天的存量）。
 */

import type { ISODate, Medication, SupplyBreakdown } from './types.ts';
import { addDays, diffDays } from './date.ts';
import {
  floorDivide,
  formatFraction,
  normalize,
  toFraction,
  type Fraction,
} from './fraction.ts';

/** 取出药品的每日剂量（统一成有理数） */
export function doseOf(med: Medication): Fraction {
  const value = med.dosePerDay;
  if (typeof value === 'number') {
    return toFraction(value > 0 ? value : 1);
  }
  return normalize(value.num > 0 ? value.num : 1, value.den > 0 ? value.den : 1);
}

/** 名义总片数 */
export function totalPills(med: Medication): number {
  return Math.max(0, Math.round(med.boxes * med.pillsPerBox + med.loosePills));
}

/**
 * 从盘点日到今天，实际吃掉了多少片。
 *
 * - 盘点日到今天经过 N 天（不含今天）→ 理论上吃了 N × 剂量
 * - 其中漏服的天数要扣掉
 * - 用整数运算避免浮点误差
 */
export function consumedSince(med: Medication, today: ISODate): {
  pills: number;
  elapsedDays: number;
  missedDays: number;
} {
  const countedAt = med.countedAt;
  if (!countedAt) return { pills: 0, elapsedDays: 0, missedDays: 0 };

  const elapsedDays = Math.max(0, diffDays(countedAt, today));
  if (elapsedDays === 0) return { pills: 0, elapsedDays: 0, missedDays: 0 };

  const missed = med.missedDoses ?? [];
  // 只统计盘点日之后、今天之前的漏服
  const missedDays = missed.filter((d) => diffDays(countedAt, d) > 0 && diffDays(d, today) > 0).length;

  const takenDays = Math.max(0, elapsedDays - missedDays);
  const dose = doseOf(med);
  // 精确：takenDays 天 × (num/den) 片 = takenDays * num / den
  const pills = Math.ceil((takenDays * dose.num) / dose.den);
  return { pills, elapsedDays, missedDays };
}

/**
 * 库存拆解。
 *
 * - 名义总片数 = 整盒 × 每盒片数 + 散片（盘点当天的存量）
 * - 若填了「开封后 N 天用完」，则每盒最多贡献 N × 每日剂量 片（开封一盒后必须在那之前吃完），
 *   散片同理受限。
 * - 消耗顺序：先吃散片，再拆整盒（开封件优先，避免临期）。
 * - 按 today 扣减盘点日之后吃掉的量；不传 today 就不做时间扣减。
 */
export function breakdown(med: Medication, today?: ISODate): SupplyBreakdown {
  const dose = doseOf(med);
  const perBoxPills = Math.max(0, Math.round(med.pillsPerBox));
  // 开封后限用：N 天 × 每日剂量 = 最多能用多少片
  const shelfCap = med.openShelfDays
    ? Math.max(0, Math.floor((med.openShelfDays * dose.num) / dose.den))
    : Number.POSITIVE_INFINITY;

  const nominal = Math.max(0, Math.round(med.boxes * perBoxPills + med.loosePills));
  const looseUsable = Math.min(Math.max(0, med.loosePills), shelfCap);
  const boxUsable = Math.max(0, Math.round(med.boxes)) * Math.min(perBoxPills, shelfCap);

  const usable = looseUsable + boxUsable;

  // 时间扣减：从盘点日到今天吃掉的量
  const consumed = today ? consumedSince(med, today) : { pills: 0, elapsedDays: 0, missedDays: 0 };

  // 散片和整盒各自还能撑几天（先吃散片，再拆整盒）
  // 时间扣减先从散片里扣——散片本来就是先吃的
  const looseRemaining = Math.max(0, looseUsable - consumed.pills);
  const boxRemaining = Math.max(0, boxUsable - Math.max(0, consumed.pills - looseUsable));
  const looseDays = floorDivide(looseRemaining, dose);
  const boxDays = floorDivide(boxRemaining, dose);

  return {
    dosePerDay: dose.num / dose.den,
    doseText: formatFraction(dose),
    totalPills: nominal,
    usablePills: usable,
    daysLeft: floorDivide(looseRemaining + boxRemaining, dose),
    looseDays,
    boxDays,
    shelfLimited: med.openShelfDays !== undefined && shelfCap < nominal,
    countedAt: med.countedAt,
    consumedPills: consumed.pills,
    elapsedDays: consumed.elapsedDays,
    missedDays: consumed.missedDays,
  };
}

/**
 * 登记漏服：把日期加入 missedDoses（已登记的不重复加）。
 * 返回实际新登记的日期列表。
 */
export function registerMissed(med: Medication, dates: ISODate[]): ISODate[] {
  const list = med.missedDoses ?? [];
  const added: ISODate[] = [];
  for (const d of dates) {
    if (!list.includes(d)) {
      list.push(d);
      added.push(d);
    }
  }
  list.sort();
  med.missedDoses = list;
  return added;
}

/** 撤销漏服登记 */
export function unregisterMissed(med: Medication, date: ISODate): boolean {
  const list = med.missedDoses ?? [];
  const idx = list.indexOf(date);
  if (idx < 0) return false;
  list.splice(idx, 1);
  med.missedDoses = list;
  return true;
}

/** 某天时的剩余可用片数（假设每天吃 dose 片，当天早上称量） */
export function pillsAtDate(med: Medication, date: ISODate, today: ISODate): number {
  const supply = breakdown(med, today);
  const elapsed = Math.max(0, diffDays(today, date));
  const dose = doseOf(med);
  return Math.max(0, supply.usablePills - Math.ceil((elapsed * dose.num) / dose.den));
}

/** 买入 N 盒之后的库存快照 */
export function afterPurchase(
  med: Medication,
  boxes: number,
): { boxes: number; loosePills: number } {
  return {
    boxes: med.boxes + Math.max(0, boxes),
    loosePills: med.loosePills,
  };
}

/** 拆一盒：整盒 -1，散片 +每盒片数 */
export function openOneBox(med: Medication): { boxes: number; loosePills: number } {
  if (med.boxes <= 0) return { boxes: med.boxes, loosePills: med.loosePills };
  return { boxes: med.boxes - 1, loosePills: med.loosePills + med.pillsPerBox };
}

/** 吃完 N 片散片 */
export function takeLoose(med: Medication, pills: number): { boxes: number; loosePills: number } {
  return { boxes: med.boxes, loosePills: Math.max(0, med.loosePills - pills) };
}

/** 估算某天的库存能撑到哪天（最后一天有药可吃） */
export function lastDoseDateOf(med: Medication, today: string): string {
  const supply = breakdown(med, today);
  if (supply.daysLeft <= 0) return addDays(today, -1);
  return addDays(today, supply.daysLeft - 1);
}
