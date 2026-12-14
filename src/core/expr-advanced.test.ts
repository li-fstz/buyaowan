/**
 * 新增原语：数值层、比较层、序列位置。
 *
 * 每个用例都对着真实排班场景验证，不是测「函数能调用」。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { parseExpr, matches, collectDates, type RuleContext } from './expr.ts';

function ctx(extra: Record<string, string> = {}): RuleContext {
  return {
    ruleSets: {
      法定假日: '2027-01-31 ~ 2027-02-15',
      工作日: '(weekday 1 2 3 4 5)',
      ...extra,
    },
    today: '2026-12-12',
    cache: new Map(),
    stack: [],
  };
}

const hit = (source: string, date: string, c = ctx()): boolean =>
  matches(parseExpr(source), date, c);

const days = (source: string, from: string, to: string, c = ctx()): string[] =>
  collectDates(parseExpr(source), from as never, to as never, c);

// ── 数值层 ────────────────────────────────────────────────────

test('day-index：距基准日的天数', () => {
  // 基准日当天 = 0
  assert.equal(hit('(= (day-index 2027-01-03) 0)', '2027-01-03'), true);
  assert.equal(hit('(= (day-index 2027-01-03) 5)', '2027-01-08'), true);
  // 基准日之前 = 负数
  assert.equal(hit('(= (day-index 2027-01-03) -3)', '2026-12-31'), true);
  // 不带参数 = 距今天
  assert.equal(hit('(= (day-index) 0)', '2026-12-12'), true);
  assert.equal(hit('(= (day-index) 5)', '2026-12-17'), true);
});

test('mod：取模', () => {
  assert.equal(hit('(= (mod 7 3) 1)', '2026-12-12'), true);
  assert.equal(hit('(= (mod 9 3) 0)', '2026-12-12'), true);
  // 负数取模：结果始终非负（和「第几天 mod 周期」一致）
  assert.equal(hit('(= (mod -1 8) 7)', '2026-12-12'), true);
  // 除以 0 要报错
  assert.throws(() => hit('(= (mod 5 0) 1)', '2026-12-12'), /除数不能是 0/);
});

test('week-of-year：ISO 周号', () => {
  // 2027-01-04 是周一，属于 2027 年第 1 周
  assert.equal(hit('(= (week-of-year) 1)', '2027-01-04'), true);
  assert.equal(hit('(= (week-of-year) 2)', '2027-01-11'), true);
  // 2027-01-01（周五）属于 2026 年的第 53 周
  assert.equal(hit('(= (week-of-year) 53)', '2027-01-01'), true);
});

test('day-of-year：一年第几天', () => {
  assert.equal(hit('(= (day-of-year) 1)', '2027-01-01'), true);
  assert.equal(hit('(= (day-of-year) 365)', '2027-12-31'), true);
  assert.equal(hit('(= (day-of-year) 366)', '2028-12-31'), true); // 闰年
});

test('days-in-month：当月天数', () => {
  assert.equal(hit('(= (days-in-month) 28)', '2027-02-15'), true);
  assert.equal(hit('(= (days-in-month) 29)', '2028-02-15'), true);
  assert.equal(hit('(= (days-in-month) 31)', '2027-01-15'), true);
});

test('日历属性的无参数值形态', () => {
  assert.equal(hit('(= (weekday) 6)', '2027-01-02'), true); // 周六
  assert.equal(hit('(= (day-of-month) 2)', '2027-01-02'), true);
  assert.equal(hit('(= (month-of-year) 1)', '2027-01-02'), true);
  assert.equal(hit('(= (year) 2027)', '2027-01-02'), true);
});

test('算术：+ - *', () => {
  assert.equal(hit('(= (+ 1 2 3) 6)', '2026-12-12'), true);
  assert.equal(hit('(= (- 5 2) 3)', '2026-12-12'), true);
  assert.equal(hit('(= (* 2 3 4) 24)', '2026-12-12'), true);
  // 和日期属性组合
  assert.equal(hit('(= (+ (day-of-month) 1) 3)', '2027-01-02'), true);
});

// ── 比较层 ────────────────────────────────────────────────────

test('比较运算', () => {
  assert.equal(hit('(< (day-of-month) 15)', '2027-01-02'), true);
  assert.equal(hit('(<= (day-of-month) 2)', '2027-01-02'), true);
  assert.equal(hit('(> (day-of-month) 1)', '2027-01-02'), true);
  assert.equal(hit('(>= (day-of-month) 2)', '2027-01-02'), true);
  assert.equal(hit('(!= (day-of-month) 3)', '2027-01-02'), true);
});

test('数值表达式直接当规则要报错并提示比较', () => {
  assert.throws(
    () => hit('(mod (day-index 2027-01-03) 8)', '2026-12-12'),
    /数值表达式.*比较/s,
  );
});

test('比较的两边不能是规则集', () => {
  assert.throws(() => hit('(= 工作日 1)', '2027-01-02'), /数值表达式|规则集/);
});

// ── 序列位置 ──────────────────────────────────────────────────

test('day-offset-in-month：月内第 k 天起连续 n 天', () => {
  // 每月 1 号起 5 天
  assert.equal(hit('(day-offset-in-month 1 5)', '2027-01-01'), true);
  assert.equal(hit('(day-offset-in-month 1 5)', '2027-01-05'), true);
  assert.equal(hit('(day-offset-in-month 1 5)', '2027-01-06'), false);
  // 每月 10 号起 1 天
  assert.equal(hit('(day-offset-in-month 10 1)', '2027-01-10'), true);
  assert.equal(hit('(day-offset-in-month 10 1)', '2027-01-11'), false);
});

test('day-offset-in-month：短月截断，不跨月', () => {
  // 2 月只有 28 天——28 号起 5 天在 2 月只命中 28 号
  assert.equal(hit('(day-offset-in-month 28 5)', '2027-02-28'), true);
  assert.equal(hit('(day-offset-in-month 28 5)', '2027-01-28'), true);
  assert.equal(hit('(day-offset-in-month 28 5)', '2027-01-31'), true);
  // 1 月 28 号起 5 天 → 28、29、30、31（截断，不跨到 2 月）
  assert.equal(hit('(day-offset-in-month 28 5)', '2027-02-01'), false);
  // 闰年 2 月 29 号
  assert.equal(hit('(day-offset-in-month 29 1)', '2028-02-29'), true);
});

test('last-day-of-month：每月最后一天', () => {
  assert.equal(hit('(last-day-of-month)', '2027-01-31'), true);
  assert.equal(hit('(last-day-of-month)', '2027-02-28'), true);
  assert.equal(hit('(last-day-of-month)', '2028-02-29'), true);
  assert.equal(hit('(last-day-of-month)', '2027-01-30'), false);
});

test('first-after：基准日之后第一个满足谓词的日期', () => {
  // 2027-02-15（春节最后一天）之后的第一个工作日 = 2027-02-16（周二）
  const source = '(first-after 2027-02-15 工作日)';
  assert.equal(hit(source, '2027-02-16'), true);
  assert.equal(hit(source, '2027-02-17'), false);
  assert.equal(hit(source, '2027-02-15'), false);
  assert.equal(hit(source, '2027-02-14'), false);
});

test('last-before：基准日之前最后一个满足谓词的日期', () => {
  // 2027-02-16 是周二——之前最后一个工作日是 2027-02-15（周一）
  const source = '(last-before 2027-02-16 工作日)';
  assert.equal(hit(source, '2027-02-15'), true);
  assert.equal(hit(source, '2027-02-12'), false); // 周五
  assert.equal(hit(source, '2027-02-16'), false);
  assert.equal(hit(source, '2027-02-17'), false);
});

test('in-cycle：轮转排班', () => {
  // 8 天一轮的早/中班：余数 0、1
  const source = '(in-cycle 2027-01-03 8 0 1)';
  assert.equal(hit(source, '2027-01-03'), true); // 余 0
  assert.equal(hit(source, '2027-01-04'), true); // 余 1
  assert.equal(hit(source, '2027-01-05'), false); // 余 2
  assert.equal(hit(source, '2027-01-11'), true); // 余 0（+8 天）
  // 基准日之前：余数按 mod 归一（始终非负），-8 天 → 余 0，-7 天 → 余 1
  assert.equal(hit(source, '2026-12-26'), true); // -8 天，余 0
  assert.equal(hit(source, '2026-12-27'), true); // -7 天，余 1
  assert.equal(hit(source, '2026-12-28'), false); // -6 天，余 2
});

test('in-cycle：周期和余数要校验', () => {
  assert.throws(() => hit('(in-cycle 2027-01-03 0 0)', '2027-01-03'), /周期至少是 1/);
  assert.throws(() => hit('(in-cycle 2027-01-03 8)', '2027-01-03'), /至少需要 3 个参数/);
});

test('nth 的 unit 可以是 quarter', () => {
  // 2027 年第一季度第一个工作日 = 2027-01-01（周五）
  const q1 = days('(nth 1 quarter 工作日)', '2027-01-01', '2027-03-31');
  assert.equal(q1[0], '2027-01-01');
  // 第二季度第一个工作日
  const q2 = days('(nth 1 quarter 工作日)', '2027-04-01', '2027-06-30');
  assert.equal(q2[0], '2027-04-01');
});

// ── 真实排班场景（原分析里表达不了的那批）────────────────────

test('场景：大周/小周——单周周六上班', () => {
  // 奇数周周六上班，偶数周周六休息
  // 用 week-index（连续周序号）而不是 week-of-year（ISO 周号）——
  // ISO 周号在年初会从 53 跳回 1，奇偶判定会失效
  const source = '(& (weekday 6) (= (mod (week-index 2027-01-04) 2) 1))';
  const list = days(source, '2027-01-01', '2027-03-31');
  assert.ok(list.length > 0);
  // 相邻两个周六不会都命中（间隔至少 14 天）
  for (let i = 1; i < list.length; i += 1) {
    const gap =
      (new Date(`${list[i]}T00:00:00Z`).getTime() - new Date(`${list[i - 1]}T00:00:00Z`).getTime()) /
      86400000;
    assert.equal(gap, 14, `两个命中日应该隔 14 天，实际 ${gap}：${list[i - 1]} → ${list[i]}`);
  }
});

test('回归：跨年时大小周的奇偶判定不能失效', () => {
  // ISO 周号在 2027-01-02 是第 53 周、2027-01-09 是第 1 周——奇偶相同
  // week-index 是连续递增的，所以奇偶必然交替
  const isoSource = '(& (weekday 6) (= (mod (week-of-year) 2) 1))';
  const isoList = days(isoSource, '2027-01-01', '2027-01-31');
  assert.ok(
    isoList.includes('2027-01-02') && isoList.includes('2027-01-09'),
    'ISO 周号确实会在跨年处让两个连续周六都命中（这正是它的坑）',
  );

  const idxSource = '(& (weekday 6) (= (mod (week-index 2027-01-04) 2) 1))';
  const idxList = days(idxSource, '2027-01-01', '2027-01-31');
  // week-index 下，1 月的周六必然隔一个命中一个
  const saturdays = days('(weekday 6)', '2027-01-01', '2027-01-31');
  const picked = saturdays.filter((d) => idxList.includes(d));
  assert.equal(picked.length, Math.ceil(saturdays.length / 2));
  // 交替出现
  for (let i = 1; i < picked.length; i += 1) {
    const gap =
      (new Date(`${picked[i]}T00:00:00Z`).getTime() - new Date(`${picked[i - 1]}T00:00:00Z`).getTime()) /
      86400000;
    assert.equal(gap, 14);
  }
});

test('场景：三班倒——早班和中班', () => {
  const source = '(in-cycle 2027-01-03 8 0 1)';
  const list = days(source, '2027-01-03', '2027-01-26');
  // 24 天 = 3 个完整周期，每周期 2 天命中
  assert.equal(list.length, 6);
});

test('场景：两班倒', () => {
  const source = '(in-cycle 2027-01-03 4 0 1)';
  const list = days(source, '2027-01-03', '2027-01-14');
  assert.equal(list.length, 6); // 12 天 = 3 个周期 × 2 天
});

test('场景：每月 1 号起连休 5 天', () => {
  const source = '(day-offset-in-month 1 5)';
  const list = days(source, '2027-01-01', '2027-03-31');
  assert.equal(list.length, 15); // 3 个月 × 5 天
  assert.deepEqual(list.slice(0, 5), [
    '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05',
  ]);
});

test('场景：每月最后一天值班', () => {
  const source = '(last-day-of-month)';
  const list = days(source, '2027-01-01', '2027-03-31');
  assert.deepEqual(list, ['2027-01-31', '2027-02-28', '2027-03-31']);
});

test('场景：晚于某个日期', () => {
  const source = '(> (day-index 2027-01-01) 0)';
  assert.equal(hit(source, '2026-12-31'), false);
  assert.equal(hit(source, '2027-01-01'), false);
  assert.equal(hit(source, '2027-01-02'), true);
});

test('场景：季度末最后一个工作日', () => {
  const source = '(nth -1 quarter 工作日)';
  const list = days(source, '2027-01-01', '2027-12-31');
  assert.equal(list.length, 4);
  assert.equal(list[0], '2027-03-31');
  assert.equal(list[1], '2027-06-30');
});

test('场景：和现有原语组合——奇数周的周六上班，且排除法定假日', () => {
  const source = '(& (weekday 6) (= (mod (week-of-year) 2) 1) (! 法定假日))';
  const list = days(source, '2027-01-01', '2027-03-31');
  // 法定假日区间（1/31-2/15）里的周六不应出现
  assert.ok(!list.includes('2027-02-06'));
});
