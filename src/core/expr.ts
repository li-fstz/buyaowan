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
 *                              k<0 从后往前数；unit ∈ week / month / quarter / year
 *
 * ── 序列位置（回答「第几个 / 第几天」）─────────────────────────
 *   (day-offset-in-month k n)  每月 k 号起连续 n 天（不跨月，超出截断）
 *   (last-day-of-month)        每月最后一天
 *   (first-after d p)          d 之后第一个满足 p 的那天
 *   (last-before d p)          d 之前最后一个满足 p 的那天
 *   (in-cycle d k r …)         距 d 的天数 mod k ∈ r（轮转排班）
 *
 * ── 数值层（回答「这天是几」，必须再比较才算规则）──────────────
 *   (day-index d)              距 d 的天数（可省 d = 今天）
 *   (mod a b)                  取模
 *   (week-of-year)             ISO 周号 1-53
 *   (day-of-year)              一年第几天
 *   (days-in-month)            当月天数
 *   (weekday) (day-of-month) (month-of-year) (year)   无参形态取数值
 *   (+ a b …) (- a b) (* a b …)                         算术
 *
 * ── 比较层（吃数值，吐谓词）──────────────────────────────────
 *   (= a b) (!= a b) (< a b) (<= a b) (> a b) (>= a b)
 *
 *   例：(= (mod (week-of-year) 2) 1)   奇数周
 *       (in-cycle 2027-01-03 8 (0 1))  三班倒的早/中班
 *
 * ── 文法 ────────────────────────────────────────────────────
 *   expr := '(' expr* ')' | atom
 *   atom := 记号 | 整数
 *   没有中缀运算符、没有优先级、没有关键字。
 */

import type { ISODate } from './types.ts';
import {
  addDays,
  diffDays,
  weekday as weekdayOf,
  isoWeekNumber,
  weekIndex,
  dayOfYear,
  daysInMonth as daysInMonthOf,
} from './date.ts';

// ── 词法 / 语法 ──────────────────────────────────────────────
// AST 的类型定义在 ast.ts（那里还有通用遍历/改写）
export type { Ast } from './ast.ts';
import { walk, collectRefs, type Ast } from './ast.ts';
import { describeAst } from './describe.ts';

const DATE_RE = /^\d{4}-\d{1,2}-\d{1,2}$/;

/**
 * 括号读入（含区间语法糖）
 *
 * 日期字面值必须带横杠（2027-01-01）；8 位连写（20270101）是纯整数。
 * 紧凑写法已停用，但**不写迁移脚本**——错误信息直接给出正确写法，
 * 用户照着改就行。
 */
export function read(source: string): Ast {
  // 日期一律带横杠：2027-01-01。紧凑写法（20270101）现在是纯整数。
  const DATE_TOKEN = '(\\d{4}-\\d{1,2}-\\d{1,2})';

  // 紧凑写法的「组合形状」已停用——明确报错，别让它变成费解的算术错误。
  // 注意：单个 8 位数字是合法整数（20270101 = 两千零二十万零一），不报错。
  const compactRange = /\d{8}\s*[~～至到-]\s*\d{8}/.exec(source);
  if (compactRange) {
    throw new Error(
      `紧凑日期区间已停用——请写成 2027-01-31 ~ 2027-02-15` +
        `（紧凑写法里 20270131 是整数，不是日期）`,
    );
  }
  const compactPlus = /\d{8}\s*\+\s*\d+/.exec(source);
  if (compactPlus) {
    throw new Error(
      `紧凑日期的「+N 天」写法已停用——请写成 2027-01-01 + 3` +
        `（紧凑写法里 20270101 是整数，不是日期）`,
    );
  }

  const sugar = source
    // 起始日 + N 天：含当天，一共 N 天（+3 = 放三天）
    .replace(new RegExp(`${DATE_TOKEN}\\s*\\+\\s*(\\d+)`, 'g'), (_m, day: string, n: string) => {
      const days = Number(n);
      if (days < 1) throw new Error('起始日+N 的 N 至少是 1（N 表示一共几天）');
      return `(range ${day} ${addDays(day, days - 1)})`;
    })
    .replace(
      /(\d{4}-\d{1,2}-\d{1,2})\s*[~～至到]\s*(\d{4}-\d{1,2}-\d{1,2})/g,
      '(range $1 $2)',
    );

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
    // 8 位纯数字就是整数（yyyymmdd）。日期要写成 2027-01-01。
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
  // 数值层
  'day-index', 'mod', 'week-of-year', 'week-index', 'day-of-year', 'days-in-month',
  '+', '-', '*',
  // 比较层
  '=', '!=', '<', '<=', '>', '>=',
  // 序列位置
  'day-offset-in-month', 'last-day-of-month', 'first-after', 'last-before',
  'in-cycle',
]);

