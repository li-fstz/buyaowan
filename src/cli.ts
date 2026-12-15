#!/usr/bin/env node
/**
 * 不药完 CLI —— 回答一个问题：哪天去买药。
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { cancel, confirm, intro, isCancel, note, outro, select, text } from '@clack/prompts';

import { planAll } from './core/planner.ts';
import { breakdown, registerMissed, unregisterMissed } from './core/supply.ts';
import { parseEventExpr } from './core/parse.ts';
import { diffDays, formatCN, todayISO, weekdayCN, makeId, addDays, isISODate } from './core/date.ts';
import {
  collectNameRefs,
  detectCycle,
  matches,
  parseExpr,
  describe as describeExpr,
  describeHuman,
} from './core/expr.ts';
import { formatDose, parseDose, type DoseFraction } from './core/fraction.ts';
import { loadData, saveData, toContext, toMedications, toPlanOptions } from './store/store.ts';
import { DEFAULT_MED, type Data } from './store/schema.ts';
import type { CalendarEvent, Medication, PurchasePlan, SupplyBreakdown } from './core/types.ts';

const VERSION = '0.3.0';

// ── 展示辅助 ────────────────────────────────────────────────

/** 终端显示宽度：CJK 全角字符算 2 格 */
function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      code === 0x2329 ||
      code === 0x232a ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6);
    width += wide ? 2 : 1;
  }
  return width;
}

/** 按显示宽度补空格 */
function padDisplay(text: string, width: number): string {
  const pad = width - displayWidth(text);
  return pad > 0 ? `${text}${' '.repeat(pad)}` : text;
}
function statusTag(plan: PurchasePlan): string {
  if (plan.status === 'safe') return chalk.green(`● 还有 ${plan.buyDays.length} 次机会`);
  if (plan.status === 'tight') return chalk.yellow('● 只剩最后一次');
  return chalk.red('● 会断药');
}

/**
 * 库存一行：盘点日的存量 + 这期间吃掉的量 + 现在的实际剩余。
 *
 * 有 countedAt 且已经过去几天时，要说清楚「登记时 306 片，这几天吃了 13 片，还剩 293 片」，
 * 否则用户看到的数字和药盒里的对不上。
 */
function supplyLine(supply: SupplyBreakdown): string {
  const base = `每天 ${supply.doseText} 片 · 还能吃 ${supply.daysLeft} 天`;
  if (!supply.countedAt || supply.elapsedDays === 0) {
    return `库存 ${supply.totalPills} 片 · ${base}`;
  }
  const missed = supply.missedDays > 0 ? chalk.dim(`（漏服 ${supply.missedDays} 天不计）`) : '';
  return (
    `库存 ${supply.totalPills} 片（${supply.countedAt} 盘点）· ` +
    `已吃 ${supply.consumedPills} 片 · ` +
    `还剩 ${Math.max(0, supply.usablePills - supply.consumedPills)} 片 · ${base}${missed}`
  );
}

function printPlan(plan: PurchasePlan, today: string): void {
  console.log(`\n  ${chalk.bold(plan.name)}${plan.spec ? chalk.dim(`（${plan.spec}）`) : ''}`);
  console.log(`    ${supplyLine(plan.supply)}`);
  console.log(`    药吃到 ${plan.lastDoseDate}（断药日 ${plan.runOutDate}）`);

  if (plan.deadline) {
    console.log(
      `    ${statusTag(plan)}  →  ${chalk.bold('死线')} ` +
        `${chalk.bold.green(`${plan.deadline}（${weekdayCN(plan.deadline)}）`)}：这天不买，${plan.runOutDate} 就断药`,
    );
    const shown = plan.buyDays.slice(0, 8);
    const rest = plan.buyDays.length - shown.length;
    const list = shown
      .map((d) => (d === plan.deadline ? chalk.bold.green(`${d}←`) : chalk.cyan(d)))
      .join(chalk.dim('、'));
    console.log(`      能买的日子：${list}${rest > 0 ? chalk.dim(` …还有 ${rest} 个`) : ''}`);

    // 空窗：两个可买日之间隔了 7 天以上，直说清楚
    const gaps = plan.buyDays
      .slice(1)
      .map((date, index) => ({
        from: plan.buyDays[index],
        to: date,
        days: diffDays(plan.buyDays[index], date) - 1,
      }))
      .filter((gap) => gap.days >= 7);
    if (gaps.length > 0) {
      console.log(
        chalk.dim('      空窗：') +
          gaps
            .map((gap) => `${chalk.cyan(gap.from)} → ${chalk.cyan(gap.to)} ${chalk.yellow(`${gap.days} 天买不到`)}`)
            .join(chalk.dim('、')),
      );
    }
    console.log(
      `      ${plan.canBuyToday ? chalk.green('今天就能买') : chalk.dim(`今天（${today} ${weekdayCN(today)}）不能买`)}`,
    );
  } else {
    console.log(`    ${statusTag(plan)}  →  ${chalk.red('断药前没有任何可买日')}`);
  }
  if (!plan.deadline) console.log(`      ${chalk.dim(plan.reason)}`);
  for (const w of plan.warnings) console.log(`      ${chalk.yellow('⚠')} ${w}`);
}

