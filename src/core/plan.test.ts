import { test } from 'node:test';
import assert from 'node:assert/strict';

import { breakdown } from './supply.ts';
import { canBuyOn, createContext, dayStatus, eventCoversDate } from './calendar.ts';
import { planMedication } from './planner.ts';
import { normalizeRelative, parseEventExpr } from './parse.ts';
import {
  collectDates,
  collectNameRefs,
  detectCycle,
  describe as describeExpr,
  matches,
  parseExpr,
  type RuleContext,
} from './expr.ts';
import { addDays, diffDays, monthMatrix } from './date.ts';
import { formatDose, parseDose, toFraction } from './fraction.ts';
import type { CalendarEvent, Medication, PlanOptions, RuleSets } from './types.ts';

const TODAY = '2026-12-11'; // 周五

function makeMed(overrides: Partial<Medication> = {}): Medication {
  return {
    id: 'med1',
    name: '二甲双胍缓释片',
    spec: '0.5g',
    pillsPerBox: 30,
    dosePerDay: 2,
    boxes: 1,
    loosePills: 17,
    ...overrides,
  };
}

/** 常用规则集（S-表达式） */
const RULE_SETS: RuleSets = {
  法定假日: '2027-01-31 ~ 2027-02-15',
  调休上班日: '(nth 1 month 周六)',
  基础工作日: '(diff (weekday 1 2 3 4 5) 法定假日)',
  工作日: '(| 基础工作日 调休上班日)',
  公司工作日: '(| 基础工作日 调休上班日)',
};

/** 只带默认定义、不带假期数据 */
const BASE_SETS: RuleSets = {
  法定假日: '',
  调休上班日: '2027-01-02',
  基础工作日: '(diff (weekday 1 2 3 4 5) 法定假日)',
  工作日: '(| 基础工作日 调休上班日)',
};

function scenarioEvents(): CalendarEvent[] {
  return [
    { id: 'w1', kind: 'whitelist', title: '周末买药日', expr: '(weekday 6 0)' },
    { id: 'b1', kind: 'blacklist', title: '下周末出门', expr: '2026-12-12 ~ 2026-12-13' },
    { id: 'b2', kind: 'blacklist', title: '过年', expr: '法定假日' },
  ];
}

const OPTIONS: PlanOptions = {
  today: TODAY,
  policy: 'whitelist-only',
  horizonDays: 180,
};

function ctxFor(events: CalendarEvent[], ruleSets: RuleSets = RULE_SETS) {
  return createContext(ruleSets, events, TODAY);
}

function exprCtx(ruleSets: RuleSets = RULE_SETS): RuleContext {
  return { ruleSets, today: TODAY, cache: new Map(), stack: [] };
}

// ── 表达式引擎：原子 ────────────────────────────────────────
test('表达式：日期 / 区间 / 星期 / 每天', () => {
  const ctx = exprCtx();
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);

  assert.equal(check('2027-01-01', '2027-01-01'), true);
  assert.equal(check('2027-01-01', '2027-01-02'), false);
  assert.equal(check('2027-01-31 ~ 2027-02-15', '2027-02-01'), true);
  assert.equal(check('2027-01-31 ~ 2027-02-15', '2027-02-16'), false);

  assert.equal(check('周六', '2026-12-19'), true);
  assert.equal(check('周六', '2026-12-20'), false);
  assert.equal(check('周日', '2026-12-20'), true);
  assert.equal(check('周末', '2026-12-19'), true);
  assert.equal(check('周末', '2026-12-20'), true);
  assert.equal(check('周末', '2026-12-21'), false);
  assert.equal(check('每天', '2027-03-03'), true);

  assert.equal(check('(weekday 6 0)', '2026-12-20'), true);
  assert.equal(check('(weekday 1 2 3 4 5)', '2026-12-21'), true);
  assert.equal(check('(weekday 1 2 3 4 5)', '2026-12-19'), false);
  assert.equal(check('(day-of-month 5)', '2027-01-05'), true);
  assert.equal(check('(day-of-month 5)', '2027-01-06'), false);
  assert.equal(check('(month-of-year 2)', '2027-02-11'), true);
  assert.equal(check('(year 2027)', '2027-06-01'), true);
  assert.equal(check('(year 2027)', '2026-06-01'), false);
});