/** 只产生数值的函数（必须配合比较层使用） */
const VALUE_FUNCTIONS = new Set([
  'day-index', 'mod', 'week-of-year', 'week-index', 'day-of-year', 'days-in-month',
  '+', '-', '*',
]);

/** 比较函数：两个参数都是数值层表达式 */
const COMPARISON_FUNCTIONS = new Set(['=', '!=', '<', '<=', '>', '>=']);

/** 无参时返回数值的函数（带参时是原有的谓词形态） */
const DUAL_VALUE_FUNCTIONS = new Set([
  'weekday', 'day-of-month', 'month-of-year', 'year',
]);

const UNITS = new Set(['week', 'month', 'quarter', 'year']);

/** 数据类集合也必须有定义——缺了就报错，不静默当空集 */
export const EMPTY_OK_NAMES = new Set<string>();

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
    ? new Set(options.knownNames)
    : null;

  // 校验：遍历一遍，遇到不对的就抛
  walk(node, (n) => {
    if (Array.isArray(n)) {
      const head = n[0];
      if (typeof head !== 'string') throw new Error('括号里第一个必须是函数名');
      if (!FUNCTIONS.has(head)) throw new Error(`没有叫「${head}」的函数`);
      return;
    }
    if (typeof n !== 'string') return;
    if (DATE_RE.test(n)) return;
    if (isBuiltinSymbol(n)) return;
    if (!knownSet) return;
    if (knownSet.has(n) || EMPTY_OK_NAMES.has(n)) return;
    // 只在名字以口语词开头时提示「口语写法」——
    // 「工作日」「法定假日」这类正常名字不该被误报成口语。
    const looksNatural = /^[每且第]/.test(n);
    const hint = looksNatural
      ? '——口语写法已移除，请写 S-表达式，例如 (weekday 6 0) 或 (nth 1 month 周六)'
      : '（先用 byw rules add 定义）';
    throw new Error(`没有叫「${n}」的规则集${hint}`);
  });

  return { source: print(node), node };
}

// ── 打印 ────────────────────────────────────────────────────
export function print(node: Ast): string {
  if (typeof node === 'number') return String(node);
  if (typeof node === 'string') return node;
  if (node.length === 0) return '()';
  // 区间印回 d1 ~ d2，别展开成 (range d1 d2)
  if (isDateRange(node)) return `${node[1]} ~ ${node[2]}`;
  return `(${node.map(print).join(' ')})`;
}

/** 是不是「两个日期组成的区间」 */
function isDateRange(node: Ast): node is [string, string, string] {
  if (!Array.isArray(node)) return false;
  if (node.length !== 3 || node[0] !== 'range') return false;
  const [, from, to] = node;
  if (typeof from !== 'string' || typeof to !== 'string') return false;
  return DATE_RE.test(from) && DATE_RE.test(to);
}

/**
 * 规范化一条表达式——**返回源码**，用来存进磁盘。
 *
 * ⚠️ 别和 `describeHuman()` 搞混：这个函数的输出会被写进数据文件，
 * 必须是能再解析回去的源码，不能是人话描述。
 */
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

/**
 * 说成人话——用来显示（CLI 输出、UI 预览）。
 *
 * 识别不了就退回源码，调用方可以据此判断「这条得用源码编辑」。
 */
export function describeHuman(expr: Expr | string): string {
  if (typeof expr === 'string') {
    try {
      return describeAst(read(expr));
    } catch {
      return expr;
    }
  }
  return describeAst(expr.node);
}

// ── 求值 ────────────────────────────────────────────────────
const TRUE: Predicate = () => true;
const FALSE: Predicate = () => false;

/**
 * 「数值型谓词」——有些函数两种形态都能用：
 *   (weekday)        → 数值（星期几）
 *   (weekday 6 0)    → 谓词（是不是周六/周日）
 *
 * 数值形态不能直接当规则用（没有「非零即真」的模糊语义），
 * 必须交给比较层。所以这里用一个带标记的类型把它和普通谓词区分开。
 */