function medicationById(data: Data, idOrName: string): Medication | undefined {
  return (
    data.medications.find((m) => m.id === idOrName) ??
    data.medications.find((m) => m.name.includes(idOrName))
  );
}

/** commander 的 collect：让同一个 option 可以重复写（--missed a --missed b） */
function collect(value: string, previous: string[] = []): string[] {
  return previous.concat([value]);
}

/** 把用户输入的剂量转成存储值：整数存数字，分数存 {num,den} */
function toDoseValue(input: string | undefined): number | DoseFraction {
  const parsed = parseDose(input ?? '1');
  if (!parsed) return 1;
  return parsed.den === 1 ? parsed.num : { num: parsed.num, den: parsed.den };
}

/** 找出所有引用了某个规则集的地方 */
function findReferences(data: Data, target: string): string[] {
  const refs: string[] = [];
  const known = Object.keys(data.ruleSets);
  const check = (source: string): boolean => {
    try {
      return collectNameRefs(parseExpr(source, { knownNames: known })).includes(target);
    } catch {
      return false;
    }
  };
  for (const [name, expr] of Object.entries(data.ruleSets)) {
    if (name === target) continue;
    if (check(expr)) refs.push(`规则集「${name}」`);
  }
  for (const event of data.events) {
    if (check(event.expr)) refs.push(`事件「${event.title}」`);
  }
  return refs;
}

/** 校验一条表达式（并检测规则集循环依赖） */
function validateExpr(
  data: Data,
  source: string,
  extraNames: string[] = [],
): { ok: true; normalized: string } | { ok: false; error: string } {
  try {
    const known = [...Object.keys(data.ruleSets), ...extraNames];
    const expr = parseExpr(source, { knownNames: known });
    const normalized = describeExpr(expr);
    const probe = { ...data.ruleSets };
    for (const name of extraNames) probe[name] = normalized;
    const cycle = detectCycle(probe);
    if (cycle) return { ok: false, error: `规则集循环依赖：${cycle.join(' → ')}` };
    return { ok: true, normalized };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

// ── 命令 ────────────────────────────────────────────────────
const program = new Command();

program
  .name('byw')
  .description('不药完 —— 规划什么时候去买药（默认不可买，白名单解禁，黑名单一票否决）')
  .version(VERSION);

program
  .command('plan', { isDefault: true })
  .description('查看下次该哪天去买药')
  .option('-t, --today <date>', '以指定日期为基准（YYYY-MM-DD）')
  .option('--json', '输出 JSON')
  .action((opts: { today?: string; json?: boolean }) => {
    const data = loadData();
    const today = opts.today ?? todayISO();
    const options = toPlanOptions(data, today);
    const ctx = toContext(data, today);
    const meds = toMedications(data);
    const plans = planAll(meds, ctx, options);

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            today,
            plans: plans.map((p) => ({
              name: p.name,
              deadline: p.deadline,
              buyDays: p.buyDays,
              nextAllowedDate: p.nextAllowedDate,
              canBuyToday: p.canBuyToday,
              lastDoseDate: p.lastDoseDate,
              runOutDate: p.runOutDate,
              status: p.status,
              reason: p.reason,
              warnings: p.warnings,
              daysLeft: p.supply.daysLeft,
            })),
          },
          null,
          2,
        ),
      );
      return;
    }

    if (meds.length === 0) {
      console.log(
        chalk.yellow('\n  还没有登记药品。先来一条：\n') + chalk.cyan('    byw meds add\n'),
      );
      return;
    }

    console.log(chalk.dim(`\n  不药完 · 购药计划（${today} ${weekdayCN(today)}）`));
    console.log(chalk.dim(`  ${'─'.repeat(58)}`));
    for (const plan of plans) printPlan(plan, today);

    const hasWhitelist = data.events.some((e) => e.kind === 'whitelist');
    if (!hasWhitelist && data.settings.policy === 'whitelist-only') {
      console.log(
        chalk.yellow('\n  ⚠ 默认只有白名单日能买，你现在一条白名单都没有。先加一条：'),
      );
      console.log(chalk.cyan('    byw events add "(weekday 6 0)" --whitelist --title "周末买药日"'));
    }
    for (const err of ctx.errors) console.log(chalk.red(`  ⚠ ${err}`));
    console.log();
  });