test('区间语法糖：d1 ~ d2 与 起始日+N 天', () => {
  const ctx = exprCtx();
  const dates = (source: string) =>
    collectDates(parseExpr(source), '2027-01-01', '2027-01-06', ctx);

  assert.deepEqual(dates('2027-01-01 ~ 2027-01-03'), ['2027-01-01', '2027-01-02', '2027-01-03']);
  // +N = 含当天，一共 N 天（+3 = 放三天）
  assert.deepEqual(dates('2027-01-01+1'), ['2027-01-01']);
  assert.deepEqual(dates('2027-01-01+2'), ['2027-01-01', '2027-01-02']);
  assert.deepEqual(dates('2027-01-01+3'), ['2027-01-01', '2027-01-02', '2027-01-03']);
  assert.throws(() => parseExpr('2027-01-01+0'), /至少是 1/);
  assert.deepEqual(dates('2027-01-01'), ['2027-01-01']);
  assert.deepEqual(dates('(range 2027-01-01 2027-01-03)'), [
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ]);
});

test('紧凑日期写法已停用：8 位数字现在是整数', () => {
  const ctx = exprCtx();
  // 紧凑区间 → 明确报错，不是费解的算术错误
  assert.throws(() => parseExpr('20270101-20270103'), /紧凑日期区间已停用/);
  // 紧凑的 +N 天 → 同样明确
  assert.throws(() => parseExpr('20270101+3'), /紧凑日期的「\+N 天」写法已停用/);
  // 单独的 8 位数字：求值时报「这是整数了」（解析不报错——它语法上是合法整数）
  assert.throws(
    () => matches(parseExpr('20270101'), '2027-01-01', ctx),
    /20270101 现在是整数了.*2027-01-01/s,
  );
  // 日期位置要带横杠
  assert.throws(
    () => matches(parseExpr('(day-index 20270101)'), '2027-01-01', ctx),
    /是整数.*2027-01-01/s,
  );
});

test('紧凑写法停用后不需要迁移脚本——错误信息自带正确写法', () => {
  // 这条测试是「不需要迁移」的根据：
  // 用户照着错误信息改一行就能修好，不需要脚本批量处理。
  const cases: Array<[string, RegExp]> = [
    // 报错信息里必须出现可直接照抄的正确写法
    ['20270101-20270103', /请写成 2027-01-31 ~ 2027-02-15/],
    ['20270101+3', /请写成 2027-01-01 \+ 3/],
  ];
  for (const [src, pattern] of cases) {
    let message = '';
    try {
      parseExpr(src);
    } catch (err) {
      message = (err as Error).message;
    }
    assert.match(message, pattern, `${src} 的报错应给出正确写法`);
  }

  // 谓词位置的 8 位数字：报错里也要带正确写法
  let message = '';
  try {
    matches(parseExpr('20270101'), '2027-01-01', exprCtx());
  } catch (err) {
    message = (err as Error).message;
  }
  assert.match(message, /日期要写成 2027-01-01/);
});

test('8 位数字在数值层就是整数（yyyymmdd）', () => {
  const ctx = exprCtx();
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);
  // 20270101 = 两千零二十万零一
  assert.equal(check('(= 20270101 20270101)', '2027-01-01'), true);
  assert.equal(check('(= 20270101 20270102)', '2027-01-01'), false);
  // 可以参与算术
  assert.equal(check('(= (+ 20270101 1) 20270102)', '2027-01-01'), true);
});

test('表达式：并 / 交 / 差 / 取反', () => {
  const ctx = exprCtx();
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);

  assert.equal(check('(| 周六 周日)', '2026-12-20'), true, '并集');
  assert.equal(check('(| 周六 周日)', '2026-12-21'), false);
  assert.equal(check('(& 每天 周六)', '2026-12-19'), true, '交集');
  assert.equal(check('(& 每天 周六)', '2026-12-20'), false);
  assert.equal(check('(diff 周末 2026-12-19 ~ 2026-12-20)', '2026-12-19'), false, '差集');
  assert.equal(check('(diff 周末 2026-12-19 ~ 2026-12-20)', '2026-12-26'), true);
  assert.equal(check('(! 周末)', '2026-12-21'), true, '取反');
  assert.equal(check('(! 周末)', '2026-12-19'), false);
});

test('表达式：多个参数 / 嵌套 / 括号', () => {
  const ctx = exprCtx();
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);

  // & 和 | 都是可变参数
  assert.equal(check('(| 2026-12-01 2026-12-02 2026-12-03)', '2026-12-02'), true);
  assert.equal(check('(& (weekday 6 0) (month-of-year 12))', '2026-12-19'), true);
  assert.equal(check('(& (weekday 6 0) (month-of-year 12))', '2027-01-02'), false);
  // 差集后取反
  assert.equal(check('(! (diff 周末 法定假日))', '2027-02-06'), true);
});

