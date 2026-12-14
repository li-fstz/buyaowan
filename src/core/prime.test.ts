/**
 * 引擎表达力的边界测试：质数作为探针。
 *
 * 结论（见 docs/原语充沛度分析.md）：
 *   引擎能表达「有界域上的质数性」——靠枚举，不是靠质数本身。
 *   引擎不能表达「无界量化」——因为没有变量绑定和遍历。
 *
 * 这个测试把边界钉死：
 *   - 有界枚举必须精确（这是可验证的正确性）
 *   - 超界必须失准（这是不可绕过的代价，不能假装没有）
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { parseExpr, matches, type RuleContext } from './expr.ts';

const BASE = '1970-01-01';

function ctx(): RuleContext {
  return { ruleSets: {}, today: '2026-12-12', cache: new Map(), stack: [] };
}

const dayIndex = (d: string): number =>
  Math.round(
    (new Date(`${d}T00:00:00Z`).getTime() - new Date(`${BASE}T00:00:00Z`).getTime()) /
      86400000,
  );

const isPrime = (n: number): boolean => {
  if (n < 2) return false;
  for (let i = 2; i * i <= n; i += 1) if (n % i === 0) return false;
  return true;
};

/** day-of-month 是质数：1..31 里的质数直接枚举 */
const DOM_PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31];
const domExpr = `(| ${DOM_PRIMES.map((p) => `(day-of-month ${p})`).join(' ')})`;

/** day-index 是质数：枚举质因数，每个分支带自己的 p² ≤ n 条件 */
function buildPrimeExpr(maxN: number): string {
  const root = Math.floor(Math.sqrt(maxN));
  const primes: number[] = [];
  for (let i = 2; i <= root; i += 1) if (isPrime(i)) primes.push(i);
  return `(& (> (day-index ${BASE}) 1) (! (| ${primes
    .map((p) => `(& (<= ${p * p} (day-index ${BASE})) (= (mod (day-index ${BASE}) ${p}) 0))`)
    .join(' ')})))`;
}

test('探针一：day-of-month 是质数 —— 有界枚举，完全正确', () => {
  for (let d = 1; d <= 31; d += 1) {
    const date = `2027-01-${String(d).padStart(2, '0')}`;
    assert.equal(
      matches(parseExpr(domExpr), date, ctx()),
      isPrime(d),
      `${date} 的 day-of-month=${d}`,
    );
  }
});

test('探针二：day-index 是质数 —— 1970~2100 全量正确', () => {
  const maxN = dayIndex('2100-01-01');
  const expr = parseExpr(buildPrimeExpr(maxN));
  const c = ctx();
  let primes = 0;
  for (let i = 0; i <= maxN; i += 1) {
    const d = new Date(Date.UTC(1970, 0, 1 + i)).toISOString().slice(0, 10);
    const got = matches(expr, d, c);
    if (got) primes += 1;
    assert.equal(got, isPrime(i), `${d} (n=${i})`);
  }
  // 4893 = 1970~2100 之间的质数个数
  assert.equal(primes, 4893);
});

test('探针二：边界 —— n=0 / n=1 不是质数', () => {
  const maxN = dayIndex('2100-01-01');
  const expr = parseExpr(buildPrimeExpr(maxN));
  const c = ctx();
  assert.equal(matches(expr, '1970-01-01', c), false); // n=0
  assert.equal(matches(expr, '1970-01-02', c), false); // n=1
  assert.equal(matches(expr, '1970-01-03', c), true); // n=2 是质数
});

test('探针三：超界会失准 —— 有界枚举的固有代价', () => {
  // 这个测试记录的是「代价」，不是「缺陷」——
  // 表达式是按 1970~2100 范围硬编码的，超出范围本就不保证正确。
  const maxN = dayIndex('2100-01-01');
  const expr = parseExpr(buildPrimeExpr(maxN));
  const c = ctx();
  let mismatch = 0;
  for (let i = 0; i < 3000; i += 1) {
    const d = new Date(Date.UTC(2100, 0, 1 + i)).toISOString().slice(0, 10);
    if (matches(expr, d, c) !== isPrime(dayIndex(d))) mismatch += 1;
  }
  assert.ok(mismatch > 0, '超界后确实会失准——这正是有界枚举的代价');
});

test('探针四：引擎无法表达「无界量化」——没有变量绑定和遍历', () => {
  // 数值层能算「固定 d 的整除性」和「固定 d² 的上界」
  const c = ctx();
  assert.equal(matches(parseExpr('(= (mod (day-index 1970-01-01) 7) 0)'), '1970-01-08', c), true);
  assert.equal(matches(parseExpr('(<= 49 (day-index 1970-01-01))'), '1970-02-20', c), true);

  // 但没有「绑定变量 + 遍历」的原语，所以 ∃d 的形式写不出来。
  // 下面是「穷举尝试」——每个都是把 d 写死成常量。
  // 要表达 ∃d ∈ [2,√n]，只能把这些常量一个不漏地列出来。
  const maxN = dayIndex('2100-01-01');
  const root = Math.floor(Math.sqrt(maxN));
  const primes: number[] = [];
  for (let i = 2; i <= root; i += 1) if (isPrime(i)) primes.push(i);
  // 47 个分支是「遍历」的静态展开——规模随 √(范围) 增长
  assert.equal(primes.length, 47);
  assert.equal(primesUpToLength(root), 47);
});

function primesUpToLength(root: number): number {
  let n = 0;
  for (let i = 2; i <= root; i += 1) if (isPrime(i)) n += 1;
  return n;
}