const meds = program.command('meds').description('药品登记与库存');

meds
  .command('list')
  .description('列出所有药品和库存')
  .action(() => {
    const data = loadData();
    const today = todayISO();
    if (data.medications.length === 0) {
      console.log(chalk.yellow('\n  还没有药品，用 `byw meds add` 登记一个。\n'));
      return;
    }
    console.log();
    for (const med of data.medications) {
      const s = breakdown(med, today);
      console.log(
        `  ${chalk.bold(med.name)} ${chalk.dim(med.id)}  ${chalk.dim(med.spec ?? '')}`,
      );
      console.log(
        `    ${med.boxes} 盒 × ${med.pillsPerBox} 片 + ${med.loosePills} 片散 = ${s.totalPills} 片`,
      );
      console.log(`    ${supplyLine(s)}`);
    }
    console.log();
  });

meds
  .command('add')
  .description('交互式登记一个药品（给 --name 就走非交互模式）')
  .option('--name <name>', '药品名称')
  .option('--spec <spec>', '规格')
  .option('--pills-per-box <n>', '一盒多少片')
  .option('--dose-per-day <n>', '每天吃多少片')
  .option('--boxes <n>', '现在有几整盒')
  .option('--loose-pills <n>', '有几片散装')
  .option('--reorder-days <n>', '还剩多少天就该去买药')
  .option('--price <n>', '每盒多少钱')
  .action(async (opts: Record<string, string | undefined>) => {
    if (opts.name) {
      const med: Medication = {
        id: makeId('med'),
        name: opts.name,
        spec: opts.spec,
        pillsPerBox: Math.max(1, Number(opts.pillsPerBox) || 30),
        dosePerDay: toDoseValue(opts.dosePerDay),
        boxes: Math.max(0, Number(opts.boxes) || 0),
        loosePills: Math.max(0, Math.floor(Number(opts.loosePills) || 0)),
        countedAt: todayISO(),
        pricePerBox: opts.price ? Number(opts.price) || undefined : undefined,
      };
      const data = loadData();
      data.medications.push(med);
      saveData(data);
      const supply = breakdown(med, med.countedAt);
      console.log(chalk.green(`  已登记：${med.name}（${med.id}）`));
      console.log(
        chalk.dim(
          `    ${med.boxes} 盒 × ${med.pillsPerBox} 片 + ${med.loosePills} 片散 = ${supply.totalPills} 片` +
            ` · 每天 ${supply.doseText} 片 · 还能吃 ${supply.daysLeft} 天`,
        ),
      );
      return;
    }

    intro('登记新药品');
    const name = await text({ message: '药品名称', placeholder: '例如：二甲双胍缓释片' });
    if (isCancel(name)) return cancel('已取消');
    const spec = await text({ message: '规格（可跳过）', placeholder: '例如：0.5g' });
    if (isCancel(spec)) return cancel('已取消');
    const pillsPerBox = await text({ message: '一盒多少片', placeholder: '例如：30' });
    if (isCancel(pillsPerBox)) return cancel('已取消');
    const doseInput = await text({
      message: '每天吃多少片（分数直接写，例如 1/3）',
      placeholder: '例如：2 或 1/3',
    });
    if (isCancel(doseInput)) return cancel('已取消');
    const parsedDose = parseDose(String(doseInput));
    if (!parsedDose) {
      cancel(`看不懂「${doseInput}」，可以写 2、1.5、1/3、三分之一、1片半`);
      process.exitCode = 1;
      return;
    }
    // 立刻回显，填错了当场能看见
    const doseValue = parsedDose.den === 1 ? parsedDose.num : { num: parsedDose.num, den: parsedDose.den };
    note(
      `每天 ${formatDose(doseValue)} 片` +
        (parsedDose.den === 1 ? '' : chalk.dim(`（= ${(parsedDose.num / parsedDose.den).toFixed(4).replace(/0+$/, '')} 片）`)),
      '剂量确认',
    );
    const boxes = await text({ message: '现在有几整盒', placeholder: '例如：1', defaultValue: '0' });
    if (isCancel(boxes)) return cancel('已取消');
    const loose = await text({
      message: '有几片散装的（已拆盒的）',
      placeholder: '例如：17',
      defaultValue: '0',
    });
    if (isCancel(loose)) return cancel('已取消');
    const price = await text({ message: '每盒多少钱（可跳过）', placeholder: '例如：28.5' });
    if (isCancel(price)) return cancel('已取消');

    const med: Medication = {
      id: makeId('med'),
      name: String(name),
      spec: spec ? String(spec) : undefined,
      pillsPerBox: Math.max(1, Number(pillsPerBox) || 1),
      dosePerDay: parsedDose.den === 1 ? parsedDose.num : { num: parsedDose.num, den: parsedDose.den },
      boxes: Math.max(0, Number(boxes) || 0),
      loosePills: Math.max(0, Math.floor(Number(loose) || 0)),
      countedAt: todayISO(),
      pricePerBox: price ? Number(price) || undefined : undefined,
    };
    const data = loadData();
    data.medications.push(med);
    saveData(data);
    outro(chalk.green(`已登记：${med.name}`));
  });

