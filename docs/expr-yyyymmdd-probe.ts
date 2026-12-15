/**
 * 探针二：「yyyymmdd 这个 8 位整数是不是质数」能不能表达？
 *
 * 上一轮测的是「某天的 day-index 是不是质数」——那需要选一个基准日。
 * 但字面读法是：把日期写成 8 位数字（20270131），这个数字本身是不是质数。
 *
 * 这里有两个技术问题：
 *   1. 紧凑日期格式 20270131 在表达式里能不能用
 *   2. 能不能从 year/month/day 拼出 20270131 这个数，再判它的质数性
 */
import { parseExpr, matches, type RuleContext } from '../src/core/expr.ts';

const ctx: RuleContext = {
  ruleSets: {},
  today: '2026-12-12',
  cache: new Map(),
  stack: [],
};

const expr = (s: string) => ({ source: s, node: parseExpr(s).node });

const isPrime = (n: number): boolean => {
  if (n < 2) return false;
  for (let i = 2; i * i <= n; i += 1) if (n % i === 0) return false;
  return true;
};

console.log('══════════════════════════════════════════════════════════');
console.log('  探针二：yyyymmdd 这个数是不是质数');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────────────────────
// 问题 1：紧凑日期格式 20270131 —— 已停用，现在是整数
// ─────────────────────────────────────────────────────────────
console.log('【问题 1】紧凑日期格式 20270131');
console.log('  决策：日期字面值必须带横杠；8 位数字是纯整数\n');

const compactTests: [string, string][] = [
  ['20270131', '2027-01-31'],
  ['20270101', '2027-01-01'],
  ['20271231', '2027-12-31'],
];
for (const [src] of compactTests) {
  try {
    matches(expr(src), '2027-01-31', ctx);
    console.log(`  ${src} 作为规则 → 竟然没报错？`);
  } catch (e) {
    console.log(`  ${src} 作为规则 → ${(e as Error).message}`);
  }
}
console.log('  → 报错信息直接给出正确写法，用户照抄即可。\n');

// ─────────────────────────────────────────────────────────────
// 问题 2：能不能拼出 yyyymmdd 这个数？
// ─────────────────────────────────────────────────────────────
console.log('【问题 2】从 year/month/day 拼出 8 位数');
console.log('  思路：yyyymmdd = year×10000 + month×100 + day\n');

const yyyymmdd = '(+ (* (year) 10000) (* (month-of-year) 100) (day-of-month))';
console.log(`  表达式：${yyyymmdd}\n`);

// 用「和已知值相等」来验证拼出来的数对不对
const probes: [string, string, number][] = [
  ['2027-01-31', '20270131', 20270131],
  ['2027-12-25', '20271225', 20271225],
  ['2026-02-28', '20260228', 20260228],
  ['2028-02-29', '20280229', 20280229],
];
let buildOk = true;
for (const [date, expected, want] of probes) {
  const got = matches(expr(`(= ${yyyymmdd} ${want})`), date, ctx);
  if (!got) buildOk = false;
  console.log(`  ${date} → ${expected}  ${got ? '✅' : '❌'}`);
}
console.log(`  ${buildOk ? '✅ 拼接正确（闰年 2028-02-29 也对）' : '❌ 有偏差'}\n`);

// ─────────────────────────────────────────────────────────────
// 问题 3：判 yyyymmdd 的质数性
// ─────────────────────────────────────────────────────────────
console.log('【问题 3】yyyymmdd 是质数吗');
console.log('  判据：n 是质数 ⟺ n ≥ 2 且 ∀质数p( p² ≤ n → n mod p ≠ 0 )');
console.log('        每个分支带自己的 p² ≤ n 条件（用 = 和 <= 和 * 都能写）\n');

const MAXN = 20991231; // 2099-12-31
const root = Math.floor(Math.sqrt(MAXN));
const primes: number[] = [];
for (let i = 2; i <= root; i += 1) if (isPrime(i)) primes.push(i);

console.log(`  n 的取值范围：19700101 ~ ${MAXN}`);
console.log(`  √${MAXN} ≈ ${root} → 需要枚举 ${primes.length} 个质因数\n`);

const N = yyyymmdd;
const primeExpr = `(& (> ${N} 1) (! (| ${primes
  .map((p) => `(& (<= ${p * p} ${N}) (= (mod ${N} ${p}) 0))`)
  .join(' ')})))`;

console.log(`  表达式长度：${primeExpr.length} 字符，${primes.length} 个分支`);
console.log(`  前 150 字符：${primeExpr.slice(0, 150)}…\n`);

const compiled = expr(primeExpr);
const t0 = Date.now();

// 验证一批具体日期
console.log('  抽样验证：');
const samples = [
  '2027-01-31', '2027-01-02', '2027-02-15', '2027-03-08', '2027-06-11',
  '2026-11-13', '2026-07-04', '2028-02-29', '2027-12-25', '2027-04-27',
];
for (const d of samples) {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  const dd = Number(d.slice(8, 10));
  const n = y * 10000 + m * 100 + dd;
  const got = matches(compiled, d, ctx);
  const want = isPrime(n);
  console.log(`    ${d} → ${n}  引擎=${String(got).padEnd(5)} 真实=${String(want).padEnd(5)} ${got === want ? '✅' : '❌'}`);
}

// 大范围全量验证
console.log('\n  全量验证 1970-01-01 ~ 2099-12-31：');
let mismatch = 0;
let primeHits = 0;
let count = 0;
for (let t = Date.UTC(1970, 0, 1); t <= Date.UTC(2099, 11, 31); t += 86400000) {
  const d = new Date(t).toISOString().slice(0, 10);
  const n = Number(d.slice(0, 4)) * 10000 + Number(d.slice(5, 7)) * 100 + Number(d.slice(8, 10));
  const got = matches(compiled, d, ctx);
  if (got) primeHits += 1;
  count += 1;
  if (got !== isPrime(n)) {
    if (mismatch < 5) console.log(`    ❌ ${d} (${n}): 引擎 ${got}，真实 ${isPrime(n)}`);
    mismatch += 1;
  }
}
console.log(`    ${count} 天全量：yyyymmdd 是质数的有 ${primeHits} 天，偏差 ${mismatch} 处`);
console.log(`    ${mismatch === 0 ? '✅ 完全正确' : '❌ 有偏差'}`);
console.log(`    耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒\n`);

// ─────────────────────────────────────────────────────────────
// 汇总
// ─────────────────────────────────────────────────────────────
console.log('════════ 汇总 ════════\n');
console.log('  ✅ 8 位数字在数值层就是整数（yyyymmdd）');
console.log('  ✅ 能从 year/month/day 拼出 yyyymmdd 这个数');
console.log('  ✅ 能判它的质数性（有界枚举，每个分支带自己的 p² ≤ n）');
console.log('  ⛔ 紧凑日期写法已停用——日期字面值必须带横杠');
console.log();
console.log('  与上一轮的关系：');
console.log('    上轮测的是「day-index 是质数」——需要选基准日，且数值与日期脱钩');
console.log('    这轮测的是「yyyymmdd 是质数」——数字直接由日期构成，无基准日');
console.log('    后者更贴近字面意思，也更能说明数值层的组合性。');
console.log();
console.log('  代价对比：');
console.log('    day-index 质数判定   47483 天范围  → 3588 字符 / 47 个分支');
console.log(`    yyyymmdd 质数判定   ${count} 天范围  → ${primeExpr.length} 字符 / ${primes.length} 个分支`);
console.log('    → 数值范围越大，枚举分支越多。这是「无界量化不可表达」的代价。');
