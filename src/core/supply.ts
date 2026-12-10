/** 库存换算：整盒 + 散片 → 可服用天数 */

import type { ISODate, Medication, SupplyBreakdown } from './types.ts';
import { addDays } from './date.ts';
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
 * 库存拆解。
 *
 * - 名义总片数 = 整盒 × 每盒片数 + 散片
 * - 若填了「开封后 N 天用完」，则每盒最多贡献 N × 每日剂量 片（开封一盒后必须在那之前吃完），
 *   散片同理受限。
 * - 消耗顺序：先吃散片，再拆整盒（开封件优先，避免临期）。
 */
export function breakdown(med: Medication): SupplyBreakdown {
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
  const looseDays = floorDivide(looseUsable, dose);
  const boxDays = floorDivide(boxUsable, dose);

  return {
    dosePerDay: dose.num / dose.den,
    doseText: formatFraction(dose),
    totalPills: nominal,
    usablePills: usable,
    daysLeft: floorDivide(usable, dose),
    looseDays,
    boxDays,
    shelfLimited: med.openShelfDays !== undefined && shelfCap < nominal,
  };
}

/** 某天时的剩余可用片数（假设每天吃 dose 片，当天早上称量） */
export function pillsAtDate(med: Medication, date: ISODate, today: ISODate): number {
  const supply = breakdown(med);
  const elapsed = Math.max(0, daysBetween(today, date));
  const dose = doseOf(med);
  return Math.max(0, supply.usablePills - Math.ceil((elapsed * dose.num) / dose.den));
}

/** b - a（天） */
function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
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
  const supply = breakdown(med);
  if (supply.daysLeft <= 0) return addDays(today, -1);
  return addDays(today, supply.daysLeft - 1);
}
