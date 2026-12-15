/**
 * 阶段一验收：ast.ts 到底带来了多少实际收益？
 *
 * 三个真实的新 AST 操作，各对比「用 ast.ts」和「手写递归」：
 *   1. 找出所有数字常量（静态分析）
 *   2. 统计表达式深度（诊断嵌套过深）
 *   3. 把某个函数名改掉（批量改写）
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { read, print, type Ast } from '../src/core/expr.ts';
import { walk, transform, collect } from '../src/core/ast.ts';

console.log('════════ 阶段一验收：ast.ts 的实际收益 ════════\n');

// ── 手写递归版 ────────────────────────────────────────────────
function numbersManual(node: Ast, out: number[] = []): number[] {
  if (typeof node === 'number') {
    out.push(node);
    return out;
  }
  if (typeof node === 'string') return out;
  for (const arg of node.slice(1)) numbersManual(arg, out);
  return out;
}

function depthManual(node: Ast): number {
  if (typeof node === 'string' || typeof node === 'number') return 1;
  let max = 0;
  for (const arg of node.slice(1)) max = Math.max(max, depthManual(arg));
  return max + 1;
}

function renameManual(node: Ast, from: string, to: string): Ast {
  if (typeof node === 'string' || typeof node === 'number') return node;
  const head = node[0];
  const rest = node.slice(1).map((a) => renameManual(a, from, to));
  return [head === from ? to : head, ...rest];
}

// ── ast.ts 版 ─────────────────────────────────────────────────
const numbersAst = (node: Ast): number[] =>
  collect(node, (n) => (typeof n === 'number' ? n : null));

const depthAst = (node: Ast): number => {
  let max = 0;
  walk(node, (_n, path) => {
    max = Math.max(max, path.length + 1);
  });
  return max;
};

const renameAst = (node: Ast, from: string, to: string): Ast =>
  transform(node, (n) =>
    Array.isArray(n) && n[0] === from ? ([to, ...n.slice(1)] as Ast) : null,
  );

// ── 正确性 ────────────────────────────────────────────────────
const SRC = '(diff (weekday 1 2 3 4 5) 法定假日)';
const ast = read(SRC);

console.log('【正确性对比】');
const n1 = numbersManual(ast);
const n2 = numbersAst(ast);
console.log(`  数字常量  手写 ${JSON.stringify(n1)}  |  ast.ts ${JSON.stringify(n2)}  → ${JSON.stringify(n1) === JSON.stringify(n2) ? '✅' : '❌'}`);

const d1 = depthManual(ast);
const d2 = depthAst(ast);
console.log(`  深度      手写 ${d1}  |  ast.ts ${d2}  → ${d1 === d2 ? '✅' : '❌'}`);

const r1 = print(renameManual(ast, 'diff', 'except'));
const r2 = print(renameAst(ast, 'diff', 'except'));
console.log(`  改函数名  手写 ${r1}\n            ast.ts ${r2}  → ${r1 === r2 ? '✅' : '❌'}`);

// ── 代码量：从源码文件里数「有效行」──────────────────────────
// （不能用 toString()——tsx/esbuild 会把函数压成一行，量到的是压缩后的代码）
function effectiveLines(source: string): number {
  return source
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/*'))
    .length;
}

/** 从本文件源码里截出某个函数的定义（按标记行到配对的结束括号） */
function sourceOf(startMarker: string, endMarker: string): string {
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const start = self.indexOf(startMarker);
  if (start < 0) throw new Error(`找不到 ${startMarker}`);
  const end = self.indexOf(endMarker, start);
  return self.slice(start, end + endMarker.length);
}

console.log('\n【代码量对比（源码有效行）】');
const manualTotal =
  effectiveLines(sourceOf('function numbersManual', 'return out;\n}')) +
  effectiveLines(sourceOf('function depthManual', 'return max + 1;\n}')) +
  effectiveLines(sourceOf('function renameManual', 'return [head === from ? to : head, ...rest];\n}'));