meds
  .command('stock')
  .description('登记买了多少药 / 拆盒 / 漏服')
  .argument('<id>', '药品 id 或名称片段')
  .option('--add-boxes <n>', '增加整盒数')
  .option('--add-pills <n>', '增加散装片数')
  .option('--set-boxes <n>', '设置为整盒数（视为今天盘点）')
  .option('--set-pills <n>', '设置为散装片数（视为今天盘点）')
  .option('--open-box', '拆一盒：整盒 -1，散片 +每盒片数')
  .option('--missed <date>', '登记某天漏服（这天不扣库存），如 2026-12-13（可重复）', collect)
  .option('--missed-days <n>', '登记最近 N 天漏服')
  .option('--un-miss <date>', '撤销某天的漏服登记')
  .action(
    (
      id: string,
      opts: {
        addBoxes?: string;
        addPills?: string;
        setBoxes?: string;
        setPills?: string;
        openBox?: boolean;
        missed?: string[];
        missedDays?: string;
        unMiss?: string;
      },
    ) => {
      const data = loadData();
      const med = medicationById(data, id);
      if (!med) {
        console.log(chalk.red(`  找不到药品：${id}`));
        process.exitCode = 1;
        return;
      }
      const today = todayISO();

      // ── 漏服登记 ──
      if (opts.missed && opts.missed.length > 0) {
        const dates: string[] = [];
        for (const raw of opts.missed) {
          const date = raw.trim();
          if (!isISODate(date)) {
            console.log(chalk.red(`  日期格式不对（要 YYYY-MM-DD）：${raw}`));
            process.exitCode = 1;
            return;
          }
          dates.push(date);
        }
        const added = registerMissed(med, dates);
        console.log(
          chalk.green(
            added.length
              ? `  ${med.name}：登记 ${added.length} 天漏服（${added.join('、')}）—— 这几天不扣库存`
              : `  ${med.name}：这些天已经登记过漏服了`,
          ),
        );
      }
      if (opts.missedDays !== undefined) {
        const n = Math.max(0, Math.floor(Number(opts.missedDays) || 0));
        const dates: string[] = [];
        for (let i = 1; i <= n; i += 1) dates.push(addDays(today, -i));
        const added = registerMissed(med, dates);
        console.log(
          chalk.green(
            added.length
              ? `  ${med.name}：登记最近 ${added.length} 天漏服（${added[0]} ~ ${added[added.length - 1]}）`
              : `  ${med.name}：这几天已经登记过漏服了`,
          ),
        );
      }
      if (opts.unMiss) {
        const date = opts.unMiss.trim();
        if (unregisterMissed(med, date)) {
          console.log(chalk.green(`  ${med.name}：撤销 ${date} 的漏服登记`));
        } else {
          console.log(chalk.yellow(`  ${med.name}：${date} 没有漏服登记`));
        }
      }
      if ((opts.missed && opts.missed.length > 0) || opts.missedDays !== undefined || opts.unMiss) {
        saveData(data);
        const s = breakdown(med, today);
        console.log(chalk.dim(`    ${supplyLine(s)}`));
        return;
      }

      // ── 库存变动 ──
      // --set-* 是「盘点」：把当前实际存量写进去，盘点日改为今天
      const isSet = opts.setBoxes !== undefined || opts.setPills !== undefined;
      if (opts.setBoxes !== undefined) med.boxes = Math.max(0, Number(opts.setBoxes) || 0);
      if (opts.setPills !== undefined) {
        med.loosePills = Math.max(0, Math.floor(Number(opts.setPills) || 0));
      }
      if (opts.addBoxes !== undefined) med.boxes += Math.max(0, Number(opts.addBoxes) || 0);
      if (opts.addPills !== undefined) {
        med.loosePills += Math.max(0, Math.floor(Number(opts.addPills) || 0));
      }
      if (opts.openBox && med.boxes > 0) {
        med.boxes -= 1;
        med.loosePills += med.pillsPerBox;
      }
      // 盘点后，库存就是今天的实际存量；之前记的漏服已反映在盘点值里
      if (isSet) {
        med.countedAt = today;
        med.missedDoses = [];
      }
      saveData(data);
      const s = breakdown(med, today);
      console.log(
        chalk.green(
          `  ${med.name}：${med.boxes} 盒 + ${med.loosePills} 片散 = ${s.totalPills} 片，还能吃 ${s.daysLeft} 天`,
        ),
      );
      if (isSet) console.log(chalk.dim(`    已按今天（${today}）重新盘点`));
    },
  );

