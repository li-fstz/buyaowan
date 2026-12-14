/**
 * 原语表达力实测：把真实的怪异排班模式逐个拿到引擎上试。
 *
 * 这是本次分析的核心——不是查资料，而是量出引擎的能力边界。
 * 原语扩展后，这里的失败清单已经全部变成可表达。
 */
import { parseExpr, matches, collectDates, type RuleContext } from '../src/core/expr.ts';

const ctx: RuleContext = {
  ruleSets: {
    法定假日: '2027-01-31 ~ 2027-02-15',
    工作日: '(weekday 1 2 3 4 5)',
  },
  today: '2026-12-12',
  cache: new Map(),
  stack: [],
};

const expr = (s: string) => ({ source: s, node: parseExpr(s).node });

function hit(src: string, days = 400): string[] {
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.UTC(2026, 11, 12 + i)).toISOString().slice(0, 10);
    if (matches(expr(src), d, ctx)) out.push(d);
  }
  return out;
}

interface Case {
  name: string;
  desc: string;
  attempt: string;
  note?: string;
}

const CASES: Case[] = [
  {
    name: '标准工作日',
    desc: '周一到周五上班',
    attempt: '(weekday 1 2 3 4 5)',
  },
  {
    name: '大周/小周（单双周）',
    desc: '单周上 6 天休 1 天，双周上 5 天休 2 天',
    attempt: '(& (weekday 1 2 3 4 5 6) (| (= (mod (week-index 2027-01-04) 2) 1) (! (= (weekday) 6))))',
    note: '用 week-index（连续周序号）而不是 ISO 周号——后者跨年会回绕',
  },
  {
    name: '隔周休',
    desc: '每隔一周的周六休息',
    attempt: '(& (weekday 6) (= (mod (week-index 2027-01-04) 2) 0))',
  },
  {
    name: '三班倒（8 天一轮）',
    desc: '早班→中班→晚班→休→早班…，8 天一个循环',
    attempt: '(in-cycle 2027-01-03 8 0 1)',
    note: '早/中班；余数 2,3 是晚班，4-7 是休息',
  },
  {
    name: '两班倒',
    desc: '白班夜班交替',
    attempt: '(in-cycle 2027-01-03 4 0 1)',
  },
  {
    name: '轮休（每人轮一周）',
    desc: '甲乙丙丁轮流，每人轮一周',
    attempt: '(= (mod (week-index 2027-01-04) 4) 0)',
  },
  {
    name: '每月连续放几天',
    desc: '每月 1 号开始连休 5 天',
    attempt: '(day-offset-in-month 1 5)',
  },
  {
    name: '每月最后一天上班',
    desc: '月末最后一天要值班',
    attempt: '(last-day-of-month)',
  },
  {
    name: '工作日第 N 个周五',
    desc: '每月第 2 个周五发工资',
    attempt: '(nth 2 month (& (weekday 5) 工作日))',
  },
  {
    name: '节假日后第一个工作日',
    desc: '春节后第一个工作日',
    attempt: '(first-after 2027-02-15 工作日)',
    note: '注意：这产生的是「一个具体日期」，不是一个循环规则',
  },
  {
    name: '每月 5 号和 20 号',
    desc: '月中、月末各一次',
    attempt: '(day-of-month 5 20)',
  },
  {
    name: '每年固定日期',
    desc: '每年 3 月 15 日体检',
    attempt: '(& (month-of-year 3) (day-of-month 15))',
  },
  {
    name: '第 N 天之后',
    desc: '从某个基准日之后一直有效',
    attempt: '(> (day-index 2027-01-01) 0)',
  },
  {
    name: '季度末',
    desc: '每季度最后一个工作日',
    attempt: '(nth -1 quarter 工作日)',
  },
  {
    name: '综合工时的轮换',
    desc: '以 15 天为周期轮换岗位',
    attempt: '(in-cycle 2027-01-03 15 0 1 2)',
  },
];

console.log('════════════════════════════════════════════════════════════');
console.log('  原语表达力实测（扩展后）');
console.log('════════════════════════════════════════════════════════════\n');

let ok = 0;
for (const c of CASES) {
  console.log(`【${c.name}】`);
  console.log(`  现实：${c.desc}`);
  try {
    const days = hit(c.attempt);
    ok += 1;
    console.log(`  表达式：${c.attempt}`);
    console.log(`  ✅ 可表达，400 天命中 ${days.length} 天`);
    console.log(`  前 10 天：${days.slice(0, 10).join(' ')}`);
    if (c.note) console.log(`  ℹ ${c.note}`);
  } catch (e) {
    console.log(`  表达式：${c.attempt}`);
    console.log(`  ❌ 报错：${(e as Error).message}`);
  }
  console.log();
}
console.log(`${ok}/${CASES.length} 个现实排班场景已可表达`);

// 交叉验证：大小周的奇偶必须严格交替（跨年处也不能断）
console.log('\n════════ 交叉验证：大小周奇偶严格交替 ════════\n');
const big = collectDates(
  expr('(& (weekday 6) (= (mod (week-index 2027-01-04) 2) 1))'),
  '2026-10-01',
  '2027-06-30',
  ctx,
);
const allSat = collectDates(expr('(weekday 6)'), '2026-10-01', '2027-06-30', ctx);
console.log(`  2026-10 ~ 2027-06 共 ${allSat.length} 个周六，命中 ${big.length} 个`);
let alternates = true;
for (let i = 1; i < big.length; i += 1) {
  const gap =
    (new Date(`${big[i]}T00:00:00Z`).getTime() - new Date(`${big[i - 1]}T00:00:00Z`).getTime()) /
    86400000;
  if (gap !== 14) {
    alternates = false;
    console.log(`  ❌ ${big[i - 1]} → ${big[i]} 间隔 ${gap} 天（应为 14）`);
  }
}
console.log(`  ${alternates ? '✅ 严格交替，跨年无断裂' : '❌ 存在断裂'}`);
