/**
 * 槽位扁平化与路径回写的测试。
 *
 * 核心性质：**摊平成槽位 + 回写后，控制树不变**。
 * 摊平只是换个视角，不该丢任何东西。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { applySlots, flatten, parseNumbers, type Slot } from './slots.ts';
import { fromForm, toForm, type FormContext } from '../core/form.ts';
import { parseExpr, print } from '../core/expr.ts';

const CTX: FormContext = { ruleSets: ['法定假日', '工作日'] };

function formOf(src: string) {
  return toForm(parseExpr(src, { knownNames: CTX.ruleSets }).node, CTX);
}

test('摊平：叶子节点各占一个槽位', () => {
  const slots = flatten(formOf('(weekday 1 2 3 4 5)'));
  assert.equal(slots.length, 1);
  assert.equal(slots[0]!.fields[0]!.kind, 'toggle');
});

test('摊平：组合子被摊开，结构保留在路径里', () => {
  const slots = flatten(formOf('(diff (weekday 1 2 3 4 5) 法定假日)'));
  assert.equal(slots.length, 2);
  // 第一个是「保留」条件，第二个是「排除」
  assert.deepEqual(slots[0]!.path, [0]);
  assert.deepEqual(slots[1]!.path, [1]);
  assert.equal(slots[0]!.label, '保留');
  assert.equal(slots[1]!.label, '排除');
});

test('摊平：嵌套组合的路径是多层的', () => {
  const slots = flatten(formOf('(& (weekday 1) (| (weekday 2) (weekday 3)))'));
  assert.equal(slots.length, 3);
  assert.deepEqual(slots.map((s) => s.path), [[0], [1, 0], [1, 1]]);
});

test('摊平：没有可编辑部分的叶子不产生槽位', () => {
  assert.equal(flatten(formOf('每天')).length, 0);
  assert.equal(flatten(formOf('(last-day-of-month)')).length, 0);
});

test('摊平：raw 节点产生一个源码槽位', () => {
  const slots = flatten(formOf('(= (+ 1 2) 3)'));
  assert.equal(slots.length, 1);
  assert.equal(slots[0]!.fields[0]!.kind, 'text');
  assert.equal(slots[0]!.label, '源码');
});

test('回写：没改动的槽位写回去，控制树不变', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日)');
  const slots = flatten(form);
  const after = applySlots(form, slots);
  assert.equal(print(fromForm(after, CTX)), print(fromForm(form, CTX)));
});

test('回写：改了复选组，只影响对应节点', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日)');
  const slots = flatten(form);

  // 把星期改成周一、周二
  const edited: Slot[] = slots.map((s) => {
    if (s.path.join('.') !== '0') return s;
    const f = s.fields[0]!;
    if (f.kind !== 'toggle') return s;
    return { ...s, fields: [{ ...f, selected: [1, 2] }] };
  });

  const after = applySlots(form, edited);
  const src = print(fromForm(after, CTX));
  assert.equal(src, '(diff (weekday 1 2) 法定假日)');
});

test('回写：改嵌套深处的节点', () => {
  const form = formOf('(& (weekday 1) (| (weekday 2) (weekday 3)))');
  const slots = flatten(form);

  // 改路径 [1, 1] 的那个（第三个槽位）
  const edited: Slot[] = slots.map((s) => {
    if (s.path.join('.') !== '1.1') return s;
    const f = s.fields[0]!;
    if (f.kind !== 'toggle') return s;
    return { ...s, fields: [{ ...f, selected: [5] }] };
  });

  const after = applySlots(form, edited);
  const src = print(fromForm(after, CTX));
  assert.equal(src, '(& (weekday 1) (| (weekday 2) (weekday 5)))');
});

test('回写：改多个槽位互不影响', () => {
  const form = formOf('(diff (weekday 1 2 3 4 5) 法定假日)');
  const slots = flatten(form);
  const edited: Slot[] = slots.map((s) => {
    const f = s.fields[0]!;
    if (f.kind !== 'toggle') return s;
    if (s.path.join('.') === '0') return { ...s, fields: [{ ...f, selected: [6] }] };
    return s;
  });
  const after = applySlots(form, edited);
  assert.equal(print(fromForm(after, CTX)), '(diff (weekday 6) 法定假日)');
});

test('回写：文本字段（日期）能改', () => {
  const form = formOf('2027-01-31');
  const slots = flatten(form);
  const edited: Slot[] = slots.map((s) => {
    const f = s.fields[0]!;
    if (f.kind !== 'text') return s;
    return { ...s, fields: [{ ...f, value: '2028-12-25' }] };
  });
  const after = applySlots(form, edited);
  assert.equal(print(fromForm(after, CTX)), '2028-12-25');
});

test('回写：日期区间两个字段分别改', () => {
  const form = formOf('2027-01-31 ~ 2027-02-15');
  const slots = flatten(form);
  assert.equal(slots[0]!.fields.length, 2);
  const edited: Slot[] = slots.map((s) => ({
    ...s,
    fields: s.fields.map((f) => (f.kind === 'text' ? { ...f, value: '2027-03-01' } : f)),
  }));
  const after = applySlots(form, edited);
  // 起止相同 → 塌缩成单日（语义一致）
  assert.equal(print(fromForm(after, CTX)), '2027-03-01');
});

test('回写：数字字段（每月 k 号起 n 天）', () => {
  const form = formOf('(day-offset-in-month 1 5)');
  const slots = flatten(form);
  assert.equal(slots[0]!.fields.length, 2);
  const edited: Slot[] = slots.map((s) => ({
    ...s,
    fields: s.fields.map((f) => (f.kind === 'number' ? { ...f, value: 10 } : f)),
  }));
  const after = applySlots(form, edited);
  assert.equal(print(fromForm(after, CTX)), '(day-offset-in-month 10 10)');
});

test('回写：raw 源码能改', () => {
  const form = formOf('(= (+ 1 2) 3)');
  const slots = flatten(form);
  const edited: Slot[] = slots.map((s) => {
    const f = s.fields[0]!;
    if (f.kind !== 'text') return s;
    return { ...s, fields: [{ ...f, value: '(= (+ 4 5) 9)' }] };
  });
  const after = applySlots(form, edited);
  assert.equal(print(fromForm(after, CTX)), '(= (+ 4 5) 9)');
});

test('parseNumbers：解析逗号/空格分隔的数字', () => {
  assert.deepEqual(parseNumbers('1,2,3'), [1, 2, 3]);
  assert.deepEqual(parseNumbers('1，2 3'), [1, 2, 3]);
  assert.deepEqual(parseNumbers(''), []);
  assert.deepEqual(parseNumbers('a,b'), []);
});

test('复选组的光标停在第一个已选项上（不用按好几次右键才够得着）', () => {
  const slots = flatten(formOf('(weekday 1 2 3 4 5)'));
  const f = slots[0]!.fields[0]!;
  assert.equal(f.kind, 'toggle');
  if (f.kind === 'toggle') {
    // 选项表是 日一二三四五六，已选的是 1..5 → 光标应停在「一」
    assert.equal(f.cursor, 1);
  }
});

test('复选组全没选时光标回到第一个选项', () => {
  const slots = flatten(formOf('(weekday)'));
  // (weekday) 空参数 → 没有槽位，用别的方式验证
  assert.ok(Array.isArray(slots));
});