meds
  .command('rm')
  .description('删除一个药品')
  .argument('<id>', '药品 id 或名称片段')
  .option('-y, --yes', '不再确认，直接删')
  .action(async (id: string, opts: { yes?: boolean }) => {
    const data = loadData();
    const med = medicationById(data, id);
    if (!med) {
      console.log(chalk.red(`  找不到药品：${id}`));
      process.exitCode = 1;
      return;
    }
    if (!opts.yes) {
      const ok = await confirm({ message: `删除「${med.name}」？` });
      if (isCancel(ok) || !ok) {
        cancel('已取消');
        return;
      }
    }
    data.medications = data.medications.filter((m) => m.id !== med.id);
    saveData(data);
    outro(chalk.green(`已删除：${med.name}`));
  });

const events = program.command('events').description('白名单 / 黑名单事件（规则表达式）');

events
  .command('list')
  .description('列出所有事件')
  .action(() => {
    const data = loadData();
    if (data.events.length === 0) {
      console.log(
        chalk.yellow(
          '\n  还没有事件，用 `byw events add "(weekday 6 0)" --whitelist --title "周末买药日"` 加一个。\n',
        ),
      );
      return;
    }
    console.log();
    for (const ev of data.events) {
      const tag = ev.kind === 'whitelist' ? chalk.cyan('白名单') : chalk.red('黑名单');
      console.log(`  ${tag}  ${chalk.bold(ev.title)}  ${chalk.dim(ev.expr)}  ${chalk.dim(ev.id)}`);
    }
    console.log();
  });

events
  .command('add')
  .description('添加事件。不带参数则进入交互问答')
  .argument('[expr]', '表达式：S-表达式、日期区间、相对日期或规则集名')
  .option('-w, --whitelist', '白名单（可以买）')
  .option('-b, --blacklist', '黑名单（不能买）')
  .option('-t, --title <title>', '事件标题（必填，除非走交互模式）')
  .action(
    async (
      expr: string | undefined,
      opts: { whitelist?: boolean; blacklist?: boolean; title?: string },
    ) => {
      const data = loadData();
      const today = todayISO();

      // 解析表达式；非法则返回错误信息
      const parse = (source: string): { expr: string } | { error: string } => {
        try {
          return parseEventExpr(source, today, Object.keys(data.ruleSets));
        } catch (err) {
          return { error: (err as Error).message };
        }
      };

      const save = (kind: 'whitelist' | 'blacklist', title: string, source: string): void => {
        const ev: CalendarEvent = { id: makeId('ev'), kind, title, expr: source };
        data.events.push(ev);
        saveData(data);
        const tag = kind === 'whitelist' ? chalk.cyan('白名单') : chalk.red('黑名单');
        console.log(`  ${tag}  ${chalk.bold(ev.title)}  ${chalk.dim(ev.expr)}`);
      };

      // ── 非交互：给了表达式就要求其余参数齐全 ──
      if (expr !== undefined) {
        if (!opts.title) {
          console.log(chalk.red('  缺少 --title（或不带表达式走交互模式）'));
          process.exitCode = 1;
          return;
        }
        const result = parse(expr);
        if ('error' in result) {
          console.log(chalk.red(`  ${result.error}`));
          process.exitCode = 1;
          return;
        }
        const kind = opts.whitelist ? 'whitelist' : opts.blacklist ? 'blacklist' : 'whitelist';
        save(kind, opts.title, result.expr);
        return;
      }

      // ── 交互模式 ──
      intro('添加事件');

      // 表达式：不合法就一直问，直到输入合法或取消
      let exprSource: string | undefined;
      while (exprSource === undefined) {
        const answer = await text({
          message: '规则表达式',
          placeholder: '例如：(weekday 6 0) 或 2027-01-31 ~ 2027-02-15 或 下周末',
          validate: (value) => {
            const raw = value ?? '';
            if (!raw.trim()) return '不能为空';
            const result = parse(raw);
            return 'error' in result ? result.error : undefined;
          },
        });
        if (isCancel(answer)) return cancel('已取消');
        const result = parse(String(answer));
        if ('error' in result) {
          // validate 已经拦住了；这里兜底
          console.log(chalk.red(result.error));
          continue;
        }
        exprSource = result.expr;
      }

      const kindAnswer = await select({
        message: '这条规则是',
        options: [
          { value: 'whitelist', label: '白名单（这些天可以买药）' },
          { value: 'blacklist', label: '黑名单（这些天不能买药）' },
        ],
        // 已经用 --blacklist 指定过就默认停在那儿，不让用户白输一遍
        initialValue: opts.blacklist ? 'blacklist' : 'whitelist',
      });
      if (isCancel(kindAnswer)) return cancel('已取消');
      const kind = kindAnswer as 'whitelist' | 'blacklist';
      const fallbackTitle = kind === 'whitelist' ? '可以买药' : '不能买药';

      const titleAnswer = await text({
        message: opts.title ? `事件标题（已给「${opts.title}」，回车确认）` : '事件标题',
        placeholder: opts.title ? '例如：周末买药日' : `留空则用「${fallbackTitle}」`,
        // 只在用户显式给了 --title 时预填：预填的光标在末尾，
        // 用户新输入会拼在后面。兜底默认值改为「留空即用」，不预填。
        initialValue: opts.title,
      });
      if (isCancel(titleAnswer)) return cancel('已取消');

      const title = String(titleAnswer).trim() || fallbackTitle;
      save(kind, title, exprSource);
      outro(chalk.green('已添加'));
    },
  );

