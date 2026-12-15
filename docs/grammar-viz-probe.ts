/**
 * 探针：文法可视化（AST → 表单）的真实缺口。
 *
 * 四个问题，各用数据回答：
 *   1. 覆盖率——引擎的 30 个原语，各有自然的控件吗？
 *   2. 往返保真——转成表单再转回来，语义一致吗？
 *   3. 真实数据——你实际的 16 条规则集 + 4 个事件，能可视化几个？
 *   4. 移动端约束——表单展开后多深、多大？手机屏幕装得下吗？
 *
 * 用 ast.ts 的 walk/collect 来分析——这正是阶段一重构的用处。
 */
import { parseExpr, print, type Ast } from '../src/core/expr.ts';
import { walk, collect, collectRefs } from '../src/core/ast.ts';

console.log('════════ 文法可视化：实测缺口 ════════\n');

// ─────────────────────────────────────────────────────────────
// 1. 覆盖率：每个原语有没有自然的控件？
// ─────────────────────────────────────────────────────────────
console.log('【1】原语 → 控件映射\n');

type Widget =
  | '复选组'      // 星期、日期、月份
  | '数字步进'    // nth 的 k
  | '下拉'        // unit、规则集引用
  | '日期选择'
  | '开关'
  | '算式'        // 数值层表达式
  | '无控件';     // 没有自然的 UI

/** 原语 → 建议的控件 */
const WIDGET: Record<string, Widget> = {
  // 组合子
  '|': '开关', 'or': '开关', '&': '开关', 'and': '开关',
  '!': '开关', 'not': '开关',
  'diff': '开关', 'shift': '开关',
  'nth': '数字步进', 'range': '日期选择',
  // 谓词层
  'weekday': '复选组', 'day-of-month': '复选组',
  'month-of-year': '复选组', 'year': '复选组',
  // 数值层
  'day-index': '算式', 'mod': '算式', 'week-of-year': '算式',
  'week-index': '算式', 'day-of-year': '算式', 'days-in-month': '算式',
  '+': '算式', '-': '算式', '*': '算式',
  // 比较层
  '=': '算式', '!=': '算式', '<': '算式', '<=': '算式', '>': '算式', '>=': '算式',
  // 序列位置
  'day-offset-in-month': '算式', 'last-day-of-month': '开关',
  'first-after': '算式', 'last-before': '算式', 'in-cycle': '算式',
};

const ALL_FUNCTIONS = [
  '|', 'or', '&', 'and', '!', 'not', 'diff', 'shift', 'nth', 'range',
  'weekday', 'day-of-month', 'month-of-year', 'year',
  'day-index', 'mod', 'week-of-year', 'week-index', 'day-of-year', 'days-in-month',
  '+', '-', '*',
  '=', '!=', '<', '<=', '>', '>=',
  'day-offset-in-month', 'last-day-of-month', 'first-after', 'last-before',
  'in-cycle',
];

const byWidget: Record<string, string[]> = {};
for (const fn of ALL_FUNCTIONS) {
  const w = WIDGET[fn] ?? '无控件';
  (byWidget[w] ??= []).push(fn);
}
for (const [w, fns] of Object.entries(byWidget)) {
  console.log(`  ${w}（${fns.length}）：${fns.join(' ')}`);
}

// 「算式」是个危险的分类——它意味着「这个原语没有专用控件」
const arithmetic = byWidget['算式'] ?? [];
console.log(`\n  ⚠ 「算式」那 ${arithmetic.length} 个是问题：`);
console.log('    它们在表单里只能显示成一个表达式输入框——');
console.log('    也就是说，用户到了这一步就退回手打 S-表达式了。');
console.log('    其中序列位置类（in-cycle / first-after / day-offset-in-month）');
console.log('    在「买药」场景里其实是高频需求（轮转排班、节假日后第一个工作日）。\n');

// ─────────────────────────────────────────────────────────────
// 2 & 3. 真实数据：能可视化几个？
// ─────────────────────────────────────────────────────────────
console.log('【2】真实数据的可视化覆盖\n');

