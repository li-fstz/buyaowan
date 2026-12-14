/**
 * 最后一类可能：有限窗口枚举能不能兜底？
 * 以及「写死 N 天」的规模代价。
 */
import { parseExpr, matches, type RuleContext } from '../src/core/expr.ts';

const ctx: RuleContext = {
  ruleSets: { 法定假日: '2027-01-31 ~ 2027-02-15', 工作日: '(weekday 1 2 3 4 5)' },
  today: '2026-12-12',
  cache: new Map(),
  stack: [],
};
const expr = (s: string) => ({ source: s, node: parseExpr(s).node });

function hit(src: string, days = 200): string[] {
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.UTC(2026, 11, 12 + i)).toISOString().slice(0, 10);
    if (matches(expr(src), d, ctx)) out.push(d);
  }
  return out;
}

console.log('════════ 兜底方案：写死日期 ════════\n');

// 「隔周休」：手写 2027 年所有单周周六
const oddWeeksSat: string[] = [];
for (let i = 0; i < 200; i++) {
  const d = new Date(Date.UTC(2026, 11, 12 + i));
  const iso = d.toISOString().slice(0, 10);
  if (d.getUTCDay() === 6) {
    // ISO 周数
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const dayNum = (t.getUTCDay() + 6) % 7;
    t.setUTCDate(t.getUTCDate() - dayNum + 3);
    const firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
    const week = 1 + Math.round((t.getTime() - firstThursday.getTime()) / (7 * 86400000));
    if (week % 2 === 1) oddWeeksSat.push(iso);
  }
}
console.log('隔周休（奇数周周六）需要写死的日期：');
console.log(`  ${oddWeeksSat.length} 个日期 → 表达式长度约 ${oddWeeksSat.join(' ').length + 10} 字符`);
console.log(`  前 8 个：${oddWeeksSat.slice(0, 8).join(' ')}`);
console.log('  → 一年就几十个，两年上百个。手工维护 = 每年重写一遍。');
console.log('  → 而且这是「写死」，明年自动失效。');
console.log();

console.log('════════ 兜底方案：规则集 + 逐个 shift 累加 ════════\n');
// 试试用 shift 累加构造周期：base 是某一天，之后每 14 天
console.log('  思路：想要「每 14 天一次」，需要「距基准日第几天 % 14 == 0」');
console.log('  现有原语没有：');
console.log('    - 没有「距某基准日的天数」这个量');
console.log('    - 没有取模运算');
console.log('    - shift 只能整体平移固定天数，不能按天递增');
const attempts = [
  '(shift 2027-01-03 14)',
  '(shift (range 2027-01-01 2027-01-01) 14)',
  '(| (shift 2027-01-03 14) (shift 2027-01-03 28))',
];
for (const a of attempts) {
  try {
    const d = hit(a, 60);
    console.log(`  ${a}`);
    console.log(`    → ${d.length} 天：${d.slice(0, 8).join(' ')}`);
  } catch (e) {
    console.log(`  ${a}\n    ❌ ${(e as Error).message}`);
  }
}
console.log();

console.log('════════ 汇总：现有原语的语义闭包 ════════\n');
console.log('  能表达的（都是「日历投影」类）：');
console.log('    ✅ 星期几         (weekday 1 2 3 4 5)');
console.log('    ✅ 每月几号       (day-of-month 5 20)');
console.log('    ✅ 几月           (month-of-year 2)');
console.log('    ✅ 哪年           (year 2027)');
console.log('    ✅ 固定区间       2027-01-31 ~ 2027-02-15');
console.log('    ✅ 区间内第 k 个  (nth 1 month 周六)');
console.log('    ✅ 整体平移       (shift p n)');
console.log('    ✅ 集合运算       | & ! diff');
console.log('    ✅ 引用规则集     （级联）');
console.log();
console.log('  表达不了的（都是「序列位置」或「比较」类）：');
console.log('    ❌ 第几周 / 隔周     需要 week-of-year');
console.log('    ❌ 距基准日第几天     需要 day-index');
console.log('    ❌ 取模 / 循环        需要 mod');
console.log('    ❌ 每月最后一天       需要 last-day-of-month');
console.log('    ❌ 每月第 k 天起 N 天  需要「月内区间」');
console.log('    ❌ 大于某日期         需要比较运算');
console.log('    ❌ 某集合后的第一个   需要 successor');
console.log('    ❌ 季度               unit 不支持');
