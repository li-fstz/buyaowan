/**
 * 表单控件树的测试。
 *
 * 核心断言：**往返必须语义一致**——
 * fromForm(toForm(ast)) 和 ast 在一年里逐日求值结果完全相同。
 * 比字符串不够（`周六` 规范化成 `(weekday 6)` 是允许的）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { parseExpr, matches, print, type RuleContext } from './expr.ts';
import { toForm, fromForm, countControls, hasRaw, rawSources, type FormContext } from './form.ts';

const CTX: FormContext = { ruleSets: ['法定假日', '工作日', '基础工作日', '公司工作日'] };

/** 造一个求值上下文 */
function ctxFor(ruleSets: Record<string, string>): RuleContext {
  return { ruleSets, today: '2026-12-12', cache: new Map(), stack: [] };
}

/** 逐日比对两条表达式的语义——返回不一致的日期 */
function semanticDiff(
  a: string,
  b: string,
  ruleSets: Record<string, string> = {},
  days = 365,
): string[] {
  const ctxA = ctxFor(ruleSets);
  const ctxB = ctxFor(ruleSets);
  const exprA = parseExpr(a, { knownNames: Object.keys(ruleSets) });
  const exprB = parseExpr(b, { knownNames: Object.keys(ruleSets) });
  const bad: string[] = [];
  for (let i = 0; i < days; i += 1) {
    const d = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
    const ra = matches(exprA, d as never, ctxA);
    const rb = matches(exprB, d as never, ctxB);
    if (ra !== rb) bad.push(d);
  }
  return bad;
}

/** 往返 + 语义比对 */
function assertRoundTrip(src: string, ruleSets: Record<string, string> = {}): void {
  const ast = parseExpr(src, { knownNames: Object.keys(ruleSets) }).node;
  const form = toForm(ast, CTX);
  const back = print(fromForm(form, CTX));
  const diff = semanticDiff(src, back, ruleSets);
  assert.deepEqual(diff, [], `${src} → ${back} 语义不一致的日期：${diff.slice(0, 5).join(', ')}`);
}

// ── 控件树结构 ────────────────────────────────────────────────

test('表单：谓词层变成对应控件', () => {
  const f = (src: string) => toForm(parseExpr(src).node, CTX);

  assert.deepEqual(f('(weekday 1 2 3 4 5)'), { kind: 'weekdays', days: [1, 2, 3, 4, 5] });
  assert.deepEqual(f('(weekday 6 0)'), { kind: 'weekdays', days: [6, 0] });
  assert.deepEqual(f('周六'), { kind: 'weekdays', days: [6] });
  assert.deepEqual(f('(day-of-month 5)'), { kind: 'daysOfMonth', days: [5] });
  assert.deepEqual(f('(month-of-year 2)'), { kind: 'months', months: [2] });
  assert.deepEqual(f('(year 2027)'), { kind: 'years', years: [2027] });
  assert.deepEqual(f('2027-01-31'), { kind: 'date', date: '2027-01-31' });
  assert.deepEqual(f('每天'), { kind: 'everyDay' });
  assert.deepEqual(f('2027-01-31 ~ 2027-02-15'), {
    kind: 'dateRange',
    from: '2027-01-31',
    to: '2027-02-15',
  });
});

test('表单：组合子变成分组容器', () => {
  const f = (src: string) => toForm(parseExpr(src).node, CTX);

  const and = f('(& (weekday 1) (weekday 2))');
  assert.equal(and.kind, 'group');
  if (and.kind === 'group') {
    assert.equal(and.op, 'and');
    assert.equal(and.children.length, 2);
  }

  const or = f('(| (weekday 1) (weekday 2))');
  assert.equal(or.kind, 'group');
  if (or.kind === 'group') assert.equal(or.op, 'or');

  const not = f('(! (weekday 1))');
  assert.equal(not.kind, 'negated');

  const diff = f('(diff (weekday 1 2 3 4 5) 法定假日)');
  assert.equal(diff.kind, 'exclude');
  if (diff.kind === 'exclude') assert.equal(diff.rest.length, 1);
});

test('表单：nth 与序列位置', () => {
  const f = (src: string) => toForm(parseExpr(src).node, CTX);

  const nth = f('(nth 1 month 周六)');
  assert.equal(nth.kind, 'nth');
  if (nth.kind === 'nth') {
    assert.equal(nth.unit, 'month');
    assert.equal(nth.index, 1);
  }

  assert.equal(f('(first-after 2027-01-31 工作日)').kind, 'firstAfter');
  assert.equal(f('(last-before 2027-01-31 工作日)').kind, 'lastBefore');
  assert.deepEqual(f('(day-offset-in-month 1 5)'), { kind: 'daySpan', start: 1, span: 5 });
  assert.deepEqual(f('(last-day-of-month)'), { kind: 'lastDayOfMonth' });

  const roster = f('(in-cycle 2027-01-03 8 0 1)');
  assert.deepEqual(roster, { kind: 'roster', base: '2027-01-03', period: 8, days: [0, 1] });
});

