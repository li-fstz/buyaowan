/**
 * 阶段二原型：Run monad 版的引擎。
 *
 * 目的不是「monad 好不好」，而是回答三个具体问题：
 *   1. 效果（错误收集 / 状态 / 失败）显式化之后，代码会变清晰还是变绕？
 *   2. 性能差多少？
 *   3. 和现在这版比，净收益是正还是负？
 *
 * Run monad 的形状（对应本引擎的效果集）：
 *
 *   Run<A> = { value: A, log: string[], state: State }
 *
 *   bind : (A → Run<B>) → Run<A> → Run<B>      顺序执行，串起 log 和 state
 *   解释器：把 AST 解释成 Run
 *
 * 三种效果：
 *   Log    —— 规则求值失败时记一笔，不中断（对应 ctx.errors）
 *   State  —— 编译缓存（对应 ctx.cache）
 *   Except —— 硬失败（语法错、循环依赖）—— 直接 throw，因为那必须中断
 */

import { read, print, type Ast } from '../src/core/expr.ts';
import { parseExpr } from '../src/core/expr.ts';
// 日期工具直接复用引擎的——对比要隔离的是「monad 这层」，
// 不是日期算法（重写一遍只会引入无关的偏差）
import {
  addDays,
  diffDays,
  isoWeekNumber,
  dayOfYear,
  weekIndex,
  weekday,
  daysInMonth,
} from '../src/core/date.ts';

// ── Run monad ─────────────────────────────────────────────────

interface State {
  cache: Map<string, (date: string) => boolean>;
}

interface Run<A> {
  value: A;
  log: string[];
  state: State;
}

function pure<A>(value: A, state: State): Run<A> {
  return { value, log: [], state };
}

function bind<A, B>(fa: Run<A>, f: (a: A) => Run<B>): Run<B> {
  const next = f(fa.value);
  return {
    value: next.value,
    log: [...fa.log, ...next.log],
    state: next.state,
  };
}

function lift<A, B>(fa: Run<A>, f: (a: A) => B): Run<B> {
  return { value: f(fa.value), log: fa.log, state: fa.state };
}

/** 失败但继续 —— 记一笔 log，返回默认值 */
function recover<A>(fa: () => Run<A>, fallback: A, message: string): Run<A> {
  try {
    return fa();
  } catch (err) {
    return { value: fallback, log: [`${message}：${(err as Error).message}`], state: currentState };
  }
}

// 便于 recover 拿到 state（简化：用一个模块级 current，实际实现应该传进去）
let currentState: State = { cache: new Map() };

// ── 规则集环境 ────────────────────────────────────────────────
interface Env {
  ruleSets: Record<string, string>;
  today: string;
}

// ── 解释器：AST → Run<Predicate> ─────────────────────────────

const FUNCTIONS = new Set([
  '|', 'or', '&', 'and', '!', 'not', 'diff', 'shift', 'nth', 'range',
  'weekday', 'day-of-month', 'month-of-year', 'year',
  'day-index', 'mod', 'week-of-year', 'week-index', 'day-of-year', 'days-in-month',
  '+', '-', '*',
  '=', '!=', '<', '<=', '>', '>=',
  'day-offset-in-month', 'last-day-of-month', 'first-after', 'last-before',
  'in-cycle',
]);

const UNITS = new Set(['week', 'month', 'quarter', 'year']);
const DATE_RE = /^\d{4}-\d{1,2}-\d{1,2}$/;