interface ValuePredicate {
  readonly isValue: true;
  readonly value: (date: ISODate) => number;
}

/** 造一个数值形态的节点 */
function valuePredicate(value: (date: ISODate) => number): ValuePredicate {
  return { isValue: true, value };
}

function isValuePredicate(node: Predicate | ValuePredicate): node is ValuePredicate {
  return (node as ValuePredicate).isValue === true;
}

/** 取出谓词形态；数值形态直接用在规则位置时报错 */
function asPredicate(
  node: Predicate | ValuePredicate,
  context: string,
): Predicate {
  if (isValuePredicate(node)) {
    throw new Error(
      `${context} 只能用在数值层——它返回的是数字，要用 = 或 < 等比较之后才能当规则`,
    );
  }
  return node;
}
/** 取出数值形态；谓词形态用在这里时报错 */
function asValue(
  node: Predicate | ValuePredicate,
  context: string,
): (date: ISODate) => number {
  if (!isValuePredicate(node)) {
    throw new Error(`${context} 需要数值表达式，不能用规则集或布尔规则`);
  }
  return node.value;
}

/** 编译成谓词（按源码缓存） */
export function compile(expr: Expr, ctx: RuleContext): Predicate {
  const hit = ctx.cache.get(expr.source);
  if (hit) return hit;
  const predicate = asPredicate(
    evaluateNode(expr.node, ctx),
    '规则的最外层',
  );
  ctx.cache.set(expr.source, predicate);
  return predicate;
}

export function matches(expr: Expr, date: ISODate, ctx: RuleContext): boolean {
  return compile(expr, ctx)(date);
}

// ── 数值层 ────────────────────────────────────────────────────
//
// 谓词层回答「这一天是不是」，数值层回答「这一天是几」。
// 数值必须显式地和某个值比较才算谓词——不存在「非零即真」。
//
//   (day-index 2027-01-03)              距基准日的天数
//   (mod (day-index 2027-01-03) 8)     取模
//   (week-of-year)                      ISO 周号
//   (= (mod (week-of-year) 2) 1)        奇数周

