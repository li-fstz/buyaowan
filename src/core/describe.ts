/**
 * 意图识别：把 AST 说成人话。
 *
 * 为什么需要这个：
 *   引擎的 30 个原语里，19 个（数值层 + 比较层 + 序列位置）**没有自然的 UI 控件**。
 *   按原语设计控件，用户到了数值层就退回手打 S-表达式。
 *
 *   但 `(= (mod (week-index 2027-01-04) 2) 1)` 对用户是「隔周」，
 *   不是「一个 mod 表达式」——**按意图设计控件就不卡住了**。
 *
 * 这里把「意图」放进引擎（而不是 UI 层）：
 *   · 引擎加新原语时，描述能一起跟上
 *   · TUI / App / 小程序共用同一套描述
 *   · 语义知识（星期从周一开始之类）集中在一处
 *
 * UI 拿到 `Intent` 之后按 `widget` 渲染控件，用 `say()` 显示那句话。
 * 识别不了时 `recognize()` 返回 null——UI 必须能优雅降级到源码编辑。
 *
 * 实测与设计依据：`docs/文法可视化分析.md`
 */

import { type Ast } from './ast.ts';

/** 一个意图：AST 形状 → 控件 + 人话 */
export interface Intent {
  /** 意图名（内部标识） */
  name: string;
  /** 建议的控件类型 */
  widget: string;
  /** 是不是这条意图 */
  match: (node: Ast) => boolean;
  /** 人话描述——UI 上真正显示的那句话 */
  say: (node: Ast) => string;
}

// ── 小工具 ────────────────────────────────────────────────────

/** 是不是某个 head 的调用 */
function isHead(node: Ast, head: string): boolean {
  return Array.isArray(node) && node[0] === head;
}

/** 调用节点的参数 */
function args(node: Ast): Ast[] {
  return Array.isArray(node) ? node.slice(1) : [];
}

/** 是不是日期字面量 */
function isDate(node: Ast): node is string {
  return typeof node === 'string' && /^\d{4}-\d{1,2}-\d{1,2}$/.test(node);
}

const WEEKDAY_CN = ['日', '一', '二', '三', '四', '五', '六'];

/** 星期编号 → 中文（0=日） */
function weekdayCn(n: number): string {
  return `周${WEEKDAY_CN[n] ?? n}`;
}

/** 取星期集合里的编号们 */
function weekdayNumbers(node: Ast): number[] | null {
  if (isHead(node, 'weekday')) {
    const a = args(node);
    if (a.length === 0) return null;
    const nums = a.filter((x): x is number => typeof x === 'number');
    return nums.length === a.length ? nums : null;
  }
  // 裸符号：周六
  if (typeof node === 'string') {
    const n = CN_WEEKDAY[node];
    return n === undefined ? null : [n];
  }
  return null;
}

/** 中文星期 → 编号 */
const CN_WEEKDAY: Record<string, number> = {
  周日: 0, 周天: 0, 周一: 1, 周二: 2, 周三: 3, 周四: 4, 周五: 5, 周六: 6,
  星期日: 0, 星期天: 0, 星期一: 1, 星期二: 2, 星期三: 3, 星期四: 4, 星期五: 5, 星期六: 6,
};

/** 拼「周一、周二」这样的列表 */
function joinCn(items: string[]): string {
  if (items.length === 0) return '';
  return items.join('、');
}

/** 意图的「子节点」——组合类意图的子表达式 */
function children(node: Ast): Ast[] {
  return args(node);
}

// ── 意图表 ────────────────────────────────────────────────────

/**
 * 意图表。
 *
 * 顺序有意义：先匹配具体的（组合子、带参数形态），
 * 再匹配笼统的（引用、日期）。
 */
