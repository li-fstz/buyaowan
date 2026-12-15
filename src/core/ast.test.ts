/**
 * ast.ts 的测试。
 *
 * 重点不是「遍历器能不能用」，而是**新 AST 操作的成本**——
 * 这正是引入 ast.ts 的理由。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { walk, transform, collect, collectRefs, argsOf, isCall, headOf, type Ast } from './ast.ts';

const SRC: Ast = [
  'diff',
  ['weekday', 1, 2, 3, 4, 5],
  '法定假日',
];

test('walk：先序遍历，只看操作数（函数名是操作符，不遍历）', () => {
  const order: string[] = [];
  walk(SRC, (node) => {
    if (typeof node === 'string') order.push(node);
  });
  // 「diff」「weekday」是函数名（操作符），不在遍历范围内
  assert.deepEqual(order, ['法定假日']);
});

test('walk：path 是祖先链', () => {
  const paths: string[] = [];
  walk(SRC, (node, path) => {
    if (typeof node !== 'string') return;
    paths.push(path.map((p) => (Array.isArray(p) ? String(p[0]) : String(p))).join('>'));
  });
  assert.deepEqual(paths, ['diff']);
});

test('walk：要拿函数名用 headOf', () => {
  const heads: string[] = [];
  walk(SRC, (node) => {
    const head = headOf(node);
    if (head) heads.push(head);
  });
  assert.deepEqual(heads, ['diff', 'weekday']);
});

test('walk：数字节点也会被访问', () => {
  const nums: number[] = [];
  walk(SRC, (node) => {
    if (typeof node === 'number') nums.push(node);
  });
  assert.deepEqual(nums, [1, 2, 3, 4, 5]);
});

test('transform：返回非 null 就整棵替换，不再递归进去', () => {
  const out = transform(SRC, (node) => {
    if (node === '法定假日') return '替换';
    return null;
  });
  assert.deepEqual(out, ['diff', ['weekday', 1, 2, 3, 4, 5], '替换']);
});

test('transform：没改动时返回原对象（引用相等）', () => {
  const out = transform(SRC, () => null);
  assert.equal(out, SRC, '不该改变结构时保持引用不变');
});

test('transform：可以替换整棵子树', () => {
  const out = transform(SRC, (node) => {
    if (Array.isArray(node) && node[0] === 'weekday') return '每天';
    return null;
  });
  assert.deepEqual(out, ['diff', '每天', '法定假日']);
});

test('collect：收集符合条件的值', () => {
  const nums = collect(SRC, (node) => (typeof node === 'number' ? node : null));
  assert.deepEqual(nums, [1, 2, 3, 4, 5]);
});

test('collectRefs：按判定函数收集名字', () => {
  // 只有「法定假日」算引用，其余（函数名）不算
  const refs = collectRefs(SRC, (name) => name === '法定假日');
  assert.deepEqual(refs, ['法定假日']);
});

test('collectRefs：同一个名字只出现一次', () => {
  const dup: Ast = ['|', 'A', 'B', 'A'];
  assert.deepEqual(collectRefs(dup, () => true), ['A', 'B']);
});

test('helpers：argsOf / isCall / headOf', () => {
  assert.deepEqual(argsOf(['weekday', 1, 2]), [1, 2]);
  assert.deepEqual(argsOf('周六'), []);
  assert.equal(isCall(['weekday', 1]), true);
  assert.equal(isCall('周六'), false);
  assert.equal(isCall([]), false);
  assert.equal(headOf(['weekday', 1]), 'weekday');
  assert.equal(headOf('周六'), null);
});

test('新 AST 操作的成本：以前要写递归，现在只要一个 visitor', () => {
  // 「找出所有数字常量」——如果不用 walk，就得再写一遍递归
  const nums = collect(SRC, (n) => (typeof n === 'number' ? n : null));
  assert.deepEqual(nums, [1, 2, 3, 4, 5]);

  // 「把某个函数名改掉」——transform 一行搞定
  const renamed = transform(SRC, (n) => (n === 'diff' ? 'except' : null));
  assert.deepEqual(renamed, ['except', ['weekday', 1, 2, 3, 4, 5], '法定假日']);
});
