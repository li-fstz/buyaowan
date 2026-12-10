/**
 * 规则引擎：S-表达式。
 *
 * 一条规则 = 一个函数 Date → Bool。文法只有 `(` `)` 和记号，能力全在函数里。
 *
 * ── 原语（返回谓词）──────────────────────────────────────────
 *   2027-01-01                 单日
 *   2027-01-01 ~ 2027-02-15    区间（语法糖 → (range d1 d2)）
 *   周六 / 星期日 / 周末 …      星期几
 *   每天                       恒真
 *   (weekday 6 0 …)            指定若干星期几
 *   (day-of-month 5 …)         每月第几天
 *   (month-of-year 2 …)        几月
 *   (year 2027)                哪年
 *   (range d1 d2)              闭区间
 *   名字                        查规则集（法定假日 / 工作日 / …）
 *
 * ── 组合子（吃谓词，吐谓词）──────────────────────────────────
 *   (| p q …)                  并集
 *   (& p q …)                  交集
 *   (! p)                      取反
 *   (diff p q …)               差集 = p & !q & !…（糖，等价于 (& p (! q))）
 *   (shift p n)                整体平移 n 天
 *   (nth k unit p)             x 是 x 所在 unit 里第 k 个满足 p 的日期
 *                              k<0 从后往前数；unit ∈ week / month / year
 *
 * ── 文法 ────────────────────────────────────────────────────
 *   expr := '(' expr* ')' | atom
 *   atom := 记号 | 整数
 *   没有中缀运算符、没有优先级、没有关键字。
 */

import type { ISODate } from './types.ts';
import { addDays, diffDays, weekday as weekdayOf } from './date.ts';

// ── 词法 / 语法 ──────────────────────────────────────────────
export type Ast = string | number | Ast[];

const DATE_RE = /^\d{4}-\d{1,2}-\d{1,2}$/;

