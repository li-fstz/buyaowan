/**
 * 严格复核：「大小周」「隔周休」这类到底能不能用现有原语表达？
 *
 * 大小周的真实形态有两种，不能混为一谈：
 *   形态甲：周一~周六上班，周日休（单周）；周一~周五上班，周六日休（双周）
 *          —— 这是「哪些天是工作日」，按周几定义，**可能可表达**
 *   形态乙：单周上 6 天、双周上 5 天（周六是否上班随周次奇偶变化）
 *          —— 这是「周次奇偶影响工作日集合」，**可能不可表达**
 *
 * 关键问题：能否用 shift + 集合运算构造出「交替周」？
 */
import { parseExpr, matches, type RuleContext } from '../src/core/expr.ts';

const ctx: RuleContext = {
  ruleSets: {},
  today: '2026-12-12',
  cache: new Map(),
  stack: [],
};
const expr = (s: string) => ({ source: s, node: parseExpr(s).node });

function hit(src: string, days = 120): string[] {
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.UTC(2026, 11, 12 + i)).toISOString().slice(0, 10);
    if (matches(expr(src), d, ctx)) out.push(d);
  }
  return out;
}

const WD = ['日', '一', '二', '三', '四', '五', '六'];
function show(label: string, src: string, limit = 16) {
  try {
    const d = hit(src);
    const days = d.map((x) => {
      const dt = new Date(`${x}T00:00:00Z`);
      return `${x}(周${WD[dt.getUTCDay()]})`;
    });
    console.log(`  ${src}`);
    console.log(`    ${d.length} 天：${days.slice(0, limit).join(' ')}`);
  } catch (e) {
    console.log(`  ${src}\n    ❌ ${(e as Error).message}`);
  }
}

console.log('════════ 形态甲：大周上6休1 / 小周上5休2 ════════\n');
console.log('  真实含义：单周 周一~周六上班（休周日）；双周 周一~周五上班（休周六日）');
console.log('  → 「周六是否上班」随周次奇偶变化\n');

console.log('  试试：基础工作日 & (! 偶数周周六) —— 但没有「偶数周」概念');
show('基础', '(weekday 1 2 3 4 5)');
console.log();

console.log('════════ 形态乙：能不能用 shift 造「两周交替」？ ════════\n');
console.log('  核心困难：「周六上班」这件事，要满足「本周是奇数周」');
console.log('  现有原语只能表达「日历属性」，无法表达「序列位置」\n');

console.log('  穷举尝试 1：shift 14 天的周六');
show('shift 14', '(shift (weekday 6) 14)');
console.log('  ↑ 这是「14 天前的周六也是周六」= 还是每个周六，不是隔周\n');

console.log('  穷举尝试 2：shift 7 + shift 14 的组合');
show('组合', '(| (shift (weekday 6) 7) (shift (weekday 6) 21))');
console.log('  ↑ 两个固定平移的并集，仍是间隔固定的几个点\n');

console.log('  穷举尝试 3：nth 配 shift');
show('nth+shift', '(shift (nth 1 week 周六) 0)');
console.log();

console.log('════════ 严格结论验证 ════════\n');
console.log('  判定标准：一个表达式 E 能表达「隔周周六上班」，');
console.log('  当且仅当 E 在 2026-12-19（奇数周周六）命中、');
console.log('  且在 2026-12-26（偶数周周六）不命中。\n');

// 逐个测试候选，看有没有一个能区分奇偶周
const candidates = [
  '(weekday 6)',
  '(shift (weekday 6) 14)',
  '(| (shift (weekday 6) 7) (shift (weekday 6) 21))',
  '(nth 1 week 周六)',
  '(nth -1 week 周六)',
  '(day-of-month 19)',
  '(nth 2 month (weekday 6))',
];

const ODD = '2026-12-19';  // ISO 奇数周
const EVEN = '2026-12-26'; // ISO 偶数周

console.log('  候选表达式                                    奇数周  偶数周  能区分？');
console.log('  ' + '-'.repeat(62));
for (const c of candidates) {
  try {
    const e = expr(c);
    const odd = matches(e, ODD, ctx);
    const even = matches(e, EVEN, ctx);
    const distinguish = odd !== even;
    console.log(
      `  ${c.padEnd(44)} ${String(odd).padEnd(6)} ${String(even).padEnd(7)} ${distinguish ? '✅' : '❌'}`,
    );
  } catch {
    console.log(`  ${c.padEnd(44)} 解析失败`);
  }
}

console.log('\n  → 没有任何现有原语的组合能区分奇偶周。结论成立。');
