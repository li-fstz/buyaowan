/**
 * 穷举尝试：用现有原语的组合，看能否绕出那些「看起来表达不了」的模式。
 *
 * 重点验证：
 *   - shift 的语义是 p(date - n)，能否构造周期？
 *   - nth + unit 能否模拟「隔周」？
 *   - range 能否表达「连续 N 天」？
 */
import { parseExpr, matches, type RuleContext } from '../src/core/expr.ts';

const ctx: RuleContext = {
  ruleSets: {
    法定假日: '2027-01-31 ~ 2027-02-15',
    工作日: '(weekday 1 2 3 4 5)',
  },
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

function tryExpr(label: string, src: string, expect?: (d: string[]) => string) {
  try {
    const days = hit(src);
    const verdict = expect ? expect(days) : '';
    console.log(`  ${src}`);
    console.log(`    → ${days.length} 天命中：${days.slice(0, 12).join(' ')}`);
    if (verdict) console.log(`    ${verdict}`);
  } catch (e) {
    console.log(`  ${src}`);
    console.log(`    ❌ ${(e as Error).message}`);
  }
  console.log();
}

console.log('════════ 1. shift 的语义：p(date - n) ════════\n');
console.log('  (shift 每天 1) 应该 = date-1 也是每天 → 恒真');
tryExpr('shift 平移', '(shift 每天 1)');
console.log('  (shift (weekday 6) 7) = 上周一也是周六 → 恒真（周六的像集）');
tryExpr('shift  weekday', '(shift (weekday 6) 7)');
console.log('  (shift (weekday 6) 1) = 前一天是周六 → 即周日');
tryExpr('shift  weekday', '(shift (weekday 6) 1)');

console.log('════════ 2. 能不能用 shift 造「隔周」？ ════════\n');
console.log('  思路：nth 1 week 周六 → 每周第一个周六');
tryExpr('nth 1 week', '(nth 1 week 周六)');
console.log('  思路：nth 2 week 周六 → 每两周的周六？');
tryExpr('nth 2 week', '(nth 2 week 周六)');
console.log('  思路：(nth -1 week 周六) = 每周最后一个周六');
tryExpr('nth -1 week', '(nth -1 week 周六)');

console.log('════════ 3. range 能不能表达「连续 N 天」？ ════════\n');
console.log('  (range 2027-01-01 2027-01-05) = 5 天连续');
tryExpr('range', '(range 2027-01-01 2027-01-05)');
console.log('  每月 1 号起 5 天：(range 2027-01-01 2027-01-05) 只能写死一个月');
tryExpr('写死一个月', '(range 2027-01-01 2027-01-05)');

console.log('════════ 4. 每月最后一天 ════════\n');
console.log('  试试 day-of-month 28..31 —— 短月会漏');
tryExpr('day-of-month 28 29 30 31', '(day-of-month 28 29 30 31)');

console.log('════════ 5. 节假日后第一个工作日 ════════\n');
console.log('  思路：(shift 法定假日 -1) = 法定假日前一天');
tryExpr('shift 法定假日', '(shift 法定假日 -1)');
console.log('  思路：想要「法定假日之后的第一个工作日」，需要 successor 概念');
tryExpr('尝试', '(! 法定假日)');

console.log('════════ 6. 「晚于某日期」 ════════\n');
console.log('  现有原语只有「等于」，没有比较');
tryExpr('试 range', '(range 2027-01-01 2027-12-31)');
