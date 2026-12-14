/**
 * `nth` 的语义回归测试。
 *
 * 背景：曾把「(nth 2 week 周六) 恒假」误判成「nth 的 unit=week 语义退化」。
 * 复核后确认 unit=week 完全正常——退化的是 p 本身（一周只有一个周六）。
 * 这个测试文件把「nth 的真实语义」钉死，防止以后再误判。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { parseExpr, matches, collectDates, type RuleContext } from './expr.ts';

function ctx(): RuleContext {
  return {
    ruleSets: { 工作日: '(weekday 1 2 3 4 5)' },
    today: '2026-12-12',
    cache: new Map(),
    stack: [],
  };
}

const hit = (src: string, date: string): boolean =>
  matches(parseExpr(src), date, ctx());

const days = (src: string, from = '2027-01-01', to = '2027-03-31'): string[] =>
  collectDates(parseExpr(src), from as never, to as never, ctx());

// ── unit=week 完全正常 ───────────────────────────────────────

test('nth 的 unit=week：数的是「周内第几个满足 p 的日子」', () => {
  assert.equal(hit('(nth 1 week 工作日)', '2027-01-04'), true); // 周一
  assert.equal(hit('(nth 2 week 工作日)', '2027-01-05'), true); // 周二
  assert.equal(hit('(nth 3 week 工作日)', '2027-01-06'), true); // 周三
  assert.equal(hit('(nth 5 week 工作日)', '2027-01-08'), true); // 周五
  assert.equal(hit('(nth -1 week 工作日)', '2027-01-08'), true); // 最后一个 = 周五
});

test('nth 的 unit=week：周从周一开始', () => {
  const list = days('(nth 1 week 工作日)', '2027-01-01', '2027-01-20');
  assert.deepEqual(list, ['2027-01-04', '2027-01-11', '2027-01-18']);
  // 全部是周一
  for (const d of list) {
    assert.equal(new Date(`${d}T00:00:00Z`).getUTCDay(), 1);
  }
});

test('nth 的 unit=week：p 一周内只出现一次时，k≠±1 恒假', () => {
  // 这不是 unit 的缺陷，是「族内不足 |k| 个 → 恒假」的边界规则
  assert.equal(hit('(nth 1 week 周六)', '2027-01-02'), true);
  assert.equal(hit('(nth 2 week 周六)', '2027-01-02'), false);
  assert.equal(hit('(nth 3 week 周六)', '2027-01-02'), false);
  assert.equal(days('(nth 2 week 周六)', '2027-01-01', '2027-12-31').length, 0);
});

test('nth 的 unit=week：p 是一周内唯一的谓词时退化成 weekday', () => {
  const viaNth = days('(nth 1 week 周六)', '2027-01-01', '2027-03-31');
  const viaWeekday = days('(weekday 6)', '2027-01-01', '2027-03-31');
  assert.deepEqual(viaNth, viaWeekday);
});

// ── 各 unit 的语义一致性 ─────────────────────────────────────

test('nth 在各 unit 下语义一致：都是「周期内第 k 个满足 p 的日子」', () => {
  // month
  assert.equal(hit('(nth 1 month 周六)', '2027-01-02'), true);
  assert.equal(hit('(nth 2 month 周六)', '2027-01-09'), true);
  assert.equal(hit('(nth -1 month 周六)', '2027-01-30'), true);
  // quarter
  assert.equal(hit('(nth 1 quarter 工作日)', '2027-01-01'), true);
  assert.equal(hit('(nth -1 quarter 工作日)', '2027-03-31'), true);
  // year
  assert.equal(hit('(nth 1 year 工作日)', '2027-01-01'), true);
});

test('nth 的 month：不足 |k| 个的月份自然不命中', () => {
  // 2027 年 1 月有 5 个周六，所以 (nth 5 month 周六) 在 1 月命中
  assert.equal(hit('(nth 5 month 周六)', '2027-01-30'), true);
  // 2 月只有 4 个周六，不命中
  assert.equal(hit('(nth 5 month 周六)', '2027-02-27'), false);
  // 一个月最多 5 个周六，k=6 恒假
  assert.equal(days('(nth 6 month 周六)', '2027-01-01', '2027-12-31').length, 0);
});

test('nth 的 quarter：周期边界是季初月 1 号到季末月末', () => {
  const q1 = days('(nth 1 quarter 工作日)', '2027-01-01', '2027-03-31');
  assert.deepEqual(q1, ['2027-01-01']);
  const q2 = days('(nth 1 quarter 工作日)', '2027-04-01', '2027-06-30');
  assert.deepEqual(q2, ['2027-04-01']);
});

// ── nth 与跨周期原语的分工 ───────────────────────────────────

test('nth 不能表达「隔周」——那是 week-index + mod 的活', () => {
  // nth 数的是周内第几个，不是隔几个周
  assert.equal(days('(nth 2 week 周六)', '2027-01-01', '2027-12-31').length, 0);
  // 隔周周六要这样写
  const alternate = days(
    '(& (weekday 6) (= (mod (week-index 2027-01-04) 2) 1))',
    '2027-01-01',
    '2027-12-31',
  );
  assert.ok(alternate.length > 0);
  // 相邻命中日间隔 14 天
  for (let i = 1; i < alternate.length; i += 1) {
    const gap =
      (new Date(`${alternate[i]}T00:00:00Z`).getTime() -
        new Date(`${alternate[i - 1]}T00:00:00Z`).getTime()) /
      86400000;
    assert.equal(gap, 14);
  }
});

test('nth 不能表达「每 N 天」——那是 in-cycle 的活', () => {
  // 引擎不支持 unit=day（语义退化：恒等于 p），求值时报错
  assert.throws(
    () => hit('(nth 8 day 工作日)', '2027-01-04'),
    /week \/ month \/ quarter \/ year/,
  );
  // 每 8 天一次要用 in-cycle
  const cycle = days('(in-cycle 2027-01-03 8 0)', '2027-01-03', '2027-02-15');
  assert.equal(cycle.length, 6); // 44 天内每 8 天一次
});

// ── 边界规则 ─────────────────────────────────────────────────

test('nth 的 k 不能是 0', () => {
  assert.throws(() => hit('(nth 0 month 周六)', '2027-01-02'), /不能是 0/);
});

test('nth 的 unit 必须是合法周期', () => {
  assert.throws(
    () => hit('(nth 1 decade 周六)', '2027-01-02'),
    /week \/ month \/ quarter \/ year/,
  );
});