test('表达式：shift 平移', () => {
  const ctx = exprCtx();
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);
  assert.equal(check('(shift 2026-12-25 1)', '2026-12-26'), true);
  assert.equal(check('(shift 2026-12-25 1)', '2026-12-25'), false);
  assert.equal(check('(shift 2026-12-25 -1)', '2026-12-24'), true);
});

// ── 表达式引擎：nth ─────────────────────────────────────────
test('nth：每月第 k 个（正数从头、负数从尾）', () => {
  const ctx = exprCtx();
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);

  // 2027-01 的周六：02 09 16 23 30
  assert.equal(check('(nth 1 month 周六)', '2027-01-02'), true);
  assert.equal(check('(nth 1 month 周六)', '2027-01-09'), false);
  assert.equal(check('(nth 2 month 周六)', '2027-01-09'), true);
  assert.equal(check('(nth -1 month 周六)', '2027-01-30'), true);
  assert.equal(check('(nth -2 month 周六)', '2027-01-23'), true);
  // 每月只出一天
  assert.equal(collectDates(parseExpr('(nth 1 month 周六)'), '2027-01-01', '2027-01-31', ctx).length, 1);
});

test('nth：unit 可以是 week / year', () => {
  const ctx = exprCtx();
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);
  // 2027-01-04 是那周的周一
  assert.equal(check('(nth 1 week 每天)', '2027-01-04'), true);
  assert.equal(check('(nth 1 week 每天)', '2027-01-05'), false);
  // 2027 年第一个周六是 01-02
  assert.equal(check('(nth 1 year 周六)', '2027-01-02'), true);
  assert.equal(check('(nth 1 year 周六)', '2027-01-09'), false);
});

test('nth 的参数校验', () => {
  const ctx = exprCtx();
  assert.throws(() => matches(parseExpr('(nth 0 month 周六)'), '2027-01-02', ctx), /不能是 0/);
  assert.throws(() => matches(parseExpr('(nth 1 decade 周六)'), '2027-01-02', ctx), /week \/ month \/ quarter \/ year/);
  assert.throws(() => matches(parseExpr('(nth 1 month)'), '2027-01-02', ctx), /需要 3 个参数/);
});

// ── 表达式引擎：引用与级联 ─────────────────────────────────
test('引用规则集 + 级联', () => {
  const ctx = exprCtx();
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);

  assert.equal(check('工作日', '2026-12-04'), true, '普通周五');
  assert.equal(check('工作日', '2026-12-05'), true, '每月第一个周六算调休上班');
  assert.equal(check('工作日', '2026-12-12'), false, '不是第一个周六');
  assert.equal(check('工作日', '2027-02-01'), false, '法定假日');
  assert.equal(check('公司工作日', '2026-12-05'), true, '引用了两级规则集');
});

test('缺少规则集时报错并给出建议', () => {
  const ctx: RuleContext = { ruleSets: {}, today: TODAY, cache: new Map(), stack: [] };
  assert.throws(
    () => matches(parseExpr('工作日'), '2026-12-04', ctx),
    /没有叫「工作日」的规则集/,
  );
  // 数据类集合也不允许缺失（缺就是错，不静默为空集）
  assert.throws(() => matches(parseExpr('法定假日'), '2027-01-01', ctx), /没有叫「法定假日」/);
  assert.throws(() => matches(parseExpr('调休上班日'), '2027-01-01', ctx), /没有叫「调休上班日」/);
});

test('循环依赖会被发现', () => {
  const cycle = detectCycle({ A: 'B', B: 'A' });
  assert.ok(cycle);
  assert.ok(cycle!.length >= 2);
  assert.equal(detectCycle({ A: '每天' }), null);
});

test('collectNameRefs 只收集真正的规则集引用', () => {
  assert.deepEqual(collectNameRefs(parseExpr('(| 基础工作日 调休上班日)')).sort(), [
    '基础工作日',
    '调休上班日',
  ]);
  assert.deepEqual(collectNameRefs(parseExpr('(nth 1 month 周六)')), []);
  assert.deepEqual(collectNameRefs(parseExpr('(| 2027-01-01 周六 每天)')), []);
  assert.deepEqual(collectNameRefs(parseExpr('(& 周六 (! 工作日))')), ['工作日']);
});

