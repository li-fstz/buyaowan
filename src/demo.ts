/**
 * 零依赖演示：用「用户真实场景」跑一遍规划，直接 node src/demo.ts 就能看。
 */

import { planMedication } from './core/planner.ts';
import { breakdown } from './core/supply.ts';
import { canBuyOn, createContext, dayStatus } from './core/calendar.ts';
import { buildMiniCalendar, cellText, type Mark } from './core/minical.ts';
import { todayISO, weekdayCN } from './core/date.ts';
import { collectDates, parseExpr } from './core/expr.ts';
import type { CalendarEvent, Medication, PlanOptions } from './core/types.ts';

const TODAY = process.env.BYW_TODAY ?? todayISO();

// ── 规则集（可互相引用，级联） ────────────────────────────────
const ruleSets: Record<string, string> = {
  // 基础：国家公布的法定节假日
  国家法定假日: '2027-01-31 ~ 2027-02-15',
  // 公司的调休：每个月第一个周六要上班
  调休上班日: '(nth 1 month 周六)',
  // 基础工作日 = 周一至周五 - 法定假日
  基础工作日: '(diff (weekday 1 2 3 4 5) 国家法定假日)',
  // 公司工作日 = 基础工作日 + 调休上班日
  公司工作日: '(| 基础工作日 调休上班日)',
};

const events: CalendarEvent[] = [
  { id: 'w1', kind: 'whitelist', title: '周末买药日', expr: '(weekday 6 0)' },
  { id: 'b1', kind: 'blacklist', title: '下周末出门', expr: '2026-12-12 ~ 2026-12-13' },
  { id: 'b2', kind: 'blacklist', title: '过年不能买药', expr: '国家法定假日' },
];

const meds: Medication[] = [
  {
    id: 'm1',
    name: '二甲双胍缓释片',
    spec: '0.5g',
    pillsPerBox: 30,
    dosePerDay: 2,
    boxes: 1,
    loosePills: 17,
  },
];

const options: PlanOptions = {
  today: TODAY,
  policy: 'whitelist-only',
  horizonDays: 180,
};

const ctx = createContext(ruleSets, events, TODAY);

function line(char = '─', width = 66): string {
  return char.repeat(width);
}

console.log(`\n不药完 · 演示（今天 ${TODAY} ${weekdayCN(TODAY)}）`);
console.log(line());

console.log('\n📐 规则集（可以互相引用）');
for (const [name, expr] of Object.entries(ruleSets)) {
  console.log(`   ${name} = ${expr}`);
}

console.log('\n🗓  规则命中示例');
const makeups = collectDates(parseExpr('调休上班日'), '2026-12-01', '2027-03-01', ctx);
console.log(`   调休上班日：${makeups.join(' ')}`);

for (const med of meds) {
  const plan = planMedication(med, ctx, options);
  const supply = breakdown(med, TODAY);

  console.log(`\n💊 ${med.name}${med.spec ? `（${med.spec}）` : ''}`);
  console.log(
    `   库存：${med.boxes} 盒 × ${med.pillsPerBox} 片 + ${med.loosePills} 片散 = ${supply.totalPills} 片`,
  );
  console.log(`   每天 ${supply.doseText} 片 · 还能吃 ${supply.daysLeft} 天`);
  console.log(`   药吃到 ${plan.lastDoseDate}，断药日 ${plan.runOutDate}`);
  if (plan.deadline) {
    console.log(`   → 死线 ${plan.deadline}（${weekdayCN(plan.deadline)}）：这天不买，${plan.runOutDate} 就断药`);
    console.log(`     能买的日子：${plan.buyDays.join('  ')}   ← 最后一个是死线`);
    console.log(`     ${plan.canBuyToday ? '今天就能买' : `今天不能买，下一个能买的是 ${plan.nextAllowedDate}`}`);
  } else {
    console.log(`   → 断药前没有任何可买日`);
  }
  for (const w of plan.warnings) console.log(`     ⚠ ${w}`);
}

// tiny 日历
const now = new Date(`${TODAY}T00:00:00Z`);
const cal = buildMiniCalendar(now.getUTCFullYear(), now.getUTCMonth() + 1, TODAY);
const marks: Mark[] = [];
for (const med of meds) {
  const plan = planMedication(med, ctx, options);
  if (plan.deadline) marks.push({ date: plan.deadline, kind: 'buy' });
}
for (const week of cal.weeks) {
  for (const cell of week) {
    if (cell.mark) continue;
    const status = dayStatus(cell.date, ctx);
    if (status.blacklisted) cell.mark = { date: cell.date, kind: 'blacklist' };
    else if (status.whitelisted) cell.mark = { date: cell.date, kind: 'whitelist' };
  }
}
for (const mark of marks) {
  for (const week of cal.weeks) {
    for (const cell of week) {
      if (cell.date === mark.date) cell.mark = mark;
    }
  }
}

console.log(`\n📆 ${cal.year} 年 ${cal.month} 月`);
console.log('    一    二    三    四    五    六    日');
for (const week of cal.weeks) {
  console.log(
    '  ' +
      week
        .map((cell) => {
          const text = cellText(cell);
          return cell.inMonth ? text.padEnd(5) : text.padEnd(5).replace(/\d/g, ' ');
        })
        .join(''),
  );
}
console.log('  ● 死线   ○ 能买   ✕ 禁买   □ 今天');
void canBuyOn;
console.log();