/** 求值成数值 */
function evaluateValue(node: Ast, ctx: RuleContext, date: ISODate): number {
  if (typeof node === 'number') return node;

  if (typeof node === 'string') {
    if (DUAL_VALUE_FUNCTIONS.has(node)) {
      return calendarValue(node, date);
    }
    const wd = WEEKDAY_NAMES[node];
    if (wd !== undefined) return wd;
    if (node === '周末') {
      const w = weekdayOf(date);
      return w === 0 || w === 6 ? 1 : 0;
    }
    throw new Error(`「${node}」不是数值表达式`);
  }

  if (node.length === 0) throw new Error('空括号不是规则');
  const [head, ...args] = node;
  if (typeof head !== 'string') throw new Error('括号里第一个必须是函数名');

  // 双形态函数：(weekday) 是数值，(weekday 6 0) 是谓词
  if (DUAL_VALUE_FUNCTIONS.has(head)) {
    if (args.length === 0) {
      return asValue(evaluateNode(node, ctx), head).call(null, date);
    }
    throw new Error(`${head} 带参数时是规则（布尔），不能当数值用`);
  }

  switch (head) {
    case 'day-index': {
      if (args.length === 0) return diffDays(ctx.today, date);
      if (args.length !== 1) throw new Error('day-index 最多 1 个参数（基准日）');
      return diffDays(requireDate(args[0], 'day-index'), date);
    }
    case 'mod': {
      verifyArity(head, args, 2);
      const a = evaluateValue(args[0], ctx, date);
      const b = evaluateValue(args[1], ctx, date);
      if (b === 0) throw new Error('mod 的除数不能是 0');
      return ((a % b) + b) % b; // 始终非负，和「第几天 mod 周期」的直觉一致
    }
    case 'week-of-year':
      verifyArity(head, args, 0);
      return isoWeekNumber(date);
    case 'week-index': {
      // 连续周序号（从基准日算起，永不回绕）——大小周/隔周用它，不用 ISO 周号
      if (args.length === 0) return weekIndex(date, ctx.today);
      if (args.length !== 1) throw new Error('week-index 最多 1 个参数（基准日）');
      return weekIndex(date, requireDate(args[0], 'week-index'));
    }
    case 'day-of-year':
      verifyArity(head, args, 0);
      return dayOfYear(date);
    case 'days-in-month':
      verifyArity(head, args, 0);
      return daysInMonthOf(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
    case '+': {
      if (args.length < 2) throw new Error('+ 至少需要 2 个参数');
      return args.reduce<number>((sum, a) => sum + evaluateValue(a, ctx, date), 0);
    }
    case '-': {
      verifyArity(head, args, 2);
      return evaluateValue(args[0], ctx, date) - evaluateValue(args[1], ctx, date);
    }
    case '*': {
      if (args.length < 2) throw new Error('* 至少需要 2 个参数');
      return args.reduce<number>((prod, a) => prod * evaluateValue(a, ctx, date), 1);
    }
    default:
      throw new Error(`「${head}」不是数值函数`);
  }
}

/** 无参形态的日历属性取值 */
function calendarValue(name: string, date: ISODate): number {
  switch (name) {
    case 'weekday':
      return weekdayOf(date);
    case 'day-of-month':
      return Number(date.slice(8, 10));
    case 'month-of-year':
      return Number(date.slice(5, 7));
    case 'year':
      return Number(date.slice(0, 4));
    default:
      throw new Error(`「${name}」不是数值表达式`);
  }
}

/** 数值层里出现的「规则集引用」不是合法基准——报错更清楚 */
function requireValueNode(node: Ast, ctx: RuleContext, date: ISODate, fn: string): number {
  if (typeof node === 'string' && !DUAL_VALUE_FUNCTIONS.has(node)) {
    const wd = WEEKDAY_NAMES[node];
    if (wd !== undefined) return wd;
    if (DATE_RE.test(node)) {
      throw new Error(`${fn} 的参数不能是日期字面量（要数值，比如 (= (day-of-month) 15)）`);
    }
    throw new Error(`${fn} 的参数要用数值表达式，不能是规则集「${node}」`);
  }
  return evaluateValue(node, ctx, date);
}

function evaluateNode(node: Ast, ctx: RuleContext): Predicate | ValuePredicate {
  if (typeof node === 'string') {
    if (DATE_RE.test(node)) {
      const day = normalizeDate(node);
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
    // 8 位数字多半是想写日期——给出可直接照抄的改法
    if (String(node).length === 8) {
      const y = String(node).slice(0, 4);
      const m = String(node).slice(4, 6);
      const d = String(node).slice(6, 8);
      throw new Error(
        `${node} 现在是整数了。日期要写成 ${y}-${m}-${d}（紧凑写法已停用）`,
      );
    }
    throw new Error(`孤立的数字 ${node} 不是规则`);
  }

  if (node.length === 0) throw new Error('空括号不是规则');

  const [head, ...args] = node;
  if (typeof head !== 'string') throw new Error('括号里第一个必须是函数名');

  // 数值层节点直接出现在谓词位置 → 提示要用比较
  if (VALUE_FUNCTIONS.has(head)) {
    // 先查参数——「基准日写成整数」比「要用比较」更能指出问题
    if ((head === 'day-index' || head === 'week-index') && args.length === 1) {
      requireDate(args[0], head);
    }
    const sample =
      head === 'day-index'
        ? '(= (day-index 2027-01-03) 0)'
        : head === 'mod'
          ? '(= (mod (day-index 2027-01-03) 8) 0)'
          : `(= (${head}) 1)`;
    throw new Error(
      `「${head}」是数值表达式，要用比较才算规则——例如 ${sample}`,
    );
  }

  switch (head) {
    case '=': case '!=': case '<': case '<=': case '>': case '>=': {
      verifyArity(head, args, 2);
      // 先用基准日试求值一次——参数类型不对要立刻报错，而不是等到匹配某个日期才炸
      requireValueNode(args[0], ctx, ctx.today, head);
      requireValueNode(args[1], ctx, ctx.today, head);
      return (date) => {
        const a = evaluateValue(args[0], ctx, date);
        const b = evaluateValue(args[1], ctx, date);
        switch (head) {
          case '=': return a === b;
          case '!=': return a !== b;
          case '<': return a < b;
          case '<=': return a <= b;
          case '>': return a > b;
          default: return a >= b;
        }
      };
    }
    case '|':
    case 'or': {
      const preds = args.map((a) => asPredicate(evaluateNode(a, ctx), `「${head}」的参数`));
      return (date) => preds.some((p) => p(date));
    }
    case '&':
    case 'and': {
      const preds = args.map((a) => asPredicate(evaluateNode(a, ctx), `「${head}」的参数`));
      return (date) => preds.every((p) => p(date));
    }
    case '!':
    case 'not': {
      verifyArity(head, args, 1);
      const p = asPredicate(evaluateNode(args[0], ctx), '「!」的参数');
      return (date) => !p(date);
    }
    case 'diff': {
      if (args.length < 2) throw new Error('diff 至少需要两个参数');
      const [first, ...rest] = args.map((a) => asPredicate(evaluateNode(a, ctx), '「diff」的参数'));
      return (date) => first(date) && !rest.some((p) => p(date));
    }
    case 'shift': {
      verifyArity(head, args, 2);
      const p = asPredicate(evaluateNode(args[0], ctx), '「shift」的第一个参数');
      const days = requireNumber(args[1], 'shift 的第二个参数是天数');
      return (date) => p(addDays(date, -days));
    }
    case 'range': {
      verifyArity(head, args, 2);
      const start = requireDate(args[0], 'range');
      const end = requireDate(args[1], 'range');
      return (date) => diffDays(start, date) >= 0 && diffDays(date, end) >= 0;
    }
    case 'weekday': {
      // 无参 → 数值形态（星期几）；带参 → 谓词形态（是不是这些星期几）
      if (args.length === 0) return valuePredicate((date) => weekdayOf(date));
      const days = args.map((a) => requireNumber(a, 'weekday 的参数必须是 0-6'));
      return (date) => days.includes(weekdayOf(date));
    }
    case 'day-of-month': {
      if (args.length === 0) return valuePredicate((date) => Number(date.slice(8, 10)));
      const days = args.map((a) => requireNumber(a, 'day-of-month 的参数是几号'));
      return (date) => days.includes(Number(date.slice(8, 10)));
    }
    case 'month-of-year': {
      if (args.length === 0) return valuePredicate((date) => Number(date.slice(5, 7)));
      const months = args.map((a) => requireNumber(a, 'month-of-year 的参数是月份'));
      return (date) => months.includes(Number(date.slice(5, 7)));
    }
    case 'year': {
      if (args.length === 0) return valuePredicate((date) => Number(date.slice(0, 4)));
      const years = args.map((a) => requireNumber(a, 'year 的参数是年份'));
      return (date) => years.includes(Number(date.slice(0, 4)));
    }
    case 'nth': {
      verifyArity(head, args, 3);
      const k = requireNumber(args[0], 'nth 的第一个参数是序号');
      if (k === 0) throw new Error('nth 的序号不能是 0（正数从头数，负数从尾数）');
      const unit = args[1];
      if (typeof unit !== 'string' || !UNITS.has(unit)) {
        throw new Error('nth 的第二个参数必须是 week / month / quarter / year');
      }
      const p = asPredicate(evaluateNode(args[2], ctx), '「nth」的第三个参数');
      return nthInUnit(k, unit as 'week' | 'month' | 'quarter' | 'year', p);
    }
    case 'day-offset-in-month': {
      verifyArity(head, args, 2);
      const start = requireNumber(args[0], 'day-offset-in-month 的第一个参数是几号');
      const span = requireNumber(args[1], 'day-offset-in-month 的第二个参数是连续几天');
      if (start < 1) throw new Error('day-offset-in-month 的起始号至少是 1');
      if (span < 1) throw new Error('day-offset-in-month 的天数至少是 1');
      return (date) => {
        const day = Number(date.slice(8, 10));
        // 语义限定在「月内」——超出当月天数就截断，不跨月
        const total = daysInMonthOf(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
        const end = Math.min(total, start + span - 1);
        return day >= start && day <= end;
      };
    }
    case 'last-day-of-month': {
      verifyArity(head, args, 0);
      return (date) => {
        const total = daysInMonthOf(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
        return Number(date.slice(8, 10)) === total;
      };
    }
    case 'in-cycle': {
      // (in-cycle <基准日> <周期> <余数…>)：距基准日天数 mod 周期 ∈ 余数集合
      if (args.length < 3) throw new Error('in-cycle 至少需要 3 个参数（基准日 周期 余数…）');
      const base = requireDate(args[0], 'in-cycle');
      const period = requireNumber(args[1], 'in-cycle 的第二个参数是周期天数');
      if (period < 1) throw new Error('in-cycle 的周期至少是 1 天');
      const offsets = args.slice(2).map((a) => requireNumber(a, 'in-cycle 的余数是整数'));
      return (date) => {
        const delta = diffDays(base, date);
        const rem = ((delta % period) + period) % period;
        return offsets.includes(rem);
      };
    }
    case 'first-after': {
      // (first-after <基准日> <谓词>)：基准日之后第一个满足谓词的日期
      verifyArity(head, args, 2);
      const base = requireDate(args[0], 'first-after');
      const p = asPredicate(evaluateNode(args[1], ctx), '「first-after」的第二个参数');
      return (date) => date > base && p(date) && !anyBetween(p, base, date);
    }
    case 'last-before': {
      // (last-before <基准日> <谓词>)：基准日之前最后一个满足谓词的日期
      verifyArity(head, args, 2);
      const base = requireDate(args[0], 'last-before');
      const p = asPredicate(evaluateNode(args[1], ctx), '「last-before」的第二个参数');
      return (date) => date < base && p(date) && !anyBetween(p, date, base);
    }
    default:
      throw new Error(`没有叫「${head}」的函数`);
  }
}

/** (a, b) 开区间内是否有满足 p 的日期（不含两端） */
function anyBetween(p: Predicate, from: ISODate, to: ISODate): boolean {
  const total = diffDays(from, to);
  // 上限 366 天——超过这个距离的「第一个」没有实际意义
  if (total > 366) return false;
  for (let i = 1; i < total; i += 1) {
    if (p(addDays(from, i))) return true;
  }
  return false;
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

function requireDate(node: Ast | undefined, fn = ''): ISODate {
  const where = fn ? `${fn} 的` : '';
  if (typeof node === 'number') {
    const s = String(node);
    if (s.length === 8) {
      throw new Error(
        `${where}参数要用日期字面量：${s} 是整数，写成 ${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`,
      );
    }
    throw new Error(`${where}参数要用日期字面量`);
  }
  if (typeof node !== 'string') throw new Error(`${where}参数要用日期字面量`);
  if (DATE_RE.test(node)) return normalizeDate(node);
  throw new Error(`「${node}」不是日期字面量（要 2027-01-01 这种）`);
}

function normalizeDate(date: string): ISODate {
  const [y, m, d] = date.split('-').map(Number);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function lookup(name: string, ctx: RuleContext): Predicate {
  const cached = ctx.cache.get(`name:${name}`);
  if (cached) return cached;

  const source = ctx.ruleSets[name];
  if (source === undefined || source.trim() === '') {
    if (EMPTY_OK_NAMES.has(name)) {
      ctx.cache.set(`name:${name}`, FALSE);
      return FALSE;
    }
    throw new Error(`没有叫「${name}」的规则集`);
  }

  if (ctx.stack.includes(name)) {
    throw new Error(`规则集循环依赖：${[...ctx.stack, name].join(' → ')}`);
  }

  ctx.stack.push(name);
  try {
    const predicate = asPredicate(
      evaluateNode(read(source), ctx),
      `规则集「${name}」`,
    );
    ctx.cache.set(`name:${name}`, predicate);
    return predicate;
  } finally {
    ctx.stack.pop();
  }
}

/** (nth k unit p)：x 是所在 unit 里第 k 个满足 p 的日期 */
function nthInUnit(
  k: number,
  unit: 'week' | 'month' | 'quarter' | 'year',
  p: Predicate,
): Predicate {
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

function unitWindow(
  date: ISODate,
  unit: 'week' | 'month' | 'quarter' | 'year',
): [ISODate, ISODate] {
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
  if (unit === 'quarter') {
    const firstMonth = Math.floor((month - 1) / 3) * 3 + 1;
    const lastMonth = firstMonth + 2;
    const mm = String(firstMonth).padStart(2, '0');
    const last = new Date(Date.UTC(year, lastMonth, 0)).getUTCDate();
    return [`${year}-${mm}-01`, `${year}-${String(lastMonth).padStart(2, '0')}-${String(last).padStart(2, '0')}`];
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
  return collectRefs(expr.node, (name) => {
    if (DATE_RE.test(name) || isBuiltinSymbol(name)) return false;
    return true;
  });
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