test('describe / print 往返一致', () => {
  for (const source of [
    '(weekday 6 0)',
    '(nth 1 month (& 周六 (! 工作日)))',
    '(| 2027-01-01 ~ 2027-02-15 工作日)',
    '(shift 法定假日 1)',
  ]) {
    const once = describeExpr(parseExpr(source));
    const twice = describeExpr(parseExpr(once));
    assert.equal(twice, once, `${source} 往返不一致`);
  }
});

test('语法错误有明确提示', () => {
  assert.throws(() => parseExpr('(| 周六'), /缺少 \)/);
  assert.throws(() => parseExpr('周六)'), /多余的记号/);
  assert.throws(() => parseExpr('(unknown-fn 1)'), /没有叫「unknown-fn」的函数/);
  assert.throws(() => parseExpr(''), /规则为空/);
});

// ── 库存换算 ────────────────────────────────────────────────
test('库存 = 整盒 + 散片，换算成可服用天数', () => {
  const supply = breakdown(makeMed());
  assert.equal(supply.totalPills, 47);
  assert.equal(supply.daysLeft, 23);
  assert.equal(supply.looseDays, 8);
  assert.equal(supply.boxDays, 15);
});

test('开封限用会截断可用量', () => {
  const supply = breakdown(makeMed({ openShelfDays: 5 }));
  assert.equal(supply.usablePills, 20);
  assert.equal(supply.shelfLimited, true);
});

// ── 分数剂量 ────────────────────────────────────────────────
test('分数剂量：1/3 片/天，47 片正好吃 141 天', () => {
  const supply = breakdown(makeMed({ dosePerDay: { num: 1, den: 3 } }));
  assert.equal(supply.daysLeft, 141);
  assert.equal(supply.doseText, '1/3');
});

test('分数剂量：各常见剂量的天数', () => {
  const cases: Array<{
    dose: number | { num: number; den: number };
    pills: number;
    days: number;
    text: string;
  }> = [
    { dose: { num: 1, den: 4 }, pills: 60, days: 240, text: '1/4' },
    { dose: { num: 1, den: 3 }, pills: 47, days: 141, text: '1/3' },
    { dose: { num: 1, den: 2 }, pills: 35, days: 70, text: '1/2' },
    { dose: { num: 2, den: 3 }, pills: 30, days: 45, text: '2/3' },
    { dose: 2, pills: 30, days: 15, text: '2' },
  ];
  for (const { dose, pills, days, text } of cases) {
    const supply = breakdown(
      makeMed({ dosePerDay: dose, boxes: 0, loosePills: pills, pillsPerBox: 30 }),
    );
    assert.equal(supply.daysLeft, days, `剂量 ${text} 天数不对`);
    assert.equal(supply.doseText, text);
  }
});

test('剂量解析：分数、小数、中文、片半', () => {
  assert.deepEqual(parseDose('1/3'), { num: 1, den: 3 });
  assert.deepEqual(parseDose('三分之一'), { num: 1, den: 3 });
  assert.deepEqual(parseDose('半片'), { num: 1, den: 2 });
  assert.deepEqual(parseDose('1片半'), { num: 3, den: 2 });
  assert.deepEqual(parseDose('0.25'), { num: 1, den: 4 });
  assert.deepEqual(parseDose('2'), { num: 2, den: 1 });
  assert.equal(parseDose('乱七八糟'), null);
});

test('剂量显示：假分数转带分数', () => {
  assert.equal(formatDose(0.3333333333333333), '1/3');
  assert.equal(formatDose(0.25), '1/4');
  assert.equal(formatDose(3.25), '3又1/4');
  assert.equal(formatDose({ num: 3, den: 2 }), '1又1/2');
  assert.equal(formatDose(2), '2');
  assert.deepEqual(toFraction(0.75), { num: 3, den: 4 });
});

// ── 黑白名单 ────────────────────────────────────────────────
test('周末是白名单，下周末被拉黑', () => {
  const ctx = ctxFor(scenarioEvents());
  assert.equal(canBuyOn('2026-12-12', ctx), false, '黑名单当天不能买');
  assert.equal(canBuyOn('2026-12-13', ctx), false);
  assert.equal(canBuyOn('2026-12-19', ctx), true, '普通周六可以买');
  assert.equal(dayStatus('2026-12-19', ctx).whitelisted, true);
  assert.equal(dayStatus('2026-12-11', ctx).whitelisted, false, '周五不是白名单');
});