events
  .command('rm')
  .description('删除事件')
  .argument('<id>', '事件 id 或标题（完整匹配）')
  .option('-y, --yes', '不再确认，直接删')
  .action(async (id: string, opts: { yes?: boolean }) => {
    const data = loadData();
    const ev = data.events.find((e) => e.id === id || e.title === id);
    if (!ev) {
      console.log(chalk.red(`  找不到事件：${id}`));
      if (data.events.length > 0) {
        console.log(chalk.dim('  现存事件（用标题或 id 精确匹配）：'));
        for (const e of data.events) {
          console.log(chalk.dim(`    ${e.title}  ${e.id}`));
        }
      }
      process.exitCode = 1;
      return;
    }
    if (!opts.yes) {
      const ok = await confirm({ message: `删除「${ev.title}」？` });
      if (isCancel(ok) || !ok) {
        cancel('已取消');
        return;
      }
    }
    data.events = data.events.filter((e) => e.id !== ev.id);
    saveData(data);
    outro(chalk.green('已删除'));
  });

const rules = program.command('rules').description('命名规则集（可互相引用，实现级联）');

rules
  .command('list')
  .description('列出所有规则集（按依赖关系拓扑排序，被依赖的在前）')
  .action(() => {
    const data = loadData();
    const names = Object.keys(data.ruleSets);
    if (names.length === 0) {
      console.log(chalk.yellow('\n  还没有规则集。用 `byw rules add 名称 "表达式"` 定义。\n'));
      return;
    }

    // 每个规则集依赖谁
    const deps = new Map<string, string[]>();
    for (const name of names) {
      let refs: string[] = [];
      try {
        refs = collectNameRefs(parseExpr(data.ruleSets[name], { knownNames: names }));
      } catch {
        refs = [];
      }
      deps.set(
        name,
        refs.filter((r) => r !== name),
      );
    }

    // 拓扑排序：没有未输出依赖的先出
    const order: string[] = [];
    const pending = new Set(names);
    let cyclic: string[] = [];
    while (pending.size > 0) {
      const ready = [...pending].filter((n) => (deps.get(n) ?? []).every((d) => !pending.has(d)));
      if (ready.length === 0) {
        cyclic = [...pending];
        break;
      }
      ready.sort((a, b) => names.indexOf(a) - names.indexOf(b));
      for (const name of ready) {
        order.push(name);
        pending.delete(name);
      }
    }

    const width = Math.max(...order.map((n) => displayWidth(n))) + 2;
    // 只按「有依赖的行」对齐，否则会被那条超长的法定假日撑开
    const refRows = order.filter((n) => (deps.get(n) ?? []).length > 0);
    const exprWidth =
      (refRows.length > 0
        ? Math.max(...refRows.map((n) => displayWidth(data.ruleSets[n])))
        : 0) + 2;
    console.log();
    for (const name of order) {
      const refs = deps.get(name) ?? [];
      const label = refs
        .map((r) => (names.includes(r) ? chalk.dim(r) : chalk.red(`${r}（缺失）`)))
        .join(chalk.dim('、'));
      console.log(
        `  ${chalk.bold(padDisplay(name, width))}` +
          chalk.dim(`${padDisplay(data.ruleSets[name], refs.length > 0 ? exprWidth : 0)}`) +
          (refs.length > 0 ? `${chalk.dim('← ')}${label}` : ''),
      );
    }
    if (cyclic.length > 0) {
      console.log(chalk.red(`\n  ⚠ 循环依赖：${cyclic.join(' → ')}`));
    }
    console.log();
  });