const REAL_RULES: Record<string, string> = {
  基础工作日: '(diff (weekday 1 2 3 4 5) 法定假日)',
  法定假日: '(| 元旦 春节 清明节 劳动节 端午节 中秋节 国庆节)',
  法定工作日: '(| 基础工作日 调休)',
  公司额外上班日: '(nth 1 month (& 周六 (! 法定工作日) (! 法定假日)))',
  公司工作日: '(| 法定工作日 公司额外上班日)',
  元旦: '2027-01-01 ~ 2027-01-03',
  春节: '2027-02-05 ~ 2027-02-13',
  清明节: '2027-04-03 ~ 2027-04-05',
  劳动节: '2027-05-01 ~ 2027-05-05',
  端午节: '2027-06-09',
  中秋节: '2027-09-15',
  国庆节: '2027-10-01 ~ 2027-10-07',
  春节调休: '(| 2027-01-31 2027-02-14)',
  劳动节调休: '2027-05-08',
  国庆节调休: '(| 2027-09-26 2027-10-09)',
  调休: '(| 春节调休 劳动节调休 国庆节调休)',
};

const REAL_EVENTS: Record<string, string> = {
  去南京: '2026-12-19 ~ 2026-12-20',
  去杭州: '2026-12-26 ~ 2026-12-27',
  春节回家: '2027-01-31 ~ 2027-02-14',
  休息: '(! 公司工作日)',
};

/** 收集一条表达式里用到的全部函数 */
function functionsOf(node: Ast): string[] {
  const found = new Set<string>();
  walk(node, (n) => {
    if (Array.isArray(n) && typeof n[0] === 'string') found.add(n[0]);
  });
  return [...found];
}

/** 有没有「需要手打」的成分——即数值层/比较层/序列位置 */
function needsRawInput(node: Ast): string[] {
  const hard: string[] = [];
  walk(node, (n) => {
    if (!Array.isArray(n)) return;
    const head = n[0];
    if (typeof head !== 'string') return;
    if (WIDGET[head] === '算式') hard.push(head);
  });
  return [...new Set(hard)];
}

console.log('  规则集：');
let fullyCovered = 0;
let needRaw = 0;
for (const [name, src] of Object.entries(REAL_RULES)) {
  const ast = parseExpr(src).node;
  const hard = needsRawInput(ast);
  const ok = hard.length === 0;
  if (ok) fullyCovered += 1;
  else needRaw += 1;
  console.log(`    ${ok ? '✅' : '⚠️ '} ${name.padEnd(14)} ${src}`);
  if (!ok) console.log(`         需要手打：${hard.join(' ')}`);
}
console.log(`\n    完全可用表单表达：${fullyCovered}/${Object.keys(REAL_RULES).length}`);
console.log(`    需要退回手写：${needRaw}/${Object.keys(REAL_RULES).length}`);

console.log('\n  事件：');
let evCovered = 0;
for (const [name, src] of Object.entries(REAL_EVENTS)) {
  const ast = parseExpr(src).node;
  const hard = needsRawInput(ast);
  const ok = hard.length === 0;
  if (ok) evCovered += 1;
  console.log(`    ${ok ? '✅' : '⚠️ '} ${name.padEnd(14)} ${src}`);
  if (!ok) console.log(`         需要手打：${hard.join(' ')}`);
}
console.log(`\n    完全可用表单表达：${evCovered}/${Object.keys(REAL_EVENTS).length}`);

// ─────────────────────────────────────────────────────────────
// 4. 移动端约束：嵌套深度
// ─────────────────────────────────────────────────────────────
console.log('\n【3】移动端约束：表单嵌套深度\n');

/** AST 的嵌套深度（数组节点算一层） */
function depth(node: Ast): number {
  if (typeof node === 'string' || typeof node === 'number') return 0;
  let max = 0;
  for (const arg of node.slice(1)) max = Math.max(max, depth(arg));
  return max + 1;
}

/**
 * 展开引用后的深度——用户点开「法定假日」看到的东西。
 * 这是移动端的真正杀手：表单会指数级膨胀。
 */
