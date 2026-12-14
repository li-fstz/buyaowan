/**
 * 原语表达力实测：把真实的怪异排班模式逐个拿到引擎上试。
 *
 * 这是本次分析的核心——不是查资料，而是量出引擎的能力边界。
 */
import { parseExpr, matches, type RuleContext } from '../src/core/expr.ts';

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

/** 从 2026-12-12 起 400 天，列出命中的日期 */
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
  /** 真实世界描述 */
  desc: string;
  /** 尝试用现有原语表达 */
  attempt?: string;
  /** 期望的命中模式（用于人工核对） */
  note?: string;
}

const CASES: Case[] = [
  {
    name: '标准工作日',
    desc: '周一到周五上班',
    attempt: '(weekday 1 2 3 4 5)',
  },
  {
    name: '单双周（大周/小周）',
    desc: '单周上 6 天休 1 天，双周上 5 天休 2 天；或按自然周奇偶交替安排',
    attempt: undefined,
    note: '需要「这是第几周」的概念',
  },
  {
    name: '隔周休（两周一轮）',
    desc: '每隔一周的周六休息',
    attempt: undefined,
    note: '需要按周序号奇偶筛选',
  },
  {
    name: '三班倒（8 天一轮）',
    desc: '早班→中班→晚班→休→早班…，8 天一个循环',
    attempt: undefined,
    note: '需要「距离基准日第几天」+ 取模',
  },
  {
    name: '两班倒',
    desc: '白班夜班交替',
    attempt: undefined,
    note: '同上',
  },
  {
    name: '每月连续放几天',
    desc: '每月 1 号开始连休 5 天',
    attempt: undefined,
    note: '需要「每月第 k 天起连续 N 天」',
  },
  {
    name: '每月最后一天上班',
    desc: '月末最后一天要值班',
    attempt: undefined,
    note: '需要「每月最后一天」',
  },
  {
    name: '工作日第 N 个周五',
    desc: '每月第 2 个周五发工资',
    attempt: '(nth 2 month (& (weekday 5) 工作日))',
  },
  {
    name: '节假日后第一个工作日',
    desc: '春节后第一个工作日',
    attempt: undefined,
    note: '需要「紧跟在某集合之后的第一个」',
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
    attempt: undefined,
    note: '需要「晚于某日期」的比较',
  },
  {
    name: '季度末',
    desc: '每季度最后一周',
    attempt: undefined,
    note: 'unit 不支持 quarter',
  },
];

console.log('════════════════════════════════════════════════════════════');
console.log('  现有原语的表达力实测');
console.log('════════════════════════════════════════════════════════════\n');

for (const c of CASES) {
  console.log(`【${c.name}】`);
  console.log(`  现实：${c.desc}`);
  if (!c.attempt) {
    console.log(`  现有原语：❌ 表达不了${c.note ? `（${c.note}）` : ''}`);
    console.log();
    continue;
  }
  try {
    const days = hit(c.attempt);
    console.log(`  表达式：${c.attempt}`);
    console.log(`  ✅ 可表达，400 天命中 ${days.length} 天`);
    console.log(`  前 10 天：${days.slice(0, 10).join(' ')}`);
  } catch (e) {
    console.log(`  表达式：${c.attempt}`);
    console.log(`  ❌ 报错：${(e as Error).message}`);
  }
  console.log();
}
