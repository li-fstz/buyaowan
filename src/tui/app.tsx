/**
 * 不药完 TUI —— 终端界面。
 *
 * 键位：
 *   1/2/3/4/5 或 tab  切换 计划 / 日历 / 药品 / 事件 / 规则
 *   ↑ ↓            选择药品
 *   ← →            翻月
 *   b              登记「买了几盒」
 *   s              登记「散片还有几片」
 *   r              拆一盒
 *   q / esc        退出
 */

import { pathToFileURL } from 'node:url';
import { Box, Text, render, useApp, useInput } from 'ink';
import React, { useMemo, useState } from 'react';
import TextInput from 'ink-text-input';

import { MiniCalendar } from './MiniCalendar.tsx';
import { RuleForm } from './RuleForm.tsx';
import { planAll, resolvePolicy } from '../core/planner.ts';
import { breakdown, registerMissed } from '../core/supply.ts';
import { dayStatus, type PlanContext } from '../core/calendar.ts';
import { buildMiniCalendar, type Mark } from '../core/minical.ts';
import { formatCN, todayISO, weekdayCN, addDays } from '../core/date.ts';
import { loadData, saveData, toContext, toMedications, toPlanOptions } from '../store/store.ts';
import type { Data } from '../store/schema.ts';
import type { ISODate, Medication, PurchasePlan } from '../core/types.ts';

const VIEWS = ['计划', '药品', '事件', '规则'] as const;

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