function interpret(node: Ast, env: Env): Run<(date: string) => boolean> {
  // 硬失败：语法/语义错误直接抛（Except 效果）
  if (typeof node === 'number') throw new Error(`孤立的数字 ${node} 不是规则`);
  if (typeof node === 'string') {
    if (DATE_RE.test(node)) {
      const day = node;
      return pure((date) => date === day, currentState);
    }
    const wd = WEEKDAY[node];
    if (wd !== undefined) return pure((date) => weekday(date) === wd, currentState);
    if (node === '周末') {
      return pure((date) => { const w = weekday(date); return w === 0 || w === 6; }, currentState);
    }
    if (node === '每天' || node === '每日') return pure(() => true, currentState);
    return interpretNamed(node, env);
  }
  if (node.length === 0) throw new Error('空括号不是规则');
  const [head, ...args] = node;
  if (typeof head !== 'string') throw new Error('括号里第一个必须是函数名');
  if (!FUNCTIONS.has(head)) throw new Error(`没有叫「${head}」的函数`);

  // 数值层函数的谓词形态：全部用闭包包起来（简化：只处理谓词形态）
  switch (head) {
    case '|':
    case 'or': {
      // 真的用 bind 串联——这才是 monad 的意义：
      // 每个子表达式的 log 会被收集起来，state 被串下去
      let acc = interpret(args[0], env);
      for (const arg of args.slice(1)) {
        acc = bind(acc, (prev) => {
          const next = interpret(arg, env);
          return lift(next, (p) => (date: string) => prev(date) || p(date));
        });
      }
      return acc;
    }
    case '&':
    case 'and': {
      let acc = interpret(args[0], env);
      for (const arg of args.slice(1)) {
        acc = bind(acc, (prev) => {
          const next = interpret(arg, env);
          return lift(next, (p) => (date: string) => prev(date) && p(date));
        });
      }
      return acc;
    }
    case '!':
    case 'not': {
      const p = interpret(args[0], env).value;
      return pure((date) => !p(date), currentState);
    }
    case 'diff': {
      const [first, ...rest] = args.map((a) => interpret(a, env).value);
      return pure((date) => first(date) && !rest.some((p) => p(date)), currentState);
    }
    case 'shift': {
      const p = interpret(args[0], env).value;
      const days = args[1] as number;
      return pure((date) => p(addDays(date, -days)), currentState);
    }
    case 'range': {
      const start = args[0] as string;
      const end = args[1] as string;
      return pure(
        (date) => diffDays(start, date) >= 0 && diffDays(date, end) >= 0,
        currentState,
      );
    }
    case 'weekday': {
      const days = args as number[];
      return pure((date) => days.includes(weekday(date)), currentState);
    }
    case 'day-of-month': {
      const days = args as number[];
      return pure((date) => days.includes(Number(date.slice(8, 10))), currentState);
    }
    case 'month-of-year': {
      const months = args as number[];
      return pure((date) => months.includes(Number(date.slice(5, 7))), currentState);
    }
    case 'year': {
      const years = args as number[];
      return pure((date) => years.includes(Number(date.slice(0, 4))), currentState);
    }
    case 'nth': {
      const k = args[0] as number;
      const unit = args[1] as string;
      const p = interpret(args[2], env).value;
      return pure((date) => nthInUnit(k, unit, p, date), currentState);
    }
    // ── 数值层：谓词形态（= != < <= > >=）────────────────────
    case '=': case '!=': case '<': case '<=': case '>': case '>=': {
      const va = evalValue(args[0], env);
      const vb = evalValue(args[1], env);
      return pure((date) => {
        const x = va(date);
        const y = vb(date);
        switch (head) {
          case '=': return x === y;
          case '!=': return x !== y;
          case '<': return x < y;
          case '<=': return x <= y;
          case '>': return x > y;
          default: return x >= y;
        }
      }, currentState);
    }
    // ── 序列位置类 ────────────────────────────────────────────
    case 'day-offset-in-month': {
      const start = args[0] as number;
      const span = args[1] as number;
      return pure((date) => {
        const day = Number(date.slice(8, 10));
        const total = daysInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
        return day >= start && day <= Math.min(total, start + span - 1);
      }, currentState);
    }
    case 'last-day-of-month': {
      return pure((date) => {
        const total = daysInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
        return Number(date.slice(8, 10)) === total;
      }, currentState);
    }
    case 'in-cycle': {
      const base = args[0] as string;
      const period = args[1] as number;
      const offsets = args.slice(2) as number[];
      return pure((date) => {
        const delta = diffDays(base, date);
        const rem = ((delta % period) + period) % period;
        return offsets.includes(rem);
      }, currentState);
    }
    default:
      throw new Error(`原型未实现：${head}`);
  }
}

