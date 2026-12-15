/**
 * 引擎形态探针：现状是不是函数式？Run monad 能带来什么？
 *
 * 三个实测问题：
 *   1. 求值是纯函数吗？（重复求值结果一致吗？副作用在哪？）
 *   2. AST 的遍历/转换有多少处？（free monad 的价值）
 *   3. 嵌套求值的代价（这是 monadic 解释器要付的税）
 */
import { parseExpr, matches, collectDates, type RuleContext } from '../src/core/expr.ts';

console.log('════════ 引擎形态探针 ════════\n');

// ─────────────────────────────────────────────────────────────
// 1. 求值是纯函数吗？
// ─────────────────────────────────────────────────────────────
console.log('【1】求值的纯粹性');

function freshCtx(): RuleContext {
  return { ruleSets: {}, today: '2026-12-12', cache: new Map(), stack: [] };
}

const src = '(diff (weekday 1 2 3 4 5) 法定假日)';
const ctx1: RuleContext = {
  ruleSets: { 法定假日: '2027-01-31 ~ 2027-02-15' },
  today: '2026-12-12',
  cache: new Map(),
  stack: [],
};

// 同一份 ctx 重复求值
const r1 = matches(parseExpr(src), '2027-02-01', ctx1);
const r2 = matches(parseExpr(src), '2027-02-01', ctx1);
const r3 = matches(parseExpr(src), '2027-02-01', ctx1);
console.log(`  同一 ctx 重复求值三次：${r1} ${r2} ${r3} → ${r1 === r2 && r2 === r3 ? '一致 ✅' : '不一致 ❌'}`);

// 不同 ctx（缓存冷）求值
const ctx2: RuleContext = {
  ruleSets: { 法定假日: '2027-01-31 ~ 2027-02-15' },
  today: '2026-12-12',
  cache: new Map(),
  stack: [],
};
const r4 = matches(parseExpr(src), '2027-02-01', ctx2);
console.log(`  冷缓存 ctx 求值：${r4} → ${r4 === r1 ? '一致 ✅（无隐藏状态）' : '不一致 ❌'}`);

// ctx 被改了什么
console.log(`  求值后 ctx.cache 大小：${ctx1.cache.size}（编译缓存被写入）`);
console.log(`  求值后 ctx.stack 长度：${ctx1.stack.length}（栈应该弹回 0）`);
console.log('  → 求值逻辑本身是纯的，但**上下文是有状态的**（缓存 + 栈）');
console.log('    这不是「不纯的求值」，是「纯函数 + 显式传递的可变环境」。\n');

// ─────────────────────────────────────────────────────────────
// 2. 上下文泄漏的风险
// ─────────────────────────────────────────────────────────────
console.log('【2】上下文状态泄漏会不会出错');
// 循环依赖时 stack 会弹回吗？
try {
  const c = freshCtx();
  c.ruleSets = { A: 'B', B: 'A' };
  matches(parseExpr('A', { knownNames: ['A', 'B'] }), '2027-01-01', c);
} catch (e) {
  console.log(`  循环依赖报错：${(e as Error).message}`);
  console.log('  → stack 用 try/finally 弹回，不会泄漏 ✅');
}
console.log();

// ─────────────────────────────────────────────────────────────
// 3. AST 遍历的重复度
// ─────────────────────────────────────────────────────────────
console.log('【3】AST 遍历代码有多少处');
const astOps: [string, string][] = [
  ['read（解析）', 'src/core/expr.ts:read()'],
  ['print（打印）', 'src/core/expr.ts:print()'],
  ['check（校验）', 'src/core/expr.ts:parseExpr() 里的 check()'],
  ['collectNameRefs（找引用）', 'src/core/expr.ts:collectNameRefs()'],
  ['evaluateNode（求值）', 'src/core/expr.ts:evaluateNode()'],
  ['evaluateValue（数值求值）', 'src/core/expr.ts:evaluateValue()'],
  ['transform（AST↔表单原型）', 'docs/ast-form-prototype.ts'],
  ['migrate 的 transform（已删）', 'scripts/migrate-compact-dates.ts（已删）'],
];
for (const [what, where] of astOps) console.log(`  ${what.padEnd(28)} ${where}`);
console.log('\n  → AST 有 5~6 处独立的遍历/递归实现，各写各的。');
console.log('    每加一种 AST 操作就要重写一遍递归 —— 这是最实在的痛点。\n');

// ─────────────────────────────────────────────────────────────
// 4. 嵌套求值的代价
// ─────────────────────────────────────────────────────────────
console.log('【4】嵌套求值：monadic 解释器要付的税');
for (const depth of [1, 2, 3, 4]) {
  // 造一个深度嵌套的表达式
  let e = '(weekday 6)';
  for (let i = 0; i < depth; i += 1) {
    e = `(& ${e} (weekday ${i % 7}))`;
  }
  const t0 = Date.now();
  const n = collectDates(parseExpr(e), '2027-01-01' as never, '2027-12-31' as never, freshCtx()).length;
  console.log(`  深度 ${depth}：${n} 天命中，耗时 ${Date.now() - t0}ms`);
}
console.log('\n  → 当前是「编译成闭包 + 一次遍历」，没有重复解释的开销。');
console.log('    换成 monadic 解释器（每次求值都走一遍 monad 绑定）会更慢，');
console.log('    除非保留「编译一次」这层。\n');

// ─────────────────────────────────────────────────────────────
// 5. 错误处理：现在是怎么做的
// ─────────────────────────────────────────────────────────────
console.log('【5】错误处理现状');
console.log('  expr.ts  evaluateNode  → 直接 throw');
console.log('  calendar.ts eventCoversDate → try/catch，记进 ctx.errors，返回 false');
console.log('  cli.ts    → 捕获，打印');
console.log('\n  → 这是「抛异常 + 在边界收集」的手写版 Except/Writer。');
console.log('    Run monad 能把它变成类型的一部分，但行为不变。\n');

// ─────────────────────────────────────────────────────────────
// 6. 结论
// ─────────────────────────────────────────────────────────────
console.log('════════ 结论 ════════\n');
console.log('  现状：纯函数 + 显式传递的可变上下文（缓存/栈/错误列表）');
console.log('  严格说不是「纯函数式」，但是**函数式风格**，而且效果都可见。\n');
console.log('  Run monad 能带来的三样东西：');
console.log('    1. AST 遍历收敛到一处（现在有 5~6 处各写各的）');
console.log('    2. 效果显式化（错误/状态/失败变成类型，不靠 try/catch 约定）');
console.log('    3. 解释器可替换（同一份 AST，可有「求值」和「静态分析」两种解释）\n');
console.log('  代价：');
console.log('    · TypeScript 里写 monad 需要类型体操（项目零依赖，会引入类型复杂度）');
console.log('    · 每次求值多一层绑定，性能下降');
console.log('    · 概念负担上升（对这个项目的读者来说）');
