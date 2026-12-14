/**
 * 能力探针：引擎能不能表达「某一天是不是质数」？
 *
 * 这不是功能需求，是探针——测的是引擎能不能表达日历之外的东西
 * （把日期当整数用）。结论见 docs/原语充沛度分析.md。
 *
 * 跑法：npx tsx docs/expr-prime-probe.ts
 */
import { parseExpr, matches, collectDates, type RuleContext } from '../src/core/expr.ts';

const ctx: RuleContext = {
  ruleSets: {},
  today: '2026-12-12',
  cache: new Map(),
  stack: [],
};

const expr = (s: string) => ({ source: s, node: parseExpr(s).node });

/** 基准日：day-index 相对它算 */
const BASE = '1970-01-01';
const FROM = '1970-01-01';
const TO = '2100-01-01';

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

console.log('══════════════════════════════════════════════════════════');
console.log('  探针：引擎能表达「某一天是质数」吗？');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────────────────────
// 尝试 1：day-of-month 是质数（数值有界：1..31）
// ─────────────────────────────────────────────────────────────
console.log('【尝试 1】day-of-month 是质数');
console.log('  思路：1..31 里的质数是有限个 → 直接枚举\n');

const PRIMES_31 = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31];
const domExpr = `(| ${PRIMES_31.map((p) => `(day-of-month ${p})`).join(' ')})`;
console.log(`  表达式：${domExpr}`);
console.log(`  长度：${domExpr.length} 字符\n`);

let domOk = true;
for (let d = 1; d <= 31; d += 1) {
  const date = `2027-01-${String(d).padStart(2, '0')}`;
  if (matches(expr(domExpr), date, ctx) !== isPrime(d)) {
    domOk = false;
    console.log(`  ❌ ${date}`);
  }
}
console.log(`  ${domOk ? '✅ 完全正确（31 天全对）' : '❌ 有偏差'}`);
console.log('  → 成立。但这是「枚举有限集合」，不是「表达质数」本身。\n');

// ─────────────────────────────────────────────────────────────
// 尝试 2：day-index 是质数（数值无界，但日期范围有界）
// ─────────────────────────────────────────────────────────────
console.log('【尝试 2】day-index 是质数（基准日 1970-01-01）');
console.log('  思路：n 是合数 ⟺ 存在质因数 p ≤ √n。');
console.log('        日期范围有限 → √n 有上界 → 可以枚举所有可能的 p。');
console.log('        每个分支要带上自己的 p² ≤ n 条件——否则 n=2 这类小质数');
console.log('        会被「自己整除自己」误判成合数。\n');

const maxN = dayIndex(TO);
const root = Math.floor(Math.sqrt(maxN));

const primesUpTo: number[] = [];
for (let i = 2; i <= root; i += 1) if (isPrime(i)) primesUpTo.push(i);

console.log(`  日期范围 ${FROM} ~ ${TO}`);
console.log(`  day-index 范围 0 ~ ${maxN}`);
console.log(`  √${maxN} ≈ ${root} → 需要枚举 ${primesUpTo.length} 个质因数\n`);

const primeExpr = `(& (> (day-index ${BASE}) 1) (! (| ${primesUpTo
  .map((p) => `(& (<= ${p * p} (day-index ${BASE})) (= (mod (day-index ${BASE}) ${p}) 0))`)
  .join(' ')})))`;

console.log(`  表达式长度：${primeExpr.length} 字符，${primesUpTo.length} 个分支`);
console.log(`  前 130 字符：${primeExpr.slice(0, 130)}…\n`);

console.log('  全量验证 1970-01-01 ~ 2100-01-01：');
let mismatch = 0;
let primeHits = 0;
for (let i = 0; i <= maxN; i += 1) {
  const d = new Date(Date.UTC(1970, 0, 1 + i)).toISOString().slice(0, 10);
  const got = matches(expr(primeExpr), d, ctx);
  const want = isPrime(i);
  if (got) primeHits += 1;
  if (got !== want) {
    if (mismatch < 5) console.log(`    ❌ ${d} (n=${i}): 引擎 ${got}，期望 ${want}`);
    mismatch += 1;
  }
}
console.log(`    ${maxN + 1} 天全量：质数 ${primeHits} 天，偏差 ${mismatch} 处`);
console.log(`    ${mismatch === 0 ? '✅ 完全正确' : '❌ 有偏差'}\n`);

// ─────────────────────────────────────────────────────────────
// 尝试 3：超出枚举范围会怎样？
// ─────────────────────────────────────────────────────────────
console.log('【尝试 3】超出枚举范围（2100 年之后）');
let beyondBad = 0;
const beyondDays = 3000;
for (let i = 0; i < beyondDays; i += 1) {
  const d = new Date(Date.UTC(2100, 0, 1 + i)).toISOString().slice(0, 10);
  if (matches(expr(primeExpr), d, ctx) !== isPrime(dayIndex(d))) beyondBad += 1;
}
console.log(`  抽样 ${beyondDays} 天（√n 超出枚举上界 ${root}）：偏差 ${beyondBad} 处`);
console.log(
  `  ${beyondBad > 0 ? '❌ 会误判——表达式是「按当前范围硬编码」的' : '✅ 碰巧一致'}`,
);
console.log('  → 这是「有界枚举」的固有代价，不是引擎的缺陷。\n');

// ─────────────────────────────────────────────────────────────
// 尝试 4：不枚举，直接表达？
// ─────────────────────────────────────────────────────────────
console.log('【尝试 4】不枚举，直接表达「n 是质数」');
console.log('  需要：∃ d ∈ [2, √n]，n mod d == 0');
console.log('  引擎的能力边界：');
console.log('    ✓ 固定 d 的「n mod d == 0」（用 = 和 mod）');
console.log('    ✓ 固定 d² 的「d² ≤ n」（用 <= 和 *）');
console.log('    ✗ 绑定变量 d（没有变量绑定 / lambda）');
console.log('    ✗ 生成整数序列（数值层没有 range / list）');
console.log('    ✗ 遍历（没有迭代 / 递归原语）');
console.log('  → 固定 d 可以，遍历 d 不行 → 只能枚举。\n');

console.log('【尝试 5】加个 sqrt 就能算了吗？');
console.log('  就算有了 sqrt，仍需遍历 2..√n，仍需变量绑定。');
console.log('  → 缺的不是 sqrt，是「遍历」。\n');

// ─────────────────────────────────────────────────────────────
// 汇总
// ─────────────────────────────────────────────────────────────
console.log('════════ 汇总 ════════\n');
console.log('  ✅ 能表达（有界枚举）：');
console.log('     day-of-month 是质数      197 字符');
console.log(`     day-index 是质数（1970~2100）${primeExpr.length} 字符`);
console.log();
console.log('  ❌ 不能表达（需要「绑定 + 遍历」）：');
console.log('     任意 n 的质数性（无界）');
console.log('     完全平方数');
console.log('     「存在因子」「没有因子」类谓词');
console.log('     任何无界递归 / 迭代谓词');
console.log();
console.log('  一句话结论：');
console.log('     引擎的原语是「闭合公式」的闭包——固定算式可以，无界量化不行。');
console.log('     质数在有界域上可表达（枚举），在无界域上不可表达。');
console.log();
console.log('  对本工具的意义：');
console.log('     买药场景全部落在「闭合公式」里，没有一个需要量化。');
console.log('     所以「原语是否充沛」——对当前领域，充沛；对任意领域，不。');