// ── 数值层求值：返回「按日期求值」的闭包 ─────────────────────
// 形态和现有引擎一致：day-index / week-index 这类要**按基准日**算，
// 所以不能提前求值成常数。
function evalValue(node: Ast, env: Env): (date: string) => number {
  if (typeof node === 'number') return () => node;
  if (typeof node === 'string') {
    const wd = WEEKDAY[node];
    if (wd !== undefined) return () => wd;
    if (node === '周末') return (date) => {
      const w = weekday(date);
      return w === 0 || w === 6 ? 1 : 0;
    };
    if (node === '每天') return () => 1;
    throw new Error(`原型未实现数值记号：${node}`);
  }
  const [head, ...args] = node;
  switch (head) {
    // ── 无参形态：取当前日期的数值 ──────────────────────────
    case 'weekday': {
      if (args.length === 0) return (date) => weekday(date);
      throw new Error('原型未实现：weekday 带参的数值形态');
    }
    case 'day-of-month': {
      if (args.length === 0) return (date) => Number(date.slice(8, 10));
      throw new Error('原型未实现：day-of-month 带参的数值形态');
    }
    case 'month-of-year': {
      if (args.length === 0) return (date) => Number(date.slice(5, 7));
      throw new Error('原型未实现：month-of-year 带参的数值形态');
    }
    case 'year': {
      if (args.length === 0) return (date) => Number(date.slice(0, 4));
      throw new Error('原型未实现：year 带参的数值形态');
    }
    case 'day-index': {
      const base = (args[0] as string) ?? '1970-01-01';
      return (date) => diffDays(base, date);
    }
    case 'mod': {
      const a = evalValue(args[0], env);
      const b = evalValue(args[1], env);
      return (date) => {
        const x = a(date);
        const y = b(date);
        if (y === 0) throw new Error('mod 的除数不能是 0');
        return ((x % y) + y) % y;
      };
    }
    case 'week-of-year': {
      return (date) => isoWeekNumber(date);
    }
    case 'week-index': {
      const base = args[0] as string;
      return (date) => weekIndex(date, base);
    }
    case 'day-of-year': {
      return (date) => dayOfYear(date);
    }
    case 'days-in-month': {
      return (date) => daysInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
    }
    case '+': {
      const fns = args.map((a) => evalValue(a, env));
      return (date) => fns.reduce((s, f) => s + f(date), 0);
    }
    case '-': {
      const a = evalValue(args[0], env);
      const b = evalValue(args[1], env);
      return (date) => a(date) - b(date);
    }
    case '*': {
      const fns = args.map((a) => evalValue(a, env));
      return (date) => fns.reduce((s, f) => s * f(date), 1);
    }
    default: throw new Error(`原型未实现数值函数：${head}`);
  }
}

/**
 * 引用规则集 —— **这里才有 Log 效果**（坏规则记一笔，不中断）。
 *
 * 这是 monad 相对 try/catch 的核心主张：
 * 失败不是「异常穿透」，而是「效果被收集起来」。
 */
function interpretNamed(name: string, env: Env): Run<(date: string) => boolean> {
  const source = env.ruleSets[name];
  if (source === undefined) throw new Error(`没有叫「${name}」的规则集`);
  const cached = currentState.cache.get(name);
  if (cached) return pure(cached, currentState);

  // 坏规则：记一笔 log，返回「恒假」——**不中断**其它规则
  try {
    const ast = parseExpr(source).node;
    const run = interpret(ast, env);
    currentState.cache.set(name, run.value);
    return run;
  } catch (err) {
    const message = `规则「${name}」求值失败：${(err as Error).message}`;
    const fallback = () => false;
    currentState.cache.set(name, fallback);
    return { value: fallback, log: [message], state: currentState };
  }
}

// ── 日期小工具：直接复用引擎的（见上面的 import）──────────────
const WEEKDAY: Record<string, number> = {
  周日: 0, 周天: 0, 周一: 1, 周二: 2, 周三: 3, 周四: 4, 周五: 5, 周六: 6,
  星期日: 0, 星期一: 1, 星期二: 2, 星期三: 3, 星期四: 4, 星期五: 5, 星期六: 6,
};

function nthInUnit(k: number, unit: string, p: (d: string) => boolean, date: string): boolean {
  if (!p(date)) return false;
  const [start, end] = unitWindow(date, unit);
  const hits: string[] = [];
  for (let i = 0; i <= diffDays(start, end); i += 1) {
    const day = addDays(start, i);
    if (p(day)) hits.push(day);
  }
  const index = k > 0 ? k - 1 : hits.length + k;
  return hits[index] === date;
}

function unitWindow(date: string, unit: string): [string, string] {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (unit === 'week') {
    const monday = addDays(date, -((weekday(date) + 6) % 7));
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
    return [
      `${year}-${mm}-01`,
      `${year}-${String(lastMonth).padStart(2, '0')}-${String(last).padStart(2, '0')}`,
    ];
  }
  return [`${year}-01-01`, `${year}-12-31`];
}

// ── 运行入口 ──────────────────────────────────────────────────

/** 跑一条规则，返回谓词 + 收集到的错误 */
export function runRule(
  source: string,
  env: Env,
  state: State,
): { predicate: (date: string) => boolean; log: string[] } {
  currentState = state;
  const ast = parseExpr(source).node;
  const run = interpret(ast, env);
  return { predicate: run.value, log: run.log };
}

export { print, read };
