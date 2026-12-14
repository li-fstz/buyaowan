/**
 * nth 原语的设计复核：找出真正的问题（而不是「week unit 退化」这种误判）。
 *
 * 复核维度：
 *   1. 各 unit 的语义是否一致
 *   2. 「第 k 个」的计数范围是否可预测
 *   3. 和新原语（week-index / in-cycle）是否重叠
 *   4. 边界是否有静默失败
 */
import { parseExpr, matches, collectDates, type RuleContext } from '../src/core/expr.ts';

const ctx: RuleContext = {
  ruleSets: { 工作日: '(weekday 1 2 3 4 5)' },
  today: '2026-12-12',
  cache: new Map(),
  stack: [],
};

const list = (src: string, from = '2027-01-01', to = '2027-03-31'): string[] =>
  collectDates(parseExpr(src), from as never, to as never, ctx);

console.log('══════ 1. 各 unit 的「第 k 个」计数范围 ══════\n');
console.log('  unit      单元大小   单元内最多能有几个「工作日」');
console.log('  week      7 天       5');
console.log('  month     28-31 天   23-23');
console.log('  quarter   90-92 天   65-65');
console.log('  year      365-366 天 261-262\n');

console.log('  → 同一个 k 在不同 unit 下的「可达性」差别巨大：');
console.log('     (nth 5 week 工作日)   恒有解 ✅');
console.log('     (nth 5 month 工作日)  恒有解 ✅');
console.log('     (nth 40 week 工作日)  恒假 ❌（一周最多 5 个工作日）');
console.log('     (nth 300 month 工作日) 恒假 ❌\n');

console.log('══════ 2. 静默失败：恒假的表达式看不出问题 ══════\n');
const silent: [string, string][] = [
  ['(nth 40 week 工作日)', '一周最多 5 个工作日，k=40 恒假'],
  ['(nth 2 week 周六)', '一周只有 1 个周六，k=2 恒假'],
  ['(nth 7 week 每天)', '一周有 7 天，k=7 = 周日 ✅'],
];
for (const [src, why] of silent) {
  const hits = list(src, '2027-01-01', '2027-12-31');
  console.log(`  ${src.padEnd(24)} → ${hits.length} 天命中   ${why}`);
}
console.log('\n  → 问题：恒假的表达式和「语法写错了」长得一模一样，用户无从分辨。');
console.log('    而 (nth 2 week 周六) 恰恰是「用户以为的意思」和「实际语义」的落差：');
console.log('    用户以为「第 2 个周六」= 隔周的周六，实际是「一周内的第 2 个周六」= 恒假。\n');

console.log('══════ 3. 计数起点：周从哪天开始？ ══════\n');
const wd = ['日', '一', '二', '三', '四', '五', '六'];
console.log('  (nth 1 week 工作日) 命中的日子：');
for (const d of list('(nth 1 week 工作日)', '2027-01-01', '2027-01-20')) {
  console.log(`    ${d} 周${wd[new Date(`${d}T00:00:00Z`).getUTCDay()]}`);
}
console.log('  → 周一为一周之始（ISO 惯例）。这个约定没在任何地方被强制说明，');
console.log('    只是代码里 unitWindow 的实现细节。\n');

console.log('══════ 4. 和新原语的重叠 ══════\n');
console.log('  (nth 1 week 周六)  ≡  (weekday 6)');
console.log('     —— 两者命中集合完全相同，第 1 个周六就是唯一的周六。');
console.log('  (nth 1 month 周六)  ≡  没有更简单的等价写法 ✅');
console.log('  (nth -1 month 周六) ≡  没有更简单的等价写法 ✅\n');
console.log('  → unit=week 且 p 是一周内唯一的谓词时，nth 退化成 weekday，');
console.log('    多余了一层间接。\n');

console.log('══════ 5. 真正值得改的点 ══════\n');
console.log('  A. 恒假无法区分');
console.log('     「写法错了」和「这个月恰好没有第 5 个周六」都是恒假。');
console.log('     → 需要一个办法让用户能自查。\n');
console.log('  B. 周的起点是隐式约定');
console.log('     周一还是周日起始，只在代码里，没在语法里。\n');
console.log('  C. unit=week 的表达力被 p 严重限制');
console.log('     p 必须是一周内能出现多次的谓词，才有实际意义。');
console.log('     而「一周内唯一的谓词」是最容易写出来的（周六、周日、每天…）。\n');
console.log('  D. 与 in-cycle / week-index 的分工没讲清');
console.log('     「每周第 2 个工作日」用 nth；');
console.log('     「隔周的周六」用 week-index + mod。');
console.log('     两个都能做「周期性定位」，但用户不知道该选哪个。');
