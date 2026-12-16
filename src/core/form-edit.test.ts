/**
 * 结构编辑的测试：加/删/移/换类型。
 *
 * 这些操作会**改变树的结构**——写错了会静默弄坏用户的规则，
 * 所以每条路径都要验，包括「不能删」「不能加」这些边界。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { parseExpr, print } from './expr.ts';
import { fromForm, toForm, type FormContext } from './form.ts';
import {
  addCondition,
  canAdd,
  canRemove,
  canRemoveAt,
  changeConditionKind,
  moveCondition,
  newCondition,
  nodeAt,
  removeCondition,
  CONDITION_LABELS,
  type ConditionKind,
} from './form-edit.ts';

const CTX: FormContext = { ruleSets: ['法定假日', '工作日', '春节'] };

function formOf(src: string) {
  return toForm(parseExpr(src, { knownNames: CTX.ruleSets }).node, CTX);
}

function back(form: ReturnType<typeof formOf>): string {
  return print(fromForm(form, CTX));
}

// ── 新建 ──────────────────────────────────────────────────────

test('新建：每种条件都能造出来', () => {
  const kinds: ConditionKind[] = [
    'weekdays', 'daysOfMonth', 'months', 'years', 'date', 'dateRange',
    'ref', 'daySpan', 'roster', 'parity', 'lastDayOfMonth', 'everyDay',
    'group', 'exclude', 'negated',
  ];
  for (const kind of kinds) {
    const node = newCondition(kind, CTX);
    assert.ok(node, `${kind} 应能造出来`);
    assert.ok(CONDITION_LABELS[kind], `${kind} 应有中文名`);
  }
});

test('新建：ref 的默认值取第一个可用规则集', () => {
  const node = newCondition('ref', CTX);
  assert.equal(node.kind, 'ref');
  if (node.kind === 'ref') assert.equal(node.name, '法定假日');
});

// ── 加 ────────────────────────────────────────────────────────

test('加：往 group 里加一个条件', () => {
  const form = formOf('(& (weekday 1 2 3 4 5) 法定假日)');
  const result = addCondition(form, [], 'date', CTX);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.changed, true);
  // 新的条件排在最后
  assert.equal(back(result.form), '(& (weekday 1 2 3 4 5) 法定假日 2027-01-01)');
});

test('加：可以插到指定位置', () => {
  const form = formOf('(& (weekday 1 2 3 4 5) 法定假日)');
  const result = addCondition(form, [], 'date', CTX, 0);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(& 2027-01-01 (weekday 1 2 3 4 5) 法定假日)');
});

test('加：往 exclude 里加的是「排除」项', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日)');
  const result = addCondition(form, [], 'date', CTX);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(diff (weekday 1 2 3 4 5) 法定假日 2027-01-01)');
});

test('加：往嵌套的 group 里加', () => {
  const form = formOf('(& (weekday 1) (| (weekday 2) (weekday 3)))');
  // 第二个孩子（路径 [1]）是那个 or-group
  const result = addCondition(form, [1], 'date', CTX);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(& (weekday 1) (| (weekday 2) (weekday 3) 2027-01-01))');
});

test('加：不能往叶子节点里加', () => {
  const form = formOf('(weekday 1 2 3 4 5)');
  const result = addCondition(form, [], 'date', CTX);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /不能加条件/);
});

test('加：路径不存在时报错', () => {
  const form = formOf('(& (weekday 1) (weekday 2))');
  const result = addCondition(form, [9], 'date', CTX);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /找不到/);
});

// ── 删 ────────────────────────────────────────────────────────

test('删：删掉 group 里的一个条件', () => {
  const form = formOf('(& (weekday 1 2 3 4 5) 法定假日)');
  const result = removeCondition(form, [1]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(& (weekday 1 2 3 4 5))');
});

test('删：group 只剩一个时不能删（会空掉）', () => {
  // 只有一个孩子时，删了容器就空了
  const form = formOf('(& (weekday 1 2 3 4 5))');
  const result = removeCondition(form, [0]);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /至少要留一个/);
});

test('删：group 有两个时删一个是可以的（还剩一个）', () => {
  const form = formOf('(& (weekday 1 2 3 4 5) 法定假日)');
  const result = removeCondition(form, [0]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(& 法定假日)');
});

test('删：exclude 的「保留」项不能删', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日)');
  const result = removeCondition(form, [0]);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /保留.*不能删/);
});

test('删：exclude 的「排除」项能删', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日 春节)');
  const result = removeCondition(form, [2]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(diff (weekday 1 2 3 4 5) 法定假日)');
});

test('删：根条件不能删', () => {
  const form = formOf('(& (weekday 1) (weekday 2))');
  const result = removeCondition(form, []);
  assert.equal(result.ok, false);
});

// ── 移 ────────────────────────────────────────────────────────

test('移：group 里的条件可以上下挪', () => {
  const form = formOf('(& (weekday 1) (weekday 2) (weekday 3))');
  const result = moveCondition(form, [2], -1);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(& (weekday 1) (weekday 3) (weekday 2))');
});

test('移：挪到头不动', () => {
  const form = formOf('(& (weekday 1) (weekday 2))');
  const result = moveCondition(form, [0], -1);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.changed, false);
  assert.equal(back(result.form), '(& (weekday 1) (weekday 2))');
});

test('移：exclude 的「保留」项固定在第一位', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日 春节)');
  // 试着把「保留」往上移
  const result = moveCondition(form, [0], -1);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.changed, false);
});

test('移：exclude 的排除项之间可以挪', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日 春节)');
  // 把「春节」往上挪一位（跟「法定假日」换位）
  const result = moveCondition(form, [2], -1);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(diff (weekday 1 2 3 4 5) 春节 法定假日)');
});

test('移：exclude 的排除项往下挪到头就停住', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日 春节)');
  const result = moveCondition(form, [2], 1);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.changed, false, '已经到最后了，不该变');
});

// ── 换类型 ────────────────────────────────────────────────────

test('换类型：weekdays → date', () => {
  const form = formOf('(& (weekday 1 2 3 4 5) 法定假日)');
  const result = changeConditionKind(form, [0], 'date', CTX);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(& 2027-01-01 法定假日)');
});

test('换类型：ref 换成 ref 时保留原值', () => {
  const form = formOf('(& 法定假日 (weekday 1))');
  const result = changeConditionKind(form, [0], 'ref', CTX);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(back(result.form), '(& 法定假日 (weekday 1))');
});

test('换类型：换成同类型不变', () => {
  const form = formOf('(& (weekday 1 2 3 4 5) 法定假日)');
  const result = changeConditionKind(form, [0], 'weekdays', CTX);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.changed, false);
});

// ── 边界检查 ──────────────────────────────────────────────────

test('canAdd / canRemove', () => {
  const group = formOf('(& (weekday 1) (weekday 2))');
  assert.equal(canAdd(group), true);

  const single = formOf('(weekday 1 2 3 4 5)');
  assert.equal(canAdd(single), false);
  assert.equal(canRemove(single), false);

  const exclude = formOf('(diff (weekday 1 2 3 4 5) 法定假日)');
  assert.equal(canAdd(exclude), true);
  assert.equal(canRemove(exclude), true); // 有排除项可以删
});

test('canRemoveAt：只在真能删的时候才该显示删除按钮', () => {
  // group 有两个 → 两个都能删
  const group = formOf('(& (weekday 1) (weekday 2))');
  assert.equal(canRemoveAt(group, [0]), true);
  assert.equal(canRemoveAt(group, [1]), true);

  // group 只有一个 → 不能删
  const one = formOf('(& (weekday 1))');
  assert.equal(canRemoveAt(one, [0]), false);

  // exclude 的「保留」不能删
  const exclude = formOf('(diff (weekday 1 2 3 4 5) 法定假日 春节)');
  assert.equal(canRemoveAt(exclude, [0]), false, '「保留」不能删');
  assert.equal(canRemoveAt(exclude, [1]), true);
  assert.equal(canRemoveAt(exclude, [2]), true);

  // exclude 只剩一个排除项 → 删了 diff 就只有 1 个参数，引擎不允许
  const oneRest = formOf('(diff (weekday 1 2 3 4 5) 法定假日)');
  assert.equal(canRemoveAt(oneRest, [1]), false);

  // 根节点不能删
  assert.equal(canRemoveAt(group, []), false);
});

test('删：exclude 只剩一个排除项时不能删（diff 至少要 2 个参数）', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日)');
  const result = removeCondition(form, [1]);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /至少要留一个/);
});

test('nodeAt：沿路径找节点', () => {
  const form = formOf('(& (weekday 1) (| (weekday 2) (weekday 3)))');
  const node = nodeAt(form, [1, 1]);
  assert.ok(node);
  assert.equal(node!.kind, 'weekdays');
  assert.equal(nodeAt(form, [9]), null);
});

// ── 组合起来：真实的编辑流程 ──────────────────────────────────

test('完整流程：加 → 改 → 删', () => {
  let form = formOf('(& (weekday 1 2 3 4 5) 法定假日)');

  // 加一个「某一天」
  let r = addCondition(form, [], 'date', CTX);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  form = r.form;

  // 把新加的换成「一段区间」
  r = changeConditionKind(form, [2], 'dateRange', CTX);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  form = r.form;

  // 删掉它
  r = removeCondition(form, [2]);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  form = r.form;

  assert.equal(back(form), '(& (weekday 1 2 3 4 5) 法定假日)');
});