rules
  .command('add')
  .description('定义一个规则集，表达式里可以引用其它规则集')
  .argument('<name>', '规则集名称')
  .argument(
    '<expr>',
    '表达式：S-表达式、日期区间或规则集名，例如「(| 基础工作日 调休上班日)」',
  )
  .addHelpText(
    'after',
    [
      '',
      '可用原语（完整说明见 README）：',
      '  谓词  (weekday 6 0)  (day-of-month 5)  (month-of-year 2)  (year 2027)  (range d1 d2)',
      '  组合  (| …)  (& …)  (! …)  (diff …)  (shift p n)  (nth k unit p)',
      '  数值  (day-index d)  (mod a b)  (week-index d)  (week-of-year)  (day-of-year)',
      '  比较  (= a b)  (!= a b)  (< a b)  (<= a b)  (> a b)  (>= a b)',
      '  位置  (day-offset-in-month k n)  (last-day-of-month)  (in-cycle d k r …)',
      '        (first-after d p)  (last-before d p)',
      '',
      '例：',
      '  三班倒早/中班   (in-cycle 2027-01-03 8 0 1)',
      '  大周小周        (& (weekday 1 2 3 4 5 6) (| (= (mod (week-index 2027-01-04) 2) 1) (! (= (weekday) 6))))',
      '  每月连休 5 天   (day-offset-in-month 1 5)',
      '',
      '数值必须显式比较才算规则——(= (mod (week-index 2027-01-04) 2) 1) 这样写。',
      '',
      'nth 数的是「周期内的第几个」，不是「隔几个周期」：',
      '  (nth 2 week 工作日)   → 每周二 ✅',
      '  (nth 2 week 周六)     → 恒假（一周只有一个周六）',
      '  隔周的周六要写  (& (weekday 6) (= (mod (week-index 2027-01-04) 2) 1))',
      '  nth 的周期边界：week 从周一开始，month 从 1 号，quarter 从季初月 1 号',
      '',
      '日期字面值必须带横杠：2027-01-31。八位连写 20270131 是整数，不是日期。',
    ].join('\n'),
  )
  .action((name: string, expr: string) => {
    const data = loadData();
    const result = validateExpr(data, expr, [name]);
    if (!result.ok) {
      console.log(chalk.red(`  ${result.error}`));
      process.exitCode = 1;
      return;
    }
    const previous = data.ruleSets[name];
    data.ruleSets[name] = result.normalized;
    saveData(data);
    if (previous !== undefined && previous !== result.normalized) {
      console.log(chalk.dim(`  （原值：${previous}）`));
    }
    console.log(chalk.green(`  规则集「${name}」= ${result.normalized}`));
  });

rules
  .command('rm')
  .alias('del')
  .description('删除规则集（被引用时默认拒绝）')
  .argument('<name>', '规则集名称')
  .option('-y, --yes', '不再确认，直接删')
  .option('-f, --force', '即使被引用也删（引用处会变成空集）')
  .action(async (name: string, opts: { yes?: boolean; force?: boolean }) => {
    const data = loadData();
    if (!(name in data.ruleSets)) {
      console.log(chalk.red(`  没有叫「${name}」的规则集`));
      const names = Object.keys(data.ruleSets);
      if (names.length > 0) {
        console.log(chalk.dim(`  现存规则集：${names.join('、')}`));
      }
      process.exitCode = 1;
      return;
    }

    const refs = findReferences(data, name);
    if (refs.length > 0) {
      console.log(chalk.red(`\n  不能删除「${name}」—— 还有 ${refs.length} 处引用：`));
      for (const ref of refs) console.log(chalk.dim(`    ← ${ref}`));
      if (!opts.force) {
        console.log(
          chalk.yellow('\n  删了它们会取不到值、整条规则报错。确认要删就加 --force。\n'),
        );
        process.exitCode = 1;
        return;
      }
      console.log(chalk.yellow('\n  --force 已指定：引用处会报「没有叫…的规则集」。\n'));
    }

    if (!opts.yes) {
      const ok = await confirm({ message: `删除规则集「${name}」？` });
      if (isCancel(ok) || !ok) {
        cancel('已取消');
        return;
      }
    }
    delete data.ruleSets[name];
    saveData(data);
    outro(chalk.green(`已删除「${name}」`));
  });