export const INTENTS: Intent[] = [
  // ── 组合子 ────────────────────────────────────────────────
  // 措辞要**可组合**——它们经常嵌套在别的意图里
  // （比如「每月第 1 个周六 且 不是工作日」）。
  // 所以这里不用「同时满足」这种前缀式的说法。
  {
    name: 'and',
    widget: 'group',
    match: (n) => isHead(n, '&') || isHead(n, 'and'),
    say: (n) => children(n).map(sayChild).join(' 且 '),
  },
  {
    name: 'or',
    widget: 'group',
    match: (n) => isHead(n, '|') || isHead(n, 'or'),
    say: (n) => children(n).map(sayChild).join(' 或 '),
  },
  {
    name: 'not',
    widget: 'toggle',
    match: (n) => isHead(n, '!') || isHead(n, 'not'),
    say: (n) => `不是${sayChild(args(n)[0]!)}`,
  },
  {
    name: 'diff',
    widget: 'exclude',
    match: (n) => isHead(n, 'diff') && children(n).length >= 2,
    say: (n) => {
      const cs = children(n);
      return `${sayChild(cs[0]!)}，但排除 ${cs.slice(1).map(sayChild).join('、')}`;
    },
  },
  {
    name: 'shift',
    widget: 'offset',
    match: (n) => isHead(n, 'shift') && children(n).length === 2,
    say: (n) => {
      const cs = children(n);
      const days = cs[1];
      const amount = typeof days === 'number' ? days : 0;
      const word = amount >= 0 ? `往后 ${amount} 天` : `往前 ${-amount} 天`;
      return `${sayChild(cs[0]!)} ${word}`;
    },
  },

  // ── nth 系列 ──────────────────────────────────────────────
  {
    name: 'nth-month-weekday',
    widget: 'stepper+checkgroup',
    match: (n) =>
      isHead(n, 'nth') && children(n)[1] === 'month' && nthChildIsWeekday(children(n)[2]!),
    say: (n) => {
      const cs = children(n);
      const k = typeof cs[0] === 'number' ? cs[0] : 0;
      return `每月第 ${k} 个${sayChild(cs[2]!)}`;
    },
  },
  {
    name: 'nth-week-weekday',
    widget: 'stepper+checkgroup',
    match: (n) =>
      isHead(n, 'nth') && children(n)[1] === 'week' && nthChildIsWeekday(children(n)[2]!),
    say: (n) => {
      const cs = children(n);
      const k = typeof cs[0] === 'number' ? cs[0] : 0;
      return `每周第 ${k} 个${sayChild(cs[2]!)}`;
    },
  },
  {
    name: 'nth-month-predicate',
    widget: 'stepper+dropdown',
    match: (n) => isHead(n, 'nth') && children(n)[1] === 'month' && children(n).length === 3,
    say: (n) => {
      const cs = children(n);
      const k = typeof cs[0] === 'number' ? cs[0] : 0;
      return `每月第 ${k} 个${sayChild(cs[2]!)}`;
    },
  },

  // ── 序列位置 ──────────────────────────────────────────────
  {
    name: 'first-after',
    widget: 'date+dropdown',
    match: (n) => isHead(n, 'first-after') && children(n).length === 2,
    say: (n) => {
      const cs = children(n);
      return `${sayChild(cs[0]!)} 之后第一个满足「${sayChild(cs[1]!)}」的日子`;
    },
  },
  {
    name: 'last-before',
    widget: 'date+dropdown',
    match: (n) => isHead(n, 'last-before') && children(n).length === 2,
    say: (n) => {
      const cs = children(n);
      return `${sayChild(cs[0]!)} 之前最后一个满足「${sayChild(cs[1]!)}」的日子`;
    },
  },
  {
    name: 'day-offset-in-month',
    widget: 'stepper×2',
    match: (n) => isHead(n, 'day-offset-in-month') && children(n).length === 2,
    say: (n) => {
      const cs = children(n);
      const k = typeof cs[0] === 'number' ? cs[0] : 0;
      const span = typeof cs[1] === 'number' ? cs[1] : 0;
      return `每月 ${k} 号起连续 ${span} 天`;
    },
  },
  {
    name: 'last-day-of-month',
    widget: 'toggle',
    match: (n) => isHead(n, 'last-day-of-month'),
    say: () => '每月最后一天',
  },
  {
    name: 'in-cycle',
    widget: 'roster',
    match: (n) => isHead(n, 'in-cycle') && children(n).length >= 3,
    say: (n) => {
      const cs = children(n);
      const base = sayChild(cs[0]!);
      const period = typeof cs[1] === 'number' ? cs[1] : 0;
      const offsets = cs
        .slice(2)
        .filter((x): x is number => typeof x === 'number')
        .map((x) => `第 ${x} 天`);
      return `以 ${base} 为基准，${period} 天一轮，在${joinCn(offsets)}`;
    },
  },

  // ── 谓词层 ────────────────────────────────────────────────
  {
    name: 'weekday',
    widget: 'checkgroup',
    match: (n) => weekdayNumbers(n) !== null,
    say: (n) => {
      const nums = weekdayNumbers(n)!;
      return joinCn(nums.map(weekdayCn));
    },
  },
  {
    name: 'day-of-month',
    widget: 'checkgroup',
    match: (n) => isHead(n, 'day-of-month'),
    say: (n) => {
      const nums = args(n).filter((x): x is number => typeof x === 'number');
      return `每月 ${joinCn(nums.map((n) => `${n} 号`))}`;
    },
  },
  {
    name: 'month-of-year',
    widget: 'checkgroup',
    match: (n) => isHead(n, 'month-of-year'),
    say: (n) => {
      const nums = args(n).filter((x): x is number => typeof x === 'number');
      return `${joinCn(nums.map((n) => `${n} 月`))}`;
    },
  },
  {
    name: 'year',
    widget: 'checkgroup',
    match: (n) => isHead(n, 'year'),
    say: (n) => {
      const nums = args(n).filter((x): x is number => typeof x === 'number');
      return `${joinCn(nums.map((n) => `${n} 年`))}`;
    },
  },
  {
    name: 'range',
    widget: 'date×2',
    match: (n) => isHead(n, 'range') && children(n).length === 2,
    say: (n) => {
      const cs = children(n);
      return `${sayChild(cs[0]!)} 到 ${sayChild(cs[1]!)}`;
    },
  },

  // ── 数值层的常用说法 ──────────────────────────────────────
  {
    name: 'every-other-week',
    widget: 'checkgroup+parity',
    match: (n) => isEveryOther(n, 'week-index'),
    say: () => '隔周',
  },
  {
    name: 'every-other-month',
    widget: 'checkgroup+parity',
    match: (n) => isEveryOther(n, 'month-of-year'),
    say: () => '隔月',
  },
  {
    name: 'odd-week-of-year',
    widget: 'parity',
    match: (n) => isEveryOther(n, 'week-of-year'),
    say: () => '奇数周',
  },

  // ── 记号 ──────────────────────────────────────────────────
  {
    name: 'every-day',
    widget: 'toggle',
    match: (n) => n === '每天' || n === '每日',
    say: () => '每天都行',
  },
  {
    name: 'weekend',
    widget: 'checkgroup',
    match: (n) => n === '周末',
    say: () => '周末',
  },
  {
    name: 'date',
    widget: 'date',
    match: (n) => isDate(n),
    say: (n) => String(n),
  },
  {
    name: 'ref',
    widget: 'dropdown',
    // 剩下的字符串——规则集引用
    match: (n) => typeof n === 'string',
    say: (n) => `规则集「${n}」`,
  },
];