test('引用规则集的黑名单同样生效', () => {
  const ctx = ctxFor(scenarioEvents());
  assert.equal(canBuyOn('2027-02-01', ctx), false);
  assert.equal(canBuyOn('2027-02-16', ctx), false, '02-16 周二，不是白名单日');
  assert.equal(canBuyOn('2027-02-16', ctx, 'open'), true, '但已不在春节区间，宽松模式下能买');
});

test('黑名单优先级高于白名单', () => {
  const events: CalendarEvent[] = [
    { id: 'w', kind: 'whitelist', title: '白', expr: '(weekday 6 0)' },
    { id: 'b', kind: 'blacklist', title: '黑', expr: '2026-12-19' },
  ];
  const ctx = ctxFor(events);
  assert.equal(canBuyOn('2026-12-19', ctx), false);
  const status = dayStatus('2026-12-19', ctx);
  assert.equal(status.blacklisted, true);
  assert.equal(status.whitelisted, false);
});

test('默认只有白名单日能买', () => {
  const ctx = ctxFor(scenarioEvents());
  assert.equal(canBuyOn('2026-12-19', ctx), true);
  assert.equal(canBuyOn('2026-12-14', ctx), false);
  assert.equal(canBuyOn('2026-12-11', ctx), false);
});

test('宽松模式：除黑名单外都能买', () => {
  const ctx = ctxFor(scenarioEvents());
  assert.equal(canBuyOn('2026-12-14', ctx, 'open'), true);
  assert.equal(canBuyOn('2026-12-12', ctx, 'open'), false);
});

// ── 规划：死线 + 候选 ──────────────────────────────────────
test('死线 = 断药日之前最后一个能买的日子', () => {
  const ctx = ctxFor(scenarioEvents());
  const plan = planMedication(makeMed(), ctx, OPTIONS);
  assert.equal(plan.lastDoseDate, '2027-01-02');
  assert.equal(plan.runOutDate, '2027-01-03');
  assert.equal(plan.deadline, '2027-01-02');
  assert.equal(plan.status, 'safe');
});

test('候选清单 = 今天到死线之间所有能买的日子', () => {
  const ctx = ctxFor(scenarioEvents());
  const plan = planMedication(makeMed(), ctx, OPTIONS);
  assert.deepEqual(plan.buyDays, [
    '2026-12-19',
    '2026-12-20',
    '2026-12-26',
    '2026-12-27',
    '2027-01-02',
  ]);
  assert.equal(plan.canBuyToday, false);
  assert.equal(plan.nextAllowedDate, '2026-12-19');
});

test('只剩最后一次机会 → 紧张', () => {
  const events: CalendarEvent[] = [
    { id: 'w', kind: 'whitelist', title: '只有这天能买', expr: '2026-12-13' },
  ];
  const ctx = ctxFor(events);
  const plan = planMedication(makeMed({ boxes: 0, loosePills: 10 }), ctx, OPTIONS);
  assert.equal(plan.deadline, '2026-12-13');
  assert.deepEqual(plan.buyDays, ['2026-12-13']);
  assert.equal(plan.status, 'tight');
});

test('药在下一个能买日之前吃完了 → 风险', () => {
  const ctx = ctxFor(scenarioEvents());
  const plan = planMedication(makeMed({ boxes: 0, loosePills: 10 }), ctx, OPTIONS);
  assert.equal(plan.deadline, null);
  assert.equal(plan.status, 'risk');
  assert.ok(plan.warnings.some((w) => w.includes('会断药')));
});

test('完全没可买日 → 风险', () => {
  const events: CalendarEvent[] = [
    { id: 'b', kind: 'blacklist', title: '整年都去不了', expr: `${TODAY} ~ 2027-12-31` },
  ];
  const ctx = ctxFor(events);
  const plan = planMedication(makeMed(), ctx, OPTIONS);
  assert.equal(plan.deadline, null);
  assert.equal(plan.status, 'risk');
});

test('今天就是能买日 → canBuyToday', () => {
  const events: CalendarEvent[] = [{ id: 'w', kind: 'whitelist', title: '每天', expr: '每天' }];
  const ctx = ctxFor(events);
  const plan = planMedication(makeMed(), ctx, OPTIONS);
  assert.equal(plan.canBuyToday, true);
  assert.ok(plan.buyDays.includes(TODAY));
});

