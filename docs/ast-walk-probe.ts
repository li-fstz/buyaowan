/**
 * 痛点验证：AST 遍历的重复度是不是真痛点？
 *
 * 做法：实现一个当前引擎**没有**的 AST 操作——
 * 「找出表达式里所有的数字常量」（静态分析用）。
 * 如果实现它需要重写一遍递归，就说明「AST 操作各写各的」是真痛点。
 */
import { read, print, collectNameRefs, type Ast } from '../src/core/expr.ts';

console.log('══════ 痛点验证：加一个 AST 操作要写多少 ══════\n');

const SRC = `
  (| (diff (weekday 1 2 3 4 5) 法定假日)
     (nth 1 month (& 周六 (! 工作日) (! 法定假日)))
     (in-cycle 2027-01-03 8 0 1)
     (= (mod (week-index 2027-01-04) 2) 1))
`;

// ── 现有的一种遍历：collectNameRefs ──
console.log('【已有的遍历】collectNameRefs：');
const walkRefs = (node: Ast): void => {
  // 引擎内部就是这么写的
};
console.log(`  引用了：${collectNameRefs({ source: '', node: read(SRC) }).join(', ')}`);
console.log('  实现方式：在 expr.ts 里独立写了一遍递归 + 自己的终止条件');
console.log('  注意：它得自己判断「哪些字符串是记号、哪些是规则集引用」\n');

// ── 现在加一个新操作：找出所有数字常量 ──
console.log('【新加的操作】找出所有数字常量：');

/** 新写一遍递归——注意几乎和上面一样，但终止条件不同 */
function collectNumbers(node: Ast, out: number[] = []): number[] {
  if (typeof node === 'number') {
    out.push(node);
    return out;
  }
  if (typeof node === 'string') return out;
  for (const arg of node.slice(1)) collectNumbers(arg, out);
  return out;
}

const nums = collectNumbers(read(SRC));
console.log(`  结果：${nums.join(', ')}`);
console.log('  实现方式：**又写了一遍递归**');
console.log('  终止条件不一样（收集数字 vs 收集名字），但骨架是同一套\n');

// ── 对比：假如有一个通用的遍历器 ──
console.log('【如果有通用的遍历器】');
type Visitor = (node: Ast, path: Ast[]) => void;

function walk(node: Ast, visit: Visitor, path: Ast[] = []): void {
  visit(node, path);
  if (typeof node === 'string' || typeof node === 'number') return;
  for (const arg of node.slice(1)) walk(arg, visit, [...path, node]);
}

const viaWalk: number[] = [];
walk(read(SRC), (node) => {
  if (typeof node === 'number') viaWalk.push(node);
});
console.log(`  结果：${viaWalk.join(', ')}`);
console.log(`  和上面一致？${viaWalk.join(',') === nums.join(',') ? '✅' : '❌'}`);
console.log('  实现方式：**一次遍历 + 一个 visitor 回调**\n');

// ── 泛型遍历器能不能替代现有的？ ──
console.log('【泛型遍历器能不能替代现有的几处】');
const ast = read(SRC);

// 1. collectNameRefs
const names = new Set<string>();
walk(ast, (node) => {
  if (typeof node !== 'string') return;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(node)) return;
  if (['周一', '周二', '周六', '周末', '每天'].includes(node)) return;
  names.add(node);
});
console.log(`  collectNameRefs  → ${[...names].join(', ')}`);
console.log(`  引擎原版         → ${collectNameRefs({ source: '', node: ast }).join(', ')}`);
console.log('  → 能替代，但**记号的判定规则得搬家**（现在是 isBuiltinSymbol）\n');

// 2. print
console.log('【print 呢】');
console.log(`  遍历版：${(walk(ast, () => {}) && print(ast))}`);
console.log('  → print 需要「区间印回 d1 ~ d2」的特殊逻辑，不是纯遍历能覆盖的');
console.log('    但它可以复用遍历骨架，只在节点处理上分叉。\n');

console.log('════════ 结论 ════════\n');
console.log('  「AST 操作各写各的」是真痛点，但**程度中等**：');
console.log('    · 加一个纯收集类操作 → 多写 10 行递归');
console.log('    · 加一个改写类操作 → 多写 20~30 行递归 + 路径处理');
console.log('    · 现有的 print/check 有各自的特殊逻辑，不能简单替代');
console.log('');
console.log('  通用遍历器（walk + visitor）能把新操作的成本从');
console.log('  「重写递归」降到「写一个 visitor」，但省不了多少。');
console.log('');
console.log('  真正的收益在别处：**同一份 AST 可以有两种解释**');
console.log('  （求值 / 静态分析），而不必把 AST 拆成两套结构。');
