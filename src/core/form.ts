/**
 * 表单控件树：把 AST 变成 UI 能画的东西。
 *
 * 分工：
 *   describe.ts  管「说什么」（人话描述）
 *   form.ts      管「长什么样」（控件树）
 *
 * 核心设计——**每个意图自带控件**，控件是 AST 的镜像：
 *   意图「每周几」  → 复选组（星期）
 *   意图「一段区间」→ 两个日期选择器
 *   意图「同时满足」→ 分组容器
 *
 * 降级路径（必须一直可达）：
 *   识别不了意图、或意图没有控件的子树 → `{ kind: 'raw', source }`
 *   UI 对它渲染一个源码编辑框，用户改完再解析回去。
 *   **不能报错**——「看不懂」比「手写」更糟。
 *
 * 往返保真：fromForm(toForm(ast)) 要和 ast **语义一致**
 * （不一定字符串一致——`周六` 规范化成 `(weekday 6)` 是允许的）。
 * 测试用逐日比对来验证，不是比字符串。
 *
 * 设计依据：`docs/文法可视化分析.md`
 */

import { read, print, type Ast } from './expr.ts';
import { recognize } from './describe.ts';

// ── 控件树 ────────────────────────────────────────────────────

/** 表单上下文——控件渲染需要知道的东西 */
export interface FormContext {
  /** 可选的规则集名（下拉用） */
  ruleSets: string[];
}

export type FormNode =
  /** 星期复选组 */
  | { kind: 'weekdays'; days: number[] }
  /** 几号复选组 */
  | { kind: 'daysOfMonth'; days: number[] }
  /** 月份复选组 */
  | { kind: 'months'; months: number[] }
  /** 年份复选组 */
  | { kind: 'years'; years: number[] }
  /** 每天 */
  | { kind: 'everyDay' }
  /** 单个日期 */
  | { kind: 'date'; date: string }
  /** 日期区间 */
  | { kind: 'dateRange'; from: string; to: string }
  /** 规则集下拉 */
  | { kind: 'ref'; name: string; options: string[] }
  /** 同时满足 / 任一满足 */
  | { kind: 'group'; op: 'and' | 'or'; children: FormNode[] }
  /** 排除 */
  | { kind: 'exclude'; first: FormNode; rest: FormNode[] }
  /** 取反 */
  | { kind: 'negated'; child: FormNode }
  /** 平移天数 */
  | { kind: 'offset'; child: FormNode; days: number }
  /** 每 N 个里的第 k 个 */
  | { kind: 'nth'; unit: 'week' | 'month'; index: number; child: FormNode }
  /** 某天之后第一个 */
  | { kind: 'firstAfter'; date: string; child: FormNode }
  /** 某天之前最后一个 */
  | { kind: 'lastBefore'; date: string; child: FormNode }
  /** 每月 k 号起 n 天 */
  | { kind: 'daySpan'; start: number; span: number }
  /** 每月最后一天 */
  | { kind: 'lastDayOfMonth' }
  /** 轮转排班 */
  | { kind: 'roster'; base: string; period: number; days: number[] }
  /** 隔周 / 隔月 / 奇数周 */
  | {
      kind: 'parity';
      source: 'week-index' | 'month-of-year' | 'week-of-year';
      base: string | null;
      odd: boolean;
    }
  /** 降级：源码编辑 */
  | { kind: 'raw'; source: string };

// ── 小工具 ────────────────────────────────────────────────────

const WEEKDAY_CN = ['日', '一', '二', '三', '四', '五', '六'];

function isHead(node: Ast, head: string): boolean {
  return Array.isArray(node) && node[0] === head;
}

function args(node: Ast): Ast[] {
  return Array.isArray(node) ? node.slice(1) : [];
}

function isDate(node: Ast): node is string {
  return typeof node === 'string' && /^\d{4}-\d{1,2}-\d{1,2}$/.test(node);
}

function num(node: Ast): number {
  return typeof node === 'number' ? node : 0;
}

/** 取星期集合里的编号们（支持裸符号和 (weekday …) 两种形态） */
function weekdayNumbers(node: Ast): number[] | null {
  if (isHead(node, 'weekday')) {
    const a = args(node);
    const nums = a.filter((x): x is number => typeof x === 'number');
    return nums.length === a.length && nums.length > 0 ? nums : null;
  }
  if (typeof node === 'string') {
    const n = CN_WEEKDAY[node];
    return n === undefined ? null : [n];
  }
  return null;
}

const CN_WEEKDAY: Record<string, number> = {
  周日: 0, 周天: 0, 周一: 1, 周二: 2, 周三: 3, 周四: 4, 周五: 5, 周六: 6,
  星期日: 0, 星期天: 0, 星期一: 1, 星期二: 2, 星期三: 3, 星期四: 4, 星期五: 5, 星期六: 6,
};