function App() {
  const { exit } = useApp();
  const today: ISODate = todayISO();
  const [data, setData] = useState<Data>(() => loadData());
  const [view, setView] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [month, setMonth] = useState(() => {
    const now = new Date(`${today}T00:00:00Z`);
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
  });
  const [mode, setMode] = useState<'normal' | 'boxes' | 'pills'>('normal');  const [input, setInput] = useState('');
  // 正在编辑的规则集名（null = 不在编辑）
  const [editingRule, setEditingRule] = useState<string | null>(null);
  // 规则列表的光标（药品和规则各用各的）
  const [ruleCursor, setRuleCursor] = useState(0);

  const meds = useMemo(() => toMedications(data), [data]);
  const options = useMemo(() => toPlanOptions(data, today), [data, today]);
  const ctx: PlanContext = useMemo(() => toContext(data, today), [data, today]);
  const ruleNames = useMemo(() => Object.keys(data.ruleSets), [data]);

  const plans: PurchasePlan[] = useMemo(
    () => planAll(meds, ctx, options),
    [meds, ctx, options],
  );

  const policy = resolvePolicy(data.settings.policy, data.events);

  const marks: Mark[] = useMemo(() => {
    const result: Mark[] = [];
    // 先标名单：黑名单 / 白名单
    const cal = buildMiniCalendar(month.year, month.month, today);
    for (const week of cal.weeks) {
      for (const cell of week) {
        if (cell.mark) continue;
        const status = dayStatus(cell.date, ctx);
        if (status.blacklisted) result.push({ date: cell.date, kind: 'blacklist' });
        else if (status.whitelisted) result.push({ date: cell.date, kind: 'whitelist' });
      }
    }
    // 后标死线：同一天既是白名单又是死线时，死线优先
    for (const plan of plans) {
      if (plan.deadline) result.push({ date: plan.deadline, kind: 'buy' });
    }
    return result;
  }, [plans, ctx, month, today]);

  useInput((inputKey, key) => {
    // 编辑规则时，键盘归表单管
    if (editingRule) return;
    if (mode !== 'normal') {
      if (key.escape) {
        setMode('normal');
        setInput('');
      }
      return;
    }
    if (inputKey === 'q' || key.escape) {
      exit();
      return;
    }
    if (inputKey >= '1' && inputKey <= '4') {
      setView(Number(inputKey) - 1);
      return;
    }
    if (inputKey === 't') {
      const now = new Date(`${today}T00:00:00Z`);
      setMonth({ year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 });
      return;
    }
    if (key.tab) {
      setView((v) => (v + 1) % VIEWS.length);
      return;
    }
    if (key.upArrow) {
      if (view === 3) {
        setRuleCursor((c) => Math.max(0, c - 1));
        return;
      }
      setCursor((c) => Math.max(0, c - 1));
      return;
    }
    if (key.downArrow) {
      if (view === 3) {
        setRuleCursor((c) => Math.min(Math.max(0, ruleNames.length - 1), c + 1));
        return;
      }
      setCursor((c) => Math.min(Math.max(0, meds.length - 1), c + 1));
      return;
    }
    if (key.leftArrow) {
      setMonth((m) => shiftMonth(m.year, m.month, -1));
      return;
    }
    if (key.rightArrow) {
      setMonth((m) => shiftMonth(m.year, m.month, 1));
      return;
    }
    // 规则视图：e 进入表单编辑
    if (view === 3) {
      if (inputKey === 'e') {
        const target = ruleNames[ruleCursor];
        if (target) setEditingRule(target);
        return;
      }
      return;
    }
    const med = meds[cursor];
    if (!med) return;
    if (inputKey === 'b') {
      setMode('boxes');
      setInput('');
      return;
    }
    if (inputKey === 's') {
      setMode('pills');
      setInput('');
      return;
    }
    if (inputKey === 'r') {
      const next = structuredClone(data);
      const target = next.medications.find((m) => m.id === med.id);
      if (target && target.boxes > 0) {
        target.boxes -= 1;
        target.loosePills += target.pillsPerBox;
        saveData(next);
        setData(next);
      }
      return;
    }
    if (inputKey === 'm') {
      // 登记昨天漏服——漏服不扣库存
      const next = structuredClone(data);
      const target = next.medications.find((m) => m.id === med.id);
      if (target) {
        const added = registerMissed(target, [addDays(today, -1)]);
        if (added.length > 0) {
          saveData(next);
          setData(next);
        }
      }
    }
  });

  const submit = (value: string) => {
    const med = meds[cursor];
    const amount = Math.max(0, Math.floor(Number(value) || 0));
    if (med && amount > 0) {
      const next = structuredClone(data);
      const target = next.medications.find((m) => m.id === med.id);
      if (target) {
        if (mode === 'boxes') target.boxes += amount;
        else target.loosePills += amount;
        saveData(next);
        setData(next);
      }
    }
    setMode('normal');
    setInput('');
  };

  const selectedMed = meds[cursor];

  // 编辑规则时，整个界面让位给表单
  if (editingRule && data.ruleSets[editingRule] !== undefined) {
    return (
      <RuleForm
        name={editingRule}
        source={data.ruleSets[editingRule]!}
        ruleSets={ruleNames.filter((n) => n !== editingRule)}
        definitions={data.ruleSets}
        onSave={(source) => {
          const next = structuredClone(data);
          next.ruleSets[editingRule] = source;
          saveData(next);
          setData(next);
          setEditingRule(null);
        }}
        onCancel={() => setEditingRule(null)}
      />
    );
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box>
        <Text bold color="green">
          不药完
        </Text>
        <Text dimColor>
          {'  '}
          {today} {weekdayCN(today)}
        </Text>
      </Box>

      <Box marginTop={1}>
        {VIEWS.map((label, index) => (
          <Text key={label} color={index === view ? 'green' : undefined} dimColor={index !== view}>
            {` ${index + 1} ${label} `}
          </Text>
        ))}
      </Box>

      <Box marginTop={1} flexDirection="column">
        {view === 0 && (
          <PlanView
            plans={plans}
            today={today}
            cursor={cursor}
            month={month}
            marks={marks}
            policyLabel={policy === 'whitelist-only' ? '只有白名单日能买' : '除黑名单外都能买'}
          />
        )}
        {view === 1 && <MedsView meds={meds} cursor={cursor} today={today} />}
        {view === 2 && <EventsView data={data} />}
        {view === 3 && <RulesView data={data} cursor={ruleCursor} />}
      </Box>

      <Box marginTop={1} flexDirection="column">
        {mode === 'normal' ? (
          <Text dimColor>
            {view === 3
              ? '↑↓ 选规则 · e 编辑（可视化表单） · 1-4 切换页面 · q 退出'
              : '↑↓ 选药品 · ←→ 切月 · t 回本月 · b 登记买了多少盒 · s 登记散片 · r 拆一盒 · m 昨天漏服 · q 退出'}
          </Text>
        ) : (
          <Box>
            <Text color="yellow">
              {selectedMed ? `${selectedMed.name}：` : ''}
              {mode === 'boxes' ? '这次买了多少盒？' : '登记几片散装的？'}{' '}
            </Text>
            <TextInput value={input} onChange={setInput} onSubmit={submit} focus />
          </Box>
        )}
      </Box>
    </Box>
  );
}