rules
  .command('test')
  .description('看看一条表达式在接下来哪些天命中（会用人话说明这条规则）')
  .argument('<expr>', '表达式：S-表达式、日期区间或规则集名')
  .option('-d, --days <n>', '看未来多少天', '60')
  .option('-t, --today <date>', '基准日期')
  .action((expr: string, opts: { days: string; today?: string }) => {
    const data = loadData();
    const today = opts.today ?? todayISO();
    const ctx = toContext(data, today);
    let parsed;
    try {
      parsed = parseExpr(expr, { knownNames: Object.keys(data.ruleSets) });
    } catch (err) {
      console.log(chalk.red(`  ${(err as Error).message}`));
      process.exitCode = 1;
      return;
    }
    const days = Math.max(1, Number(opts.days) || 60);
    const end = new Date(`${today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + days);
    const hits: string[] = [];
    for (let i = 0; i < days; i += 1) {
      const date = new Date(`${today}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + i);
      const iso = date.toISOString().slice(0, 10);
      try {
        if (matches(parsed, iso, ctx)) hits.push(iso);
      } catch (err) {
        console.log(chalk.red(`  求值失败：${(err as Error).message}`));
        process.exitCode = 1;
        return;
      }
    }
    console.log(`\n  ${chalk.bold(describeHuman(parsed))} → 未来 ${days} 天命中 ${hits.length} 天`);
    if (hits.length === 0) {
      console.log(chalk.dim('  （没有命中）'));
    } else {
      console.log(`  ${hits.join('  ')}\n`);
    }
  });

program
  .command('demo')
  .description('写入示例数据（周末买药 / 下周末出门 / 春节禁买 / 规则集级联）')
  .option('-y, --yes', '不再确认，直接写')
  .action(async (opts: { yes?: boolean }) => {
    if (!opts.yes) {
      const ok = await confirm({ message: '写入示例数据（会覆盖现有数据）？' });
      if (isCancel(ok) || !ok) {
        cancel('已取消');
        return;
      }
    }
    const data = loadData();
    data.medications = [
      {
        id: 'med_demo1',
        name: '二甲双胍缓释片',
        spec: '0.5g',
        pillsPerBox: 30,
        dosePerDay: 2,
        boxes: 1,
        loosePills: 17,
      },
    ];
    data.ruleSets = {
      法定假日: '2027-01-31 ~ 2027-02-15',
      调休上班日: '(nth 1 month 周六)',
      基础工作日: '(diff (weekday 1 2 3 4 5) 法定假日)',
      工作日: '(| 基础工作日 调休上班日)',
      公司工作日: '(| 基础工作日 调休上班日)',
    };
    data.events = [
      { id: 'ev_demo1', kind: 'whitelist', title: '周末买药日', expr: '(weekday 6 0)' },
      { id: 'ev_demo2', kind: 'blacklist', title: '下周末出门', expr: '2026-12-12 ~ 2026-12-13' },
      { id: 'ev_demo3', kind: 'blacklist', title: '过年不能买药', expr: '法定假日' },
    ];
    saveData(data);
    outro(chalk.green('示例数据已写入'));
    note(
      `用 ${chalk.cyan('byw plan')} 看结果，${chalk.cyan('byw rules list')} 看规则集，${chalk.cyan('byw tui')} 进界面`,
    );
  });

program
  .command('tui')
  .description('打开终端界面')
  .action(async () => {
    const { runTui } = await import('./tui/app.tsx');
    await runTui();
  });

// 未知命令给个明确提示（否则会被默认命令 plan 吃掉，报"参数太多"）
const KNOWN_COMMANDS = new Set(['plan', 'meds', 'events', 'rules', 'demo', 'tui', 'help']);
const firstArg = process.argv[2];
if (firstArg && !firstArg.startsWith('-') && !KNOWN_COMMANDS.has(firstArg)) {
  if (firstArg === 'holidays') {
    console.log(
      chalk.yellow('\n  没有 holidays 了，节假日也是规则集。这样录：') +
        '\n' +
        chalk.cyan('    byw rules add 法定假日 "(| 2027-01-01 ~ 2027-01-03  2027-02-05 ~ 2027-02-13)"') +
        '\n' +
        chalk.cyan('    byw rules add 调休上班日 "(| 2027-01-31  2027-02-14)"') +
        '\n',
    );
  } else if (firstArg === 'calendar') {
    console.log(
      chalk.yellow('\n  日历已经并进 TUI 了：') +
        chalk.cyan('byw tui') +
        chalk.yellow('  → 计划页里按 ← → 切月份，t 回本月\n'),
    );
  } else {
    console.log(
      chalk.yellow(`\n  没有「${firstArg}」这个命令。可用：`) +
        chalk.cyan([...KNOWN_COMMANDS].join(' / ')) +
        '\n',
    );
  }
  process.exit(1);
}

try {
  await program.parseAsync(process.argv);
} catch (err) {
  // 未预期的错误（比如数据文件版本不对）——给友好提示，别甩堆栈
  const message = (err as Error).message ?? String(err);
  console.log(chalk.red(`\n  ${message}\n`));
  process.exitCode = 1;
}