/** 星期编号排序（0=日 … 6=六） */
function sortWeekdays(days: number[]): number[] {
  return [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
}

// ── AST → 表单 ───────────────────────────────────────────────

/**
 * 把 AST 变成控件树。
 *
 * 识别不了意图、或意图没有对应控件 → `raw`（源码编辑）。
 */
export function toForm(node: Ast, ctx: FormContext): FormNode {
  const intent = recognize(node);
  if (!intent) return { kind: 'raw', source: print(node) };
  const spec = FORM_SPECS[intent.name];
  if (!spec) return { kind: 'raw', source: print(node) };
  try {
    return spec.toForm(node, ctx);
  } catch {
    // 控件构造失败也别炸——退回源码
    return { kind: 'raw', source: print(node) };
  }
}

// ── 表单 → AST ───────────────────────────────────────────────

/**
 * 把控件树变回 AST。
 *
 * `raw` 走解析——解析不了就抛错（这时是用户改坏了源码，
 * 应该报错让 UI 提示，而不是静默吞掉）。
 */
export function fromForm(form: FormNode, ctx: FormContext): Ast {
  switch (form.kind) {
    case 'raw':
      return read(form.source);
    case 'weekdays':
      return ['weekday', ...sortWeekdays(form.days)];
    case 'daysOfMonth':
      return ['day-of-month', ...[...new Set(form.days)].sort((a, b) => a - b)];
    case 'months':
      return ['month-of-year', ...[...new Set(form.months)].sort((a, b) => a - b)];
    case 'years':
      return ['year', ...[...new Set(form.years)].sort((a, b) => a - b)];
    case 'everyDay':
      return '每天';
    case 'date':
      return form.date;
    case 'dateRange':
      return form.from === form.to ? form.from : ['range', form.from, form.to];
    case 'ref':
      return form.name;
    case 'group': {
      const kids = form.children.map((c) => fromForm(c, ctx));
      return form.op === 'and' ? ['&', ...kids] : ['|', ...kids];
    }
    case 'exclude':
      return ['diff', fromForm(form.first, ctx), ...form.rest.map((r) => fromForm(r, ctx))];
    case 'negated':
      return ['!', fromForm(form.child, ctx)];
    case 'offset':
      return ['shift', fromForm(form.child, ctx), form.days];
    case 'nth':
      return ['nth', form.index, form.unit, fromForm(form.child, ctx)];
    case 'firstAfter':
      return ['first-after', form.date, fromForm(form.child, ctx)];
    case 'lastBefore':
      return ['last-before', form.date, fromForm(form.child, ctx)];
    case 'daySpan':
      return ['day-offset-in-month', form.start, form.span];
    case 'lastDayOfMonth':
      return ['last-day-of-month'];
    case 'roster':
      return ['in-cycle', form.base, form.period, ...form.days];
    case 'parity': {
      const inner: Ast = form.base
        ? ['mod', [form.source, form.base], 2]
        : ['mod', [form.source], 2];
      return ['=', inner, form.odd ? 1 : 0];
    }
  }
}

// ── 意图 → 控件的规格表 ──────────────────────────────────────

interface FormSpec {
  toForm: (node: Ast, ctx: FormContext) => FormNode;
}

/**
 * 每个意图的控件规格。
 *
 * 键是 describe.ts 里的意图名——**加一个意图就在这里加一条**。
 */
const FORM_SPECS: Record<string, FormSpec> = {
  and: {
    toForm: (n, ctx) => ({
      kind: 'group',
      op: 'and',
      children: args(n).map((c) => toForm(c, ctx)),
    }),
  },
  or: {
    toForm: (n, ctx) => ({
      kind: 'group',
      op: 'or',
      children: args(n).map((c) => toForm(c, ctx)),
    }),
  },
  not: {
    toForm: (n, ctx) => ({ kind: 'negated', child: toForm(args(n)[0]!, ctx) }),
  },
  diff: {
    toForm: (n, ctx) => {
      const cs = args(n);
      return {
        kind: 'exclude',
        first: toForm(cs[0]!, ctx),
        rest: cs.slice(1).map((c) => toForm(c, ctx)),
      };
    },
  },
  shift: {
    toForm: (n, ctx) => ({
      kind: 'offset',
      child: toForm(args(n)[0]!, ctx),
      days: num(args(n)[1]),
    }),
  },
  'nth-month-weekday': {
    toForm: (n, ctx) => ({
      kind: 'nth',
      unit: 'month',
      index: num(args(n)[0]),
      child: toForm(args(n)[2]!, ctx),
    }),
  },
  'nth-week-weekday': {
    toForm: (n, ctx) => ({
      kind: 'nth',
      unit: 'week',
      index: num(args(n)[0]),
      child: toForm(args(n)[2]!, ctx),
    }),
  },
  'nth-month-predicate': {
    toForm: (n, ctx) => ({
      kind: 'nth',
      unit: 'month',
      index: num(args(n)[0]),
      child: toForm(args(n)[2]!, ctx),
    }),
  },
  'first-after': {
    toForm: (n, ctx) => ({
      kind: 'firstAfter',
      date: String(args(n)[0]),
      child: toForm(args(n)[1]!, ctx),
    }),
  },
  'last-before': {
    toForm: (n, ctx) => ({
      kind: 'lastBefore',
      date: String(args(n)[0]),
      child: toForm(args(n)[1]!, ctx),
    }),
  },
  'day-offset-in-month': {
    toForm: (n) => ({
      kind: 'daySpan',
      start: num(args(n)[0]),
      span: num(args(n)[1]),
    }),
  },
  'last-day-of-month': {
    toForm: () => ({ kind: 'lastDayOfMonth' }),
  },
  'in-cycle': {
    toForm: (n) => {
      const cs = args(n);
      return {
        kind: 'roster',
        base: String(cs[0]),
        period: num(cs[1]),
        days: cs.slice(2).filter((x): x is number => typeof x === 'number'),
      };
    },
  },
  weekday: {
    toForm: (n) => ({ kind: 'weekdays', days: sortWeekdays(weekdayNumbers(n) ?? []) }),
  },
  'day-of-month': {
    toForm: (n) => ({
      kind: 'daysOfMonth',
      days: args(n).filter((x): x is number => typeof x === 'number'),
    }),
  },
  'month-of-year': {
    toForm: (n) => ({
      kind: 'months',
      months: args(n).filter((x): x is number => typeof x === 'number'),
    }),
  },
  year: {
    toForm: (n) => ({
      kind: 'years',
      years: args(n).filter((x): x is number => typeof x === 'number'),
    }),
  },
  range: {
    toForm: (n) => ({ kind: 'dateRange', from: String(args(n)[0]), to: String(args(n)[1]) }),
  },
  'every-other-week': {
    toForm: (n) => parityForm(n, 'week-index'),
  },
  'every-other-month': {
    toForm: (n) => parityForm(n, 'month-of-year'),
  },
  'odd-week-of-year': {
    toForm: (n) => parityForm(n, 'week-of-year'),
  },
  'every-day': {
    toForm: () => ({ kind: 'everyDay' }),
  },
  weekend: {
    toForm: () => ({ kind: 'weekdays', days: [6, 0] }),
  },
  date: {
    toForm: (n) => ({ kind: 'date', date: String(n) }),
  },
  ref: {
    toForm: (n, ctx) => ({ kind: 'ref', name: String(n), options: ctx.ruleSets }),
  },
};

/**
 * 「隔周 / 隔月 / 奇数周」的控件。
 *
 * 注意 `week-index` 带基准日，`month-of-year` / `week-of-year` 不带——
 * 基准日是**隐藏参数**，控件必须保留它，否则往返会丢信息。
 */
function parityForm(
  node: Ast,
  source: 'week-index' | 'month-of-year' | 'week-of-year',
): FormNode {
  const eq = args(node);
  const modNode = eq[0]!;
  const ms = args(modNode);
  const src = ms[0]!;
  let base: string | null = null;
  if (isHead(src, 'week-index')) {
    base = String(args(src)[0] ?? '');
  }
  return { kind: 'parity', source, base, odd: eq[1] === 1 };
}

// ── 给 UI 用的辅助 ────────────────────────────────────────────

/** 表单里有多少个控件——用来估「这屏放得下吗」 */
export function countControls(form: FormNode): number {
  switch (form.kind) {
    case 'group':
      return 1 + form.children.reduce((s, c) => s + countControls(c), 0);
    case 'exclude':
      return 1 + countControls(form.first) + form.rest.reduce((s, c) => s + countControls(c), 0);
    case 'negated':
    case 'offset':
      return 1 + countControls(form.child);
    case 'nth':
    case 'firstAfter':
    case 'lastBefore':
      return 1 + countControls(form.child);
    case 'weekdays':
    case 'daysOfMonth':
    case 'months':
    case 'years':
      return 1;
    default:
      return 1;
  }
}

/** 表单里有没有降级节点（raw）——UI 据此提示「这条得用源码编辑」 */
export function hasRaw(form: FormNode): boolean {
  if (form.kind === 'raw') return true;
  switch (form.kind) {
    case 'group':
      return form.children.some(hasRaw);
    case 'exclude':
      return hasRaw(form.first) || form.rest.some(hasRaw);
    case 'negated':
    case 'offset':
    case 'nth':
    case 'firstAfter':
    case 'lastBefore':
      return hasRaw(form.child);
    default:
      return false;
  }
}

/** 表单里所有 raw 节点的源码——UI 可以列出来告诉用户哪部分要手改 */
export function rawSources(form: FormNode): string[] {
  if (form.kind === 'raw') return [form.source];
  switch (form.kind) {
    case 'group':
      return form.children.flatMap(rawSources);
    case 'exclude':
      return [form.first, ...form.rest].flatMap(rawSources);
    case 'negated':
    case 'offset':
    case 'nth':
    case 'firstAfter':
    case 'lastBefore':
      return rawSources(form.child);
    default:
      return [];
  }
}

export { WEEKDAY_CN };