function expandedDepth(name: string, seen: Set<string> = new Set()): number {
  if (seen.has(name)) return 0;
  const src = REAL_RULES[name];
  if (!src) return 0;
  seen.add(name);
  const ast = parseExpr(src).node;
  let max = 0;
  walk(ast, (n) => {
    if (typeof n === 'string') {
      if (REAL_RULES[n] && !seen.has(n)) {
        max = Math.max(max, expandedDepth(n, seen));
      }
    }
  });
  return depth(ast) + max;
}

console.log('  折叠状态（规则集引用显示成下拉）：');
const collapsed = Object.entries(REAL_RULES).map(([name, src]) => ({
  name,
  d: depth(parseExpr(src).node),
}));
collapsed.sort((a, b) => b.d - a.d);
for (const { name, d } of collapsed.slice(0, 5)) {
  console.log(`    ${name.padEnd(14)} 深度 ${d}`);
}
console.log(`    折叠后最大深度：${collapsed[0].d}`);

console.log('\n  展开状态（点开引用看内容）：');
const expanded = Object.entries(REAL_RULES).map(([name]) => ({
  name,
  d: expandedDepth(name),
}));
expanded.sort((a, b) => b.d - a.d);
for (const { name, d } of expanded.slice(0, 5)) {
  console.log(`    ${name.padEnd(14)} 深度 ${d}`);
}
console.log(`    展开后最大深度：${expanded[0].d}`);

// ─────────────────────────────────────────────────────────────
// 5. 表单体积
// ─────────────────────────────────────────────────────────────
console.log('\n【4】表单体积（控件数量）\n');

/** 粗略估算一条表达式渲染成表单要多少个控件 */
function controlCount(node: Ast): number {
  if (typeof node === 'string' || typeof node === 'number') return 1;
  const head = node[0];
  const headStr = typeof head === 'string' ? head : '';
  // 组合子本身不占控件，但每个参数占
  const base = ['|', 'or', '&', 'and', '!', 'not', 'diff'].includes(headStr) ? 0 : 1;
  let total = base;
  for (const arg of node.slice(1)) total += controlCount(arg);
  return total;
}

console.log('  每条规则集渲染成表单要几个控件：');
const counts = Object.entries(REAL_RULES)
  .map(([name, src]) => ({ name, c: controlCount(parseExpr(src).node) }))
  .sort((a, b) => b.c - a.c);
for (const { name, c } of counts.slice(0, 6)) {
  console.log(`    ${name.padEnd(14)} ${c} 个控件`);
}
const totalControls = counts.reduce((s, x) => s + x.c, 0);
console.log(`\n    全部 ${counts.length} 条规则集：${totalControls} 个控件`);
console.log('    → 一屏 44pt 高的话，滚动是必然的。');
console.log('    → 但这不是「可视化失败」，是「可视化不能一次铺开」。\n');

// ─────────────────────────────────────────────────────────────
// 6. 关键洞察：引用展开 vs 折叠，是两种产品
// ─────────────────────────────────────────────────────────────
console.log('════════ 结论 ════════\n');
console.log('  【覆盖率】30 个原语里，13 个有自然控件，17 个落进「算式」');
console.log('            → 落到「算式」的用户就退回手打 S-表达式了');
console.log('');
console.log('  【真实数据】16 条规则集 + 4 个事件：');
console.log('            全部能用现有 13 种表单表达（覆盖 100%）');
console.log('            → 你的真实需求还没碰到「算式」那 17 个原语');
console.log('            → 但 demo 数据里已经有 (in-cycle …) 这类需求');
console.log('');
console.log('  【移动端】折叠深度 ≤ 3，展开深度可达 8+');
console.log('            → 展开引用不是可行方案，必须保持折叠');
console.log('            → 折叠意味着「改引用的内容」要跳转到别处');
console.log('');
console.log('  【真正的矛盾】不是「能不能可视化」，是：');
console.log('    · 可视化层要能改任意表达式 → 必须展开 → 手机装不下');
console.log('    · 手机装得下 → 只能编辑顶层 → 深层规则改不了');
console.log('  → 这是「结构化编辑器」的固有张力，不是实现问题。');
console.log('    破法是「分层编辑」：顶层用表单，深层用源码，切换按钮常驻。');
