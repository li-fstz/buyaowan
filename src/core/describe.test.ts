/**
 * 意图识别与人话描述的测试。
 *
 * 关键：识别不了时必须**优雅降级**（退回源码），
 * 不能抛错——UI 靠这个判断「这条规则得用源码编辑」。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { parseExpr, describe, describeHuman } from './expr.ts';
import { recognize, describeAst, sayChild } from './describe.ts';

function astOf(src: string) {
  return parseExpr(src).node;
}

test('意图识别：谓词层', () => {
  assert.equal(recognize(astOf('(weekday 1 2 3 4 5)'))?.name, 'weekday');
  assert.equal(recognize(astOf('(day-of-month 5)'))?.name, 'day-of-month');
  assert.equal(recognize(astOf('(month-of-year 2)'))?.name, 'month-of-year');
  assert.equal(recognize(astOf('(year 2027)'))?.name, 'year');
  assert.equal(recognize(astOf('2027-01-31'))?.name, 'date');
  assert.equal(recognize(astOf('2027-01-31 ~ 2027-02-15'))?.name, 'range');
  assert.equal(recognize(astOf('每天'))?.name, 'every-day');
  assert.equal(recognize(astOf('周末'))?.name, 'weekend');
  assert.equal(recognize(astOf('工作日'))?.name, 'ref');
});

test('意图识别：组合子', () => {
  assert.equal(recognize(astOf('(| a b)'))?.name, 'or');
  assert.equal(recognize(astOf('(& a b)'))?.name, 'and');
  assert.equal(recognize(astOf('(! a)'))?.name, 'not');
  assert.equal(recognize(astOf('(diff a b)'))?.name, 'diff');
  assert.equal(recognize(astOf('(shift a 3)'))?.name, 'shift');
});

test('意图识别：nth 系列', () => {
  assert.equal(recognize(astOf('(nth 1 month 周六)'))?.name, 'nth-month-weekday');
  assert.equal(recognize(astOf('(nth 1 month (weekday 6))'))?.name, 'nth-month-weekday');
  assert.equal(recognize(astOf('(nth 2 week 周六)'))?.name, 'nth-week-weekday');
  // 组合里含周几也算
  assert.equal(
    recognize(astOf('(nth 1 month (& 周六 (! 法定假日)))'))?.name,
    'nth-month-weekday',
  );
  // 不是周几的，走「每月第 N 个某规则」
  assert.equal(recognize(astOf('(nth 1 month 工作日)'))?.name, 'nth-month-predicate');
});

test('意图识别：序列位置', () => {
  assert.equal(recognize(astOf('(first-after 2027-01-31 工作日)'))?.name, 'first-after');
  assert.equal(recognize(astOf('(last-before 2027-01-31 工作日)'))?.name, 'last-before');
  assert.equal(recognize(astOf('(day-offset-in-month 1 5)'))?.name, 'day-offset-in-month');
  assert.equal(recognize(astOf('(last-day-of-month)'))?.name, 'last-day-of-month');
  assert.equal(recognize(astOf('(in-cycle 2027-01-03 8 0 1)'))?.name, 'in-cycle');
});

test('意图识别：数值层的常用说法', () => {
  assert.equal(
    recognize(astOf('(= (mod (week-index 2027-01-04) 2) 1)'))?.name,
    'every-other-week',
  );
  assert.equal(
    recognize(astOf('(= (mod (month-of-year) 2) 1)'))?.name,
    'every-other-month',
  );
  assert.equal(
    recognize(astOf('(= (mod (week-of-year) 2) 1)'))?.name,
    'odd-week-of-year',
  );
});

test('识别不了时返回 null（不是抛错）', () => {
  // 自由算术——没有专用意图
  assert.equal(recognize(astOf('(= (+ 1 2) 3)')), null);
  assert.equal(recognize(astOf('(= (day-index 2027-01-01) 0)')), null);
  assert.equal(recognize(astOf('(weekday 1 2 3 4 5)'))?.name, 'weekday');
});

test('人话描述：基础形态', () => {
  assert.equal(describeAst(astOf('2027-01-31')), '2027-01-31');
  assert.equal(describeAst(astOf('(weekday 1 2 3 4 5)')), '周一、周二、周三、周四、周五');
  assert.equal(describeAst(astOf('(weekday 6 0)')), '周六、周日');
  assert.equal(describeAst(astOf('(day-of-month 5)')), '每月 5 号');
  assert.equal(describeAst(astOf('每天')), '每天都行');
  assert.equal(describeAst(astOf('工作日')), '规则集「工作日」');
});

test('人话描述：组合', () => {
  assert.equal(
    describeAst(astOf('(diff (weekday 1 2 3 4 5) 法定假日)')),
    '周一、周二、周三、周四、周五，但排除 规则集「法定假日」',
  );
  // 元旦/春节 是规则集名，不是日期
  assert.equal(
    describeAst(astOf('(| 元旦 春节)')),
    '规则集「元旦」 或 规则集「春节」',
  );
  assert.equal(describeAst(astOf('(! 公司工作日)')), '不是规则集「公司工作日」');
});

test('人话描述：组合子的措辞要可组合（能嵌进别的意图里）', () => {
  assert.equal(
    describeAst(astOf('(nth 1 month (& 周六 (! 工作日)))')),
    '每月第 1 个周六 且 不是规则集「工作日」',
  );
});

test('人话描述：nth 与序列位置', () => {
  assert.equal(describeAst(astOf('(nth 1 month 周六)')), '每月第 1 个周六');
  assert.equal(
    describeAst(astOf('(first-after 2027-01-31 工作日)')),
    '2027-01-31 之后第一个满足「规则集「工作日」」的日子',
  );
  assert.equal(describeAst(astOf('(day-offset-in-month 1 5)')), '每月 1 号起连续 5 天');
  assert.equal(describeAst(astOf('(last-day-of-month)')), '每月最后一天');
});

test('人话描述：识别不了时退回源码', () => {
  assert.equal(describeAst(astOf('(= (+ 1 2) 3)')), '(= (+ 1 2) 3)');
  assert.equal(describeAst(astOf('(= (day-index 2027-01-01) 0)')), '(= (day-index 2027-01-01) 0)');
});

test('describe() 走引擎入口', () => {
  assert.equal(describe('(weekday 6)'), '(weekday 6)');
  assert.equal(describe('(= (+ 1 2) 3)'), '(= (+ 1 2) 3)');
  // 读不进来的，原样返回
  assert.equal(describe('('), '(');
});

test('describeHuman() 走引擎入口', () => {
  assert.equal(describeHuman('(weekday 6)'), '周六');
  assert.equal(describeHuman('(= (+ 1 2) 3)'), '(= (+ 1 2) 3)');
  assert.equal(describeHuman('('), '(');
});

test('⚠️ describe() 的输出必须能再解析回去（它是存进磁盘的东西）', () => {
  // 回归测试：曾经把 describe() 改成返回人话，
  // 结果 rules add 把「周一、周二」当成规则集名存进了磁盘——规则直接存不进去。
  const sources = [
    '(weekday 1 2 3 4 5)',
    '(diff (weekday 1 2 3 4 5) 法定假日)',
    '(nth 1 month (& 周六 (! 法定工作日) (! 法定假日)))',
    '2027-01-31 ~ 2027-02-15',
    '(| 元旦 春节)',
    '(! 公司工作日)',
    '(= (+ 1 2) 3)',
  ];
  for (const src of sources) {
    const normalized = describe(src);
    // 必须能再解析
    assert.doesNotThrow(
      () => parseExpr(normalized, { knownNames: ['法定假日', '法定工作日', '元旦', '春节', '公司工作日', '周六'] }),
      `describe('${src}') 的输出应可解析：${normalized}`,
    );
    // 且必须还是源码（不是人话）
    assert.ok(
      normalized.startsWith('(') || /^\d{4}-\d{2}-\d{2}/.test(normalized),
      `describe('${src}') 应返回源码，实际：${normalized}`,
    );
  }
});

test('describe() 和 describeHuman() 分工明确', () => {
  const src = '(weekday 1 2 3 4 5)';
  assert.equal(describe(src), '(weekday 1 2 3 4 5)', 'describe 给存储用');
  assert.equal(describeHuman(src), '周一、周二、周三、周四、周五', 'describeHuman 给显示用');
});

test('sayChild 不会因为坏节点崩掉', () => {
  // 空括号
  assert.equal(sayChild([]), '()');
});
