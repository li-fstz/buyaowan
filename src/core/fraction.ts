/**
 * 分数剂量（零依赖）。
 *
 * 现实里一次吃多少片可能是 1/3、1/4、1/2、3/4 片。
 * 用浮点数算会出误差（47 片 ÷ 0.3333… 片/天 ≈ 141.00000000000003，floor 可能掉到 140），
 * 所以内部一律用有理数（分子/分母）算，只在显示和输入时用小数。
 */

export interface Fraction {
  num: number;
  den: number;
}

/** 数据文件里的分数写法 */
export interface DoseFraction {
  num: number;
  den: number;
}

/** 最大分母（够日常剂量用了：1/3、1/4、1/2、3/4、1/8…） */
const MAX_DEN = 32;

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/** 约分并保证分母为正 */
export function normalize(num: number, den: number): Fraction {
  if (den === 0) return { num: 0, den: 1 };
  if (den < 0) {
    num = -num;
    den = -den;
  }
  const g = gcd(num, den);
  return { num: num / g, den: den / g };
}

/**
 * 小数 → 分数（找分母 ≤ MAX_DEN 的最接近分数）。
 * 0.3333333333333333 → 1/3 ；0.25 → 1/4 ；1.5 → 3/2
 */
export function toFraction(value: number, maxDen = MAX_DEN): Fraction {
  if (!Number.isFinite(value)) return { num: 0, den: 1 };
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  let best = { num: Math.round(abs), den: 1 };
  let bestErr = Math.abs(abs - best.num);
  for (let den = 2; den <= maxDen; den += 1) {
    const num = Math.round(abs * den);
    const err = Math.abs(abs - num / den);
    if (err < bestErr - 1e-12) {
      best = { num, den };
      bestErr = err;
    }
  }
  return normalize(sign * best.num, best.den);
}

/** 分数 → 小数 */
export function toNumber(fraction: Fraction): number {
  return fraction.num / fraction.den;
}

/**
 * 显示：
 *   真分数 → 1/3、1/2（不写成小数）
 *   假分数 → 3又1/4（不写成 13/4，那种看着别扭）
 *   整数   → 2
 */
export function formatFraction(fraction: Fraction): string {
  const { num, den } = normalize(fraction.num, fraction.den);
  if (den === 1) return String(num);

  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const whole = Math.floor(abs / den);
  const rest = abs % den;

  if (whole === 0) return `${sign}${rest}/${den}`;
  if (rest === 0) return `${sign}${whole}`;
  return `${sign}${whole}又${rest}/${den}`;
}

/** 直接把一个数字剂量格式化成显示用文本 */
export function formatDose(value: number | DoseFraction): string {
  return formatFraction(typeof value === 'number' ? toFraction(value) : normalize(value.num, value.den));
}

const CN_DIGITS: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

/** 中文数字（1-10） */
function cnNumber(text: string): number | null {
  if (text.length === 1) return CN_DIGITS[text] ?? null;
  if (text === '十一') return 11;
  if (text === '十二') return 12;
  const m = /^十([一二三四五六七八九])$/.exec(text);
  if (m) return 10 + (CN_DIGITS[m[1]] ?? 0);
  const m2 = /^([一二两三四五六七八九])十([一二三四五六七八九])?$/.exec(text);
  if (m2) return (CN_DIGITS[m2[1]] ?? 0) * 10 + (m2[2] ? (CN_DIGITS[m2[2]] ?? 0) : 0);
  return null;
}

/**
 * 解析用户输入的剂量：
 *   "1/3" "3/4" "0.25" "0.3333" "三分之一" "半片" "1片半" "2" "1.5"
 * 解析不了返回 null。
 */
export function parseDose(input: string): Fraction | null {
  const text = input.trim().replace(/片|个/g, '').replace(/\s+/g, '');
  if (!text) return null;

  // 1片半 / 2片半
  const half = /^(\d+)半$/.exec(text);
  if (half) return normalize(Number(half[1]) * 2 + 1, 2);

  // 半 / 半个
  if (text === '半' || text === '0.5' || text === '.5') return { num: 1, den: 2 };

  // 分数：1/3
  const slash = /^(\d+)\/(\d+)$/.exec(text);
  if (slash) {
    const num = Number(slash[1]);
    const den = Number(slash[2]);
    if (den === 0) return null;
    return normalize(num, den);
  }

  // 中文分数：三分之一 / 四分之一 / 三分之二（「之」可选）
  // 中文读法是「分母 + 分之 + 分子」：三分之一 = 1/3，三分之二 = 2/3
  const cnFrac = /^([一二两三四五六七八九十]+)分(?:之)?([一二两三四五六七八九十]+)$/.exec(text);
  if (cnFrac) {
    const den = cnNumber(cnFrac[1]);
    const num = cnNumber(cnFrac[2]);
    if (den && num) return normalize(num, den);
  }

  // 纯中文数：三分之一已处理，这里是「一半」「两片半」之类
  const cnOnly = cnNumber(text);
  if (cnOnly !== null) return { num: cnOnly, den: 1 };

  // 小数
  if (/^\d*\.?\d+$/.test(text)) {
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0) return null;
    return toFraction(value);
  }

  return null;
}

/** 精确的向下取整除法：floor(a * den / num)，避免浮点误差 */
export function floorDivide(pills: number, fraction: Fraction): number {
  const { num, den } = normalize(fraction.num, fraction.den);
  if (num === 0) return 0;
  const total = pills * den;
  const sign = num < 0 ? -1 : 1;
  const value = Math.floor(Math.abs(total) / Math.abs(num)) * sign;
  return Number.isFinite(value) ? value : 0;
}