/** nth 的第三个参数是不是「某个周几」（裸符号、(weekday 6)、或组合里含周几） */
function nthChildIsWeekday(node: Ast): boolean {
  if (weekdayNumbers(node) !== null) return true;
  if (isHead(node, '&') || isHead(node, 'and')) {
    return children(node).some((a) => weekdayNumbers(a) !== null);
  }
  return false;
}

/**
 * 「隔 N」的模式：(= (mod (week-index base) 2) 1)
 * 也支持 month-of-year / week-of-year。
 */
function isEveryOther(node: Ast, source: string): boolean {
  if (!isHead(node, '=')) return false;
  const cs = children(node);
  if (cs.length !== 2) return false;
  if (cs[1] !== 1) return false; // 右操作数是 1
  if (!isHead(cs[0], 'mod')) return false;
  const ms = children(cs[0]);
  return ms.length === 2 && isHead(ms[0], source) && ms[1] === 2;
}

// ── 对外接口 ──────────────────────────────────────────────────

/**
 * 识别一条 AST 的意图。
 * 识别不了返回 null——UI 必须能降级到源码编辑。
 */
export function recognize(node: Ast): Intent | null {
  for (const intent of INTENTS) {
    try {
      if (intent.match(node)) return intent;
    } catch {
      /* 匹配出错就当不匹配 */
    }
  }
  return null;
}

/** 说一个人话（识别不了就退回源码） */
export function sayChild(node: Ast): string {
  const intent = recognize(node);
  if (!intent) return printNode(node);
  try {
    return intent.say(node);
  } catch {
    return printNode(node);
  }
}

/** 把 AST 印回源码（describe.ts 内部用，避免循环依赖 expr.ts） */
function printNode(node: Ast): string {
  if (typeof node === 'number') return String(node);
  if (typeof node === 'string') return node;
  if (node.length === 0) return '()';
  if (node.length === 3 && node[0] === 'range' && isDate(node[1]) && isDate(node[2])) {
    return `${node[1]} ~ ${node[2]}`;
  }
  return `(${node.map(printNode).join(' ')})`;
}

/**
 * 整条表达式的��话描述。
 *
 * 例：
 *   (nth 1 month (& 周六 (! 法定工作日) (! 法定假日)))
 *   → 每月第 1 个周六，同时满足 不满足规则集「法定工作日」，且 不满足规则集「法定假日」
 */
export function describeAst(node: Ast): string {
  return sayChild(node);
}