test('表单：隔周要保留隐藏的基准日', () => {
  const f = toForm(parseExpr('(= (mod (week-index 2027-01-04) 2) 1)').node, CTX);
  assert.equal(f.kind, 'parity');
  if (f.kind === 'parity') {
    assert.equal(f.source, 'week-index');
    assert.equal(f.base, '2027-01-04', '基准日是隐藏参数，控件必须保留');
    assert.equal(f.odd, true);
  }
  // 没有基准日的形态
  const g = toForm(parseExpr('(= (mod (month-of-year) 2) 1)').node, CTX);
  if (g.kind === 'parity') assert.equal(g.base, null);
});

test('表单：规则集引用带上下拉选项', () => {
  const f = toForm(parseExpr('法定假日').node, CTX);
  assert.equal(f.kind, 'ref');
  if (f.kind === 'ref') {
    assert.equal(f.name, '法定假日');
    assert.deepEqual(f.options, CTX.ruleSets);
  }
});

// ── 降级路径 ──────────────────────────────────────────────────

test('表单：识别不了的降级成 raw（不报错）', () => {
  const f = toForm(parseExpr('(= (+ 1 2) 3)').node, CTX);
  assert.equal(f.kind, 'raw');
  if (f.kind === 'raw') assert.equal(f.source, '(= (+ 1 2) 3)');
});

test('表单：raw 能被解析回去', () => {
  const ast = parseExpr('(= (+ 1 2) 3)').node;
  const form = toForm(ast, CTX);
  const back = fromForm(form, CTX);
  assert.equal(Array.isArray(back) && back[0], '=');
});

test('表单：局部降级——只有看不懂的那棵子树是 raw', () => {
  const f = toForm(parseExpr('(& (weekday 1) (= (+ 1 2) 3))').node, CTX);
  assert.equal(f.kind, 'group');
  assert.equal(hasRaw(f), true);
  const raws = rawSources(f);
  assert.equal(raws.length, 1);
  assert.equal(raws[0], '(= (+ 1 2) 3)');
});

test('表单：完全认识的表达式没有 raw', () => {
  const f = toForm(parseExpr('(diff (weekday 1 2 3 4 5) 法定假日)').node, CTX);
  assert.equal(hasRaw(f), false);
  assert.deepEqual(rawSources(f), []);
});

// ── 往返保真（核心）────────────────────────────────────────────

test('往返：谓词层语义一致', () => {
  assertRoundTrip('(weekday 1 2 3 4 5)');
  assertRoundTrip('(weekday 6 0)');
  assertRoundTrip('(day-of-month 5)');
  assertRoundTrip('(month-of-year 2)');
  assertRoundTrip('(year 2027)');
  assertRoundTrip('2027-01-31');
  assertRoundTrip('2027-01-31 ~ 2027-02-15');
  assertRoundTrip('每天');
  assertRoundTrip('周末');
});

test('往返：组合子语义一致', () => {
  assertRoundTrip('(& (weekday 1 2 3 4 5) (weekday 6))');
  assertRoundTrip('(| (weekday 1) (weekday 2))');
  assertRoundTrip('(! (weekday 1))');
  assertRoundTrip('(diff (weekday 1 2 3 4 5) 法定假日)', { 法定假日: '2027-01-31 ~ 2027-02-15' });
});

test('往返：nth 与序列位置语义一致', () => {
  assertRoundTrip('(nth 1 month 周六)');
  assertRoundTrip('(nth 2 week 周六)');
  assertRoundTrip('(nth 1 month (& 周六 (! 法定假日)))', { 法定假日: '2027-01-31 ~ 2027-02-15' });
  assertRoundTrip('(first-after 2027-01-31 工作日)', { 工作日: '(weekday 1 2 3 4 5)' });
  assertRoundTrip('(last-before 2027-01-31 工作日)', { 工作日: '(weekday 1 2 3 4 5)' });
  assertRoundTrip('(day-offset-in-month 1 5)');
  assertRoundTrip('(last-day-of-month)');
  assertRoundTrip('(in-cycle 2027-01-03 8 0 1)');
});

test('往返：数值层的常用说法语义一致（基准日不能丢）', () => {
  assertRoundTrip('(= (mod (week-index 2027-01-04) 2) 1)');
  assertRoundTrip('(= (mod (month-of-year) 2) 1)');
  assertRoundTrip('(= (mod (week-of-year) 2) 1)');
});

test('往返：降级的部分也能还原', () => {
  assertRoundTrip('(& (weekday 1) (= (+ 1 2) 3))');
});

// ── 控件计数 ──────────────────────────────────────────────────

test('控件计数：组合会叠加', () => {
  const simple = toForm(parseExpr('(weekday 1 2 3 4 5)').node, CTX);
  assert.equal(countControls(simple), 1);

  const nested = toForm(
    parseExpr('(diff (weekday 1 2 3 4 5) 法定假日)').node,
    CTX,
  );
  assert.ok(countControls(nested) >= 3);
});