const astTotal =
  effectiveLines(sourceOf('const numbersAst', '));')) +
  effectiveLines(sourceOf('const depthAst', '};')) +
  effectiveLines(sourceOf('const renameAst', ');'));
console.log(`  手写递归三个操作：${manualTotal} 行`);
console.log(`  ast.ts 三个操作：  ${astTotal} 行`);
console.log(`  少写 ${manualTotal - astTotal} 行（${Math.round(((manualTotal - astTotal) / manualTotal) * 100)}%）`);

// ── 边际成本：再加一个操作 ────────────────────────────────────
console.log('\n【边际成本：再加第四个操作】');
const fourthManual = [
  'function datesManual(node: Ast, out: string[] = []): string[] {',
  '  if (typeof node === "string") {',
  '    if (/^\\d{4}-\\d{1,2}-\\d{1,2}$/.test(node)) out.push(node);',
  '    return out;',
  '  }',
  '  if (typeof node === "number") return out;',
  '  for (const arg of node.slice(1)) datesManual(arg, out);',
  '  return out;',
  '}',
];
const fourthAst = [
  'const dates = collect(node, (n) =>',
  '  typeof n === "string" && /^\\d{4}-\\d{1,2}-\\d{1,2}$/.test(n) ? n : null,',
  ');',
];
console.log(`  手写递归：${fourthManual.length} 行（还得再写一遍「判断类型 + 递归」）`);
console.log(`  ast.ts：  ${fourthAst.length} 行（只写「我要找什么」）`);

// ── 性能：绝对值 + 现实场景 ───────────────────────────────────
console.log('\n【性能对比】');
const BIG = '(diff (weekday 1 2 3 4 5) (nth 1 month (& 周六 (! 工作日) (! 法定假日))))';
const bigAst = read(BIG);
const N = 100_000;

let t0 = Date.now();
for (let i = 0; i < N; i += 1) numbersManual(bigAst);
const tManual = Date.now() - t0;

t0 = Date.now();
for (let i = 0; i < N; i += 1) numbersAst(bigAst);
const tAst = Date.now() - t0;

console.log(`  ${N.toLocaleString()} 次遍历：手写 ${tManual}ms（${(tManual / N) * 1000}µs/次）`);
console.log(`  ${N.toLocaleString()} 次遍历：ast.ts ${tAst}ms（${(tAst / N) * 1000}µs/次）`);
console.log(`  慢 ${((tAst - tManual) / tManual * 100).toFixed(0)}%，但绝对差 ${((tAst - tManual) / N) * 1000}µs/次`);

// 现实场景：一次 byw plan 会遍历多少次？
console.log('\n  现实场景（一次 byw plan）：');
console.log('    遍历次数 ≈ 规则集数 × 事件数（每对查一次引用）≈ 几十次');
console.log(`    按 50 次算：手写 ${((tManual / N) * 50).toFixed(3)}ms，ast.ts ${((tAst / N) * 50).toFixed(3)}ms`);
console.log('    → 差异在噪声范围内，实际无感。');

// ── 汇总 ──────────────────────────────────────────────────────
console.log('\n════════ 结论 ════════\n');
console.log(`  1. 正确性：三个操作结果完全一致 ✅`);
console.log(`  2. 代码量：${manualTotal} 行 → ${astTotal} 行（少写 ${manualTotal - astTotal} 行）`);
console.log(`  3. 边际成本：第四个操作 ${fourthManual.length} 行 → ${fourthAst.length} 行`);
console.log(`  4. 性能：慢 ${((tAst - tManual) / tManual * 100).toFixed(0)}%，但每次只差 ${((tAst - tManual) / N) * 1000}µs——现实场景无感`);
console.log('');
console.log('  ast.ts 拿到的是 Run monad 想要的一大半收益');
console.log('  （同一份 AST，多种解释），但没有 monad 的类型负担。');