test('分数剂量也能算出死线', () => {
  const ctx = ctxFor(scenarioEvents());
  const plan = planMedication(makeMed({ dosePerDay: { num: 1, den: 3 } }), ctx, OPTIONS);
  assert.equal(plan.supply.daysLeft, 141);
  assert.equal(plan.runOutDate, addDays(TODAY, 141));
  assert.ok(plan.deadline);
});

// ── 用户真实场景：公司日历 ─────────────────────────────────
test('公司额外上班日 = 每月第一个非工作日且非法定假日的周六', () => {
  const ruleSets: RuleSets = {
    法定假日: '2027-01-01 ~ 2027-01-03 | 2027-02-05 ~ 2027-02-13',
    调休上班日: '2027-01-31 | 2027-02-14',
    基础工作日: '(diff (weekday 1 2 3 4 5) 法定假日)',
    工作日: '(| 基础工作日 调休上班日)',
    公司额外上班日: '(nth 1 month (& 周六 (! 工作日) (! 法定假日)))',
    公司工作日: '(| 工作日 公司额外上班日)',
  };
  // 把 | 语法统一成 S-表达式
  ruleSets['法定假日'] = '(| 2027-01-01 ~ 2027-01-03 2027-02-05 ~ 2027-02-13)';
  ruleSets['调休上班日'] = '(| 2027-01-31 2027-02-14)';

  const ctx = exprCtx(ruleSets);
  const check = (source: string, date: string) => matches(parseExpr(source), date, ctx);

  // 01-02 是元旦假期 → 跳过；顺延到 01-09
  assert.equal(check('公司额外上班日', '2027-01-02'), false);
  assert.equal(check('公司额外上班日', '2027-01-09'), true);
  // 02-06 是春节假期 → 跳过；顺延到 02-20
  assert.equal(check('公司额外上班日', '2027-02-06'), false);
  assert.equal(check('公司额外上班日', '2027-02-20'), true);
  // 公司工作日 = 法定工作日 + 那一个周六
  assert.equal(check('公司工作日', '2027-01-09'), true);
  assert.equal(check('公司工作日', '2027-01-02'), false);
  assert.equal(check('公司工作日', '2027-01-31'), true, '国家调休周日算上班');
});

// ── 相对日期展开 ────────────────────────────────────────────
test('相对日期展开', () => {
  assert.equal(normalizeRelative('下周末', TODAY), '2026-12-12 ~ 2026-12-13');
  assert.equal(normalizeRelative('下周五', TODAY), '2026-12-18');
  assert.equal(normalizeRelative('今天', TODAY), TODAY);
  assert.equal(normalizeRelative('明天', TODAY), '2026-12-12');
});

test('事件定义：S-表达式 / 日期 / 相对日期', () => {
  assert.equal(parseEventExpr('(weekday 6 0)', TODAY).expr, '(weekday 6 0)');
  assert.equal(parseEventExpr('2027-01-31 ~ 2027-02-15', TODAY).expr, '2027-01-31 ~ 2027-02-15');
  assert.equal(parseEventExpr('下周末', TODAY).expr, '2026-12-12 ~ 2026-12-13');
  assert.equal(parseEventExpr('工作日', TODAY, ['工作日']).expr, '工作日');
  // 紧凑写法已停用，报错要指出正确写法
  assert.throws(() => parseEventExpr('20270131-20270215', TODAY), /2027-01-31 ~ 2027-02-15/);
});

test('事件定义：口语规则要报错并给出 S-表达式示例', () => {
  assert.throws(() => parseEventExpr('每周六周日', TODAY), /S-表达式/);
});

// ── 日期工具 ────────────────────────────────────────────────
test('月历网格是 6×7', () => {
  const rows = monthMatrix(2026, 12);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].length, 7);
  assert.equal(rows[0][0], '2026-11-30');
});

test('日期加减', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(diffDays('2026-12-11', '2027-02-20'), 71);
});

test('事件区间覆盖判定', () => {
  const ctx = ctxFor([]);
  const event: CalendarEvent = {
    id: 'x',
    kind: 'blacklist',
    title: 't',
    expr: '2027-01-31 ~ 2027-02-15',
  };
  assert.equal(eventCoversDate(event, '2027-02-01', ctx), true);
  assert.equal(eventCoversDate(event, '2027-02-16', ctx), false);
});

test('collectDates 能列出命中日期', () => {
  const ctx = exprCtx();
  const dates = collectDates(parseExpr('周六'), '2026-12-01', '2026-12-31', ctx);
  assert.deepEqual(dates, ['2026-12-05', '2026-12-12', '2026-12-19', '2026-12-26']);
});