/** 括号读入（含区间语法糖） */
export function read(source: string): Ast {
  const DATE_TOKEN = '(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{8})';
  const iso = (v: string): string =>
    v.length === 8 ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : v;

  const sugar = source
    // 起始日 + N 天：含当天，一共 N 天（+3 = 放三天）
    .replace(new RegExp(`${DATE_TOKEN}\\s*\\+\\s*(\\d+)`, 'g'), (_m, day: string, n: string) => {
      const days = Number(n);
      if (days < 1) throw new Error('起始日+N 的 N 至少是 1（N 表示一共几天）');
      const start = iso(day);
      return `(range ${start} ${addDays(start, days - 1)})`;
    })
    .replace(
      /(\d{4}-\d{1,2}-\d{1,2})\s*[~～至到]\s*(\d{4}-\d{1,2}-\d{1,2})/g,
      '(range $1 $2)',
    )
    .replace(/(\d{8})\s*[~～至到-]\s*(\d{8})/g, (_m, a: string, b: string) => {
      const iso = (v: string) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
      return `(range ${iso(a)} ${iso(b)})`;
    });

  const tokens = sugar
    .replace(/\(/g, ' ( ')
    .replace(/\)/g, ' ) ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let pos = 0;
  const parse = (): Ast => {
    const token = tokens[pos];
    if (token === undefined) throw new Error('括号不匹配：缺少 )');
    pos += 1;
    if (token === '(') {
      const list: Ast[] = [];
      while (tokens[pos] !== ')') {
        if (tokens[pos] === undefined) throw new Error('括号不匹配：缺少 )');
        list.push(parse());
      }
      pos += 1;
      return list;
    }
    if (token === ')') throw new Error('括号不匹配：多余的 )');
    // 8 位纯数字是紧凑日期（20270101），不是普通数字
    if (/^\d{8}$/.test(token)) return token;
    if (/^-?\d+$/.test(token)) return Number(token);
    return token;
  };

  const first = parse();
  if (pos < tokens.length) throw new Error(`多余的记号「${tokens[pos]}」`);
  return first;
}

// ── 环境 ────────────────────────────────────────────────────
export type Predicate = (date: ISODate) => boolean;

export interface RuleContext {
  /** 命名规则集：名字 → 源码 */
  ruleSets: Record<string, string>;
  /** 基准日期 */
  today: ISODate;
  /** 编译缓存：源码/名字 → 谓词 */
  cache: Map<string, Predicate>;
  /** 求值栈，用于循环检测 */
  stack: string[];
}

/** 编译好的规则 */
export interface Expr {
  /** 规范化源码 */
  source: string;
  /** 语法树 */
  node: Ast;
}

const WEEKDAY_NAMES: Record<string, number> = {
  周日: 0, 周天: 0, 周一: 1, 周二: 2, 周三: 3, 周四: 4, 周五: 5, 周六: 6,
  星期日: 0, 星期天: 0, 星期一: 1, 星期二: 2, 星期三: 3, 星期四: 4, 星期五: 5, 星期六: 6,
};

const FUNCTIONS = new Set([
  '|', 'or', '&', 'and', '!', 'not', 'diff', 'shift', 'nth', 'range',
  'weekday', 'day-of-month', 'month-of-year', 'year',
]);

const UNITS = new Set(['week', 'month', 'year']);

/** 别名叫法 → 正式规则集名 */
const NAME_ALIASES: Record<string, string> = {
  国家法定假日: '法定假日',
  节假日: '法定假日',
  上班日: '工作日',
  调休上班: '调休上班日',
};

/** 数据类集合也必须有定义——缺了就报错，不静默当空集 */
export const EMPTY_OK_NAMES = new Set<string>();

/** 缺失时给出推荐定义 */
export const WELL_KNOWN_DEFS: Record<string, string> = {
  法定假日: '| 2027-01-01 ~ 2027-01-03  2027-02-05 ~ 2027-02-13',
  调休上班日: '| 2027-01-31 2027-02-14',
  基础工作日: 'diff (weekday 1 2 3 4 5) 法定假日',
  工作日: '| 基础工作日 调休上班日',
};

export const WELL_KNOWN_NAMES = Object.keys(WELL_KNOWN_DEFS);

/** 是否是内置记号（不算规则集引用） */
function isBuiltinSymbol(text: string): boolean {
  if (WEEKDAY_NAMES[text] !== undefined) return true;
  if (text === '周末' || text === '每天' || text === '每日') return true;
  if (UNITS.has(text)) return true;
  if (FUNCTIONS.has(text)) return true;
  return false;
}

// ── 解析（带校验）────────────────────────────────────────────
export interface ParseOptions {
  /** 已知规则集名；给出时校验引用 */
  knownNames?: string[];
}

export function parseExpr(source: string, options: ParseOptions = {}): Expr {
  if (!source.trim()) throw new Error('规则为空');
  const node = read(source);

  const knownSet = options.knownNames
    ? new Set([...options.knownNames, ...WELL_KNOWN_NAMES])
    : null;

  const check = (n: Ast): void => {
    if (Array.isArray(n)) {
      const head = n[0];
      if (typeof head !== 'string') throw new Error('括号里第一个必须是函数名');
      if (!FUNCTIONS.has(head)) throw new Error(`没有叫「${head}」的函数`);
      for (const arg of n.slice(1)) check(arg);
      return;
    }
    if (typeof n !== 'string') return;
    if (DATE_RE.test(n) || /^\d{8}$/.test(n)) return;
    if (isBuiltinSymbol(n)) return;
    const resolved = NAME_ALIASES[n] ?? n;
    if (!knownSet) return;
    if (knownSet.has(resolved) || EMPTY_OK_NAMES.has(resolved)) return;
    const looksNatural = /[每且第周月日号]/.test(resolved);
    const hint = looksNatural
      ? '——口语写法已移除，请写 S-表达式，例如 (weekday 6 0) 或 (nth 1 month 周六)'
      : WELL_KNOWN_DEFS[resolved]
        ? `（可以这样定义：byw rules add ${resolved} "${WELL_KNOWN_DEFS[resolved]}"）`
        : '（先用 byw rules add 定义）';
    throw new Error(`没有叫「${resolved}」的规则集${hint}`);
  };

  check(node);
  return { source: print(node), node };
}

// ── 打印 ────────────────────────────────────────────────────
export function print(node: Ast): string {
  if (typeof node === 'number') return String(node);
  if (typeof node === 'string') {
    // 紧凑日期归一成 ISO，存进去更可读
    return /^\d{8}$/.test(node) ? compactDate(node) : node;
  }
  if (node.length === 0) return '()';
  // 区间印回 d1 ~ d2，别展开成 (range d1 d2)
  if (
    node.length === 3 &&
    node[0] === 'range' &&
    typeof node[1] === 'string' &&
    typeof node[2] === 'string' &&
    DATE_RE.test(node[1]) &&
    DATE_RE.test(node[2])
  ) {
    return `${node[1]} ~ ${node[2]}`;
  }
  return `(${node.map(print).join(' ')})`;
}

export function describe(expr: Expr | string): string {
  if (typeof expr === 'string') {
    try {
      return print(read(expr));
    } catch {
      return expr;
    }
  }
  return expr.source;
}

// ── 求值 ────────────────────────────────────────────────────
const TRUE: Predicate = () => true;
const FALSE: Predicate = () => false;

/** 编译成谓词（按源码缓存） */
export function compile(expr: Expr, ctx: RuleContext): Predicate {
  const hit = ctx.cache.get(expr.source);
  if (hit) return hit;
  const predicate = evaluateNode(expr.node, ctx);
  ctx.cache.set(expr.source, predicate);
  return predicate;
}

export function matches(expr: Expr, date: ISODate, ctx: RuleContext): boolean {
  return compile(expr, ctx)(date);
}

function evaluateNode(node: Ast, ctx: RuleContext): Predicate {
  if (typeof node === 'string') {
    if (DATE_RE.test(node)) {
      const day = normalizeDate(node);
      return (date) => date === day;
    }
    if (/^\d{8}$/.test(node)) {
      const day = compactDate(node);
      return (date) => date === day;
    }
    const wd = WEEKDAY_NAMES[node];
    if (wd !== undefined) return (date) => weekdayOf(date) === wd;
    if (node === '周末') {
      return (date) => {
        const w = weekdayOf(date);
        return w === 0 || w === 6;
      };
    }
    if (node === '每天' || node === '每日') return TRUE;
    return lookup(node, ctx);
  }

  if (typeof node === 'number') {
    throw new Error(`孤立的数字 ${node} 不是规则`);
  }

  if (node.length === 0) throw new Error('空括号不是规则');

  const [head, ...args] = node;
  if (typeof head !== 'string') throw new Error('括号里第一个必须是函数名');

  switch (head) {
    case '|':
    case 'or': {
      const preds = args.map((a) => evaluateNode(a, ctx));
      return (date) => preds.some((p) => p(date));
    }
    case '&':
    case 'and': {
      const preds = args.map((a) => evaluateNode(a, ctx));
      return (date) => preds.every((p) => p(date));
    }
    case '!':
    case 'not': {
      verifyArity(head, args, 1);
      const p = evaluateNode(args[0], ctx);
      return (date) => !p(date);
    }
    case 'diff': {
      if (args.length < 2) throw new Error('diff 至少需要两个参数');
      const [first, ...rest] = args.map((a) => evaluateNode(a, ctx));
      return (date) => first(date) && !rest.some((p) => p(date));
    }
    case 'shift': {
      verifyArity(head, args, 2);
      const p = evaluateNode(args[0], ctx);
      const days = requireNumber(args[1], 'shift 的第二个参数是天数');
      return (date) => p(addDays(date, -days));
    }
    case 'range': {
      verifyArity(head, args, 2);
      const start = requireDate(args[0]);
      const end = requireDate(args[1]);
      return (date) => diffDays(start, date) >= 0 && diffDays(date, end) >= 0;
    }
    case 'weekday': {
      const days = args.map((a) => requireNumber(a, 'weekday 的参数必须是 0-6'));
      return (date) => days.includes(weekdayOf(date));
    }
    case 'day-of-month': {
      const days = args.map((a) => requireNumber(a, 'day-of-month 的参数是几号'));
      return (date) => days.includes(Number(date.slice(8, 10)));
    }
    case 'month-of-year': {
      const months = args.map((a) => requireNumber(a, 'month-of-year 的参数是月份'));
      return (date) => months.includes(Number(date.slice(5, 7)));
    }
    case 'year': {
      const years = args.map((a) => requireNumber(a, 'year 的参数是年份'));
      return (date) => years.includes(Number(date.slice(0, 4)));
    }
    case 'nth': {
      verifyArity(head, args, 3);
      const k = requireNumber(args[0], 'nth 的第一个参数是序号');
      if (k === 0) throw new Error('nth 的序号不能是 0（正数从头数，负数从尾数）');
      const unit = args[1];
      if (typeof unit !== 'string' || !UNITS.has(unit)) {
        throw new Error('nth 的第二个参数必须是 week / month / year');
      }
      const p = evaluateNode(args[2], ctx);
      return nthInUnit(k, unit as 'week' | 'month' | 'year', p);
    }
    default:
      throw new Error(`没有叫「${head}」的函数`);
  }
}

function verifyArity(head: string, args: Ast[], expected: number): void {
  if (args.length !== expected) {
    throw new Error(`${head} 需要 ${expected} 个参数，实际给了 ${args.length} 个`);
  }
}

function requireNumber(node: Ast | undefined, message: string): number {
  if (typeof node !== 'number') throw new Error(message);
  return node;
}

function requireDate(node: Ast | undefined): ISODate {
  if (typeof node !== 'string') throw new Error('这里需要日期字面量');
  if (DATE_RE.test(node)) return normalizeDate(node);
  if (/^\d{8}$/.test(node)) return compactDate(node);
  throw new Error(`「${node}」不是日期字面量（要 2027-01-01 或 20270101 这种）`);
}

function compactDate(value: string): ISODate {
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

function normalizeDate(date: string): ISODate {
  const [y, m, d] = date.split('-').map(Number);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function lookup(name: string, ctx: RuleContext): Predicate {
  const resolved = NAME_ALIASES[name] ?? name;
  const cached = ctx.cache.get(`name:${resolved}`);
  if (cached) return cached;

  const source = ctx.ruleSets[resolved];
  if (source === undefined || source.trim() === '') {
    if (EMPTY_OK_NAMES.has(resolved)) {
      ctx.cache.set(`name:${resolved}`, FALSE);
      return FALSE;
    }
    const hint = WELL_KNOWN_DEFS[resolved]
      ? `——这样定义：byw rules add ${resolved} "${WELL_KNOWN_DEFS[resolved]}"`
      : '';
    throw new Error(`没有叫「${resolved}」的规则集${hint}`);
  }

  if (ctx.stack.includes(resolved)) {
    throw new Error(`规则集循环依赖：${[...ctx.stack, resolved].join(' → ')}`);
  }

  ctx.stack.push(resolved);
  try {
    const predicate = evaluateNode(read(source), ctx);
    ctx.cache.set(`name:${resolved}`, predicate);
    return predicate;
  } finally {
    ctx.stack.pop();
  }
}

/** (nth k unit p)：x 是所在 unit 里第 k 个满足 p 的日期 */
function nthInUnit(k: number, unit: 'week' | 'month' | 'year', p: Predicate): Predicate {
  return (date) => {
    if (!p(date)) return false;
    const [start, end] = unitWindow(date, unit);
    const hits: ISODate[] = [];
    const total = diffDays(start, end);
    for (let i = 0; i <= total; i += 1) {
      const day = addDays(start, i);
      if (p(day)) hits.push(day);
    }
    const index = k > 0 ? k - 1 : hits.length + k;
    return hits[index] === date;
  };
}

function unitWindow(date: ISODate, unit: 'week' | 'month' | 'year'): [ISODate, ISODate] {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (unit === 'week') {
    const monday = addDays(date, -((weekdayOf(date) + 6) % 7));
    return [monday, addDays(monday, 6)];
  }
  if (unit === 'month') {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, '0');
    return [`${year}-${mm}-01`, `${year}-${mm}-${String(last).padStart(2, '0')}`];
  }
  return [`${year}-01-01`, `${year}-12-31`];
}

// ── 工具 ────────────────────────────────────────────────────
/** 列出区间内命中的日期 */
export function collectDates(
  expr: Expr,
  from: ISODate,
  to: ISODate,
  ctx: RuleContext,
): ISODate[] {
  const predicate = compile(expr, ctx);
  const out: ISODate[] = [];
  const total = diffDays(from, to);
  for (let i = 0; i <= total; i += 1) {
    const day = addDays(from, i);
    if (predicate(day)) out.push(day);
  }
  return out;
}

/** 收集表达式引用到的规则集（不含内置记号） */
export function collectNameRefs(expr: Expr): string[] {
  const found = new Set<string>();
  const walk = (node: Ast): void => {
    if (Array.isArray(node)) {
      for (const arg of node.slice(1)) walk(arg);
      return;
    }
    if (typeof node !== 'string') return;
    if (DATE_RE.test(node) || /^\d{8}$/.test(node) || isBuiltinSymbol(node)) return;
    found.add(NAME_ALIASES[node] ?? node);
  };
  walk(expr.node);
  return [...found];
}

/** 检测规则集之间的循环依赖 */
export function detectCycle(ruleSets: Record<string, string>): string[] | null {
  const ctx: RuleContext = { ruleSets, today: '2026-01-01', cache: new Map(), stack: [] };
  for (const name of Object.keys(ruleSets)) {
    try {
      compile({ source: name, node: read(name) }, { ...ctx, cache: new Map(), stack: [] });
    } catch (err) {
      const message = (err as Error).message;
      if (message.includes('循环依赖')) {
        return message.replace('规则集循环依赖：', '').split(' → ');
      }
      throw err;
    }
  }
  return null;
}