function PlanView({
  plans,
  today,
  cursor,
  month,
  marks,
  policyLabel,
}: {
  plans: PurchasePlan[];
  today: ISODate;
  cursor: number;
  month: { year: number; month: number };
  marks: Mark[];
  policyLabel: string;
}) {
  if (plans.length === 0) {
    return <Text dimColor>还没有登记药品，先用 `byw meds add` 加一个。</Text>;
  }

  const plan = plans[Math.min(cursor, plans.length - 1)];
  const color = plan.status === 'safe' ? 'green' : plan.status === 'tight' ? 'yellow' : 'red';

  return (
    <Box flexDirection="column">
      <Box>
        <Text bold>{plan.name}</Text>
        {plan.spec ? <Text dimColor>{` (${plan.spec})`}</Text> : null}
        <Text dimColor>
          {`  库存 ${plan.supply.totalPills} 片 · 每天 ${plan.supply.doseText} 片 · 还能吃 ${plan.supply.daysLeft} 天`}
        </Text>
      </Box>
      <Text dimColor>{`药吃到 ${plan.lastDoseDate}，断药日 ${plan.runOutDate}`}</Text>

      {plan.deadline ? (
        <>
          <Box>
            <Text color={color} bold>
              {`→ 死线 ${plan.deadline}（${weekdayCN(plan.deadline)}）`}
            </Text>
            <Text dimColor>  这天不买就断药</Text>
          </Box>
          <Text>
            {plan.buyDays.slice(0, 8).map((d, i) => (
              <Text key={d} color={d === plan.deadline ? 'green' : 'cyan'} bold={d === plan.deadline}>
                {`${i > 0 ? ' ' : ''}${d}${d === plan.deadline ? '←' : ''}`}
              </Text>
            ))}
            {plan.buyDays.length > 8 ? (
              <Text dimColor>{` …还有 ${plan.buyDays.length - 8} 个`}</Text>
            ) : null}
          </Text>
          <Text dimColor>
            {plan.canBuyToday ? '今天就能买' : `今天（${today} ${weekdayCN(today)}）不能买`}
          </Text>
        </>
      ) : (
        <Text color="red" bold>
          断药前没有任何可买日
        </Text>
      )}
      {plan.warnings.map((w) => (
        <Text key={w} color="yellow">{`⚠ ${w}`}</Text>
      ))}

      <Box marginTop={1} flexDirection="column">
        <Box>
          <Text bold>{`${month.year} 年 ${month.month} 月`}</Text>
          <Text dimColor>  ← → 切月 · t 回本月</Text>
        </Box>
        <MiniCalendar year={month.year} month={month.month} today={today} marks={marks} />
        <Box>
          <Text color="green" bold>
            ●
          </Text>
          <Text dimColor> 死线 </Text>
          <Text color="cyan" bold>
            ○
          </Text>
          <Text dimColor> 能买 </Text>
          <Text color="red" bold>
            ✕
          </Text>
          <Text dimColor> 禁买 </Text>
          <Text bold>□</Text>
          <Text dimColor> 今天 · {policyLabel}</Text>
        </Box>
      </Box>
    </Box>
  );
}

function MedsView({ meds, cursor, today }: { meds: Medication[]; cursor: number; today: string }) {
  if (meds.length === 0) return <Text dimColor>还没有药品。</Text>;
  return (
    <>
      {meds.map((med, index) => {
        const s = breakdown(med, today);
        const remaining = Math.max(0, s.usablePills - s.consumedPills);
        return (
          <Box key={med.id} flexDirection="column">
            <Box>
              <Text color={index === cursor ? 'green' : undefined} bold={index === cursor}>
                {index === cursor ? '❯ ' : '  '}
                {med.name}{' '}
              </Text>
              <Text dimColor>
                {`${med.boxes} 盒×${med.pillsPerBox} + ${med.loosePills} 片散 = ${s.totalPills} 片 · 每天 ${s.doseText} 片 · 还能吃 ${s.daysLeft} 天`}
              </Text>
            </Box>
            {s.elapsedDays > 0 && (
              <Text dimColor>
                {`  ${s.countedAt} 盘点，已吃 ${s.consumedPills} 片，还剩 ${remaining} 片`}
                {s.missedDays > 0 ? `（漏服 ${s.missedDays} 天不计）` : ''}
              </Text>
            )}
          </Box>
        );
      })}
    </>
  );
}

function EventsView({ data }: { data: Data }) {
  if (data.events.length === 0) return <Text dimColor>还没有事件。</Text>;
  return (
    <>
      {data.events.map((ev) => (
        <Box key={ev.id}>
          <Text color={ev.kind === 'whitelist' ? 'cyan' : 'red'}>
            {ev.kind === 'whitelist' ? '白名单' : '黑名单'}{' '}
          </Text>
          <Text bold>{ev.title}</Text>
          <Text dimColor>{`  ${ev.expr}`}</Text>
        </Box>
      ))}
    </>
  );
}

function RulesView({ data, cursor }: { data: Data; cursor: number }) {
  const names = Object.keys(data.ruleSets);
  if (names.length === 0) {
    return (
      <Box flexDirection="column">
        <Text dimColor>还没有规则集。</Text>
        <Text dimColor>{'  byw rules add 法定假日 "2027-01-31 ~ 2027-02-15"'}</Text>
        <Text dimColor>{'  byw rules add 调休上班日 "(nth 1 month 周六)"'}</Text>
        <Text dimColor>{'  byw rules add 基础工作日 "(diff (weekday 1 2 3 4 5) 法定假日)"'}</Text>
        <Text dimColor>{'  byw rules add 工作日 "(| 基础工作日 调休上班日)"'}</Text>
      </Box>
    );
  }
  return (
    <>
      {names.map((name, i) => (
        <Box key={name}>
          <Text bold color={i === cursor ? 'green' : undefined}>
            {i === cursor ? '▸ ' : '  '}
            {name}
          </Text>
          <Text dimColor>{`  = ${data.ruleSets[name]}`}</Text>
        </Box>
      ))}
      <Text dimColor>{'  按 e 编辑选中的规则（可视化表单）'}</Text>
    </>
  );
}

export async function runTui(): Promise<void> {
  const instance = render(<App />);
  await instance.waitUntilExit();
}

// 直接执行本文件时启动界面（npm run tui）
const invokedDirectly =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  await runTui();
}
