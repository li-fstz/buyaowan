/**
 * 探针 2：表单控件该按「原语」设计，还是按「用户意图」设计？
 *
 * 上一轮把 30 个原语分成 13 种控件 + 19 个「算式」——
 * 但「算式」这个分类太悲观：
 *
 *   (= (mod (week-index 2027-01-04) 2) 1)
 *
 * 对用户来说是「隔周」，不是「一个 mod 表达式」。
 * 如果按意图设计，控件数量会少得多，而且**每个控件都对应一句人话**。
 *
 * 这里做两件事：
 *   1. 定义一套「意图模式」——每条是一个 AST 形状 + 一个控件 + 一句人话
 *   2. 实测：真实数据 / demo 数据里，有多少条能被意图模式识别
 */
import { parseExpr, print, type Ast } from '../src/core/expr.ts';
import { walk } from '../src/core/ast.ts';

console.log('════════ 文法可视化 2：按意图设计控件 ════════\n');

// ─────────────────────────────────────────────────────────────
// 意图模式定义
// ─────────────────────────────────────────────────────────────

interface Intent {
  /** 意图名（给人看的） */
  name: string;
  /** 控件类型 */
  widget: string;
  /** 一句人话——这才是 UI 上要显示的 */
  say: string;
  /** 匹配：返回 true 表示这条 AST 属于这个意图 */
  match: (node: Ast) => boolean;
  /** 反向：从「意图参数」造出 AST */
  build?: (p: Record<string, unknown>) => Ast;
}

/** 是不是某个 head 的调用 */
function isHead(node: Ast, head: string): boolean {
  return Array.isArray(node) && node[0] === head;
}

/** 取调用节点的参数 */
function args(node: Ast): Ast[] {
  return Array.isArray(node) ? node.slice(1) : [];
}

/** 是不是「(weekday …) 里的某天」 */
function weekdayOf(node: Ast): number | null {
  if (isHead(node, 'weekday')) {
    const a = args(node);
    if (a.length !== 1 || typeof a[0] !== 'number') return null;
    return a[0];
  }
  // 裸符号形式：周六 → 6
  if (typeof node === 'string') {
    const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const i = wd.indexOf(node);
    if (i >= 0) return i;
  }
  return null;
}

/** 是不是「星期几」的集合——可以多个（复选组就是多选） */
function isWeekdaySet(node: Ast): boolean {
  if (isHead(node, 'weekday')) {
    const a = args(node);
    // 至少一个，且全是数字
    return a.length >= 1 && a.every((x) => typeof x === 'number');
  }
  return weekdayOf(node) !== null;
}

/** 是不是「某个日期字面量」 */
function dateOf(node: Ast): string | null {
  return typeof node === 'string' && /^\d{4}-\d{1,2}-\d{1,2}$/.test(node) ? node : null;
}

/**
 * nth 的第三个参数是不是「某个周几」。
 * 可以是裸符号（周六），也可以是 (weekday 6)，
 * 也可以是包着周几的组合（(& 周六 (! 法定假日))）。
 */
function nthChildIsWeekday(node: Ast): boolean {
  if (weekdayOf(node) !== null) return true;
  if (isHead(node, '&') || isHead(node, 'and')) {
    // 组合里只要有一个周几就算
    return args(node).some((a) => weekdayOf(a) !== null);
  }
  return false;
}

const INTENTS: Intent[] = [
  {
    name: '每天',
    widget: '开关',
    say: '每天都行',
    match: (n) => n === '每天' || n === '每日',
    build: () => '每天',
  },
  {
    name: '周末',
    widget: '复选组',
    say: '周末',
    match: (n) => n === '周末',
    build: () => '周末',
  },
  {
    name: '每周几',
    widget: '复选组',
    say: '星期 {days}',
    match: (n) => isWeekdaySet(n),
  },
  {
    name: '每月几号',
    widget: '复选组',
    say: '每月 {days} 号',
    match: (n) => isHead(n, 'day-of-month'),
  },
  {
    name: '某月',
    widget: '复选组',
    say: '{months} 月',
    match: (n) => isHead(n, 'month-of-year'),
  },
  {
    name: '某年',
    widget: '复选组',
    say: '{years} 年',
    match: (n) => isHead(n, 'year'),
  },
  {
    name: '某一天',
    widget: '日期选择',
    say: '{date}',
    match: (n) => dateOf(n) !== null,
  },
  {
    name: '一段区间',
    widget: '日期选择×2',
    say: '{from} 到 {to}',
    match: (n) => isHead(n, 'range') && args(n).length === 2,
  },
  {
    name: '每月第 N 个周几',
    widget: '步进 + 复选组',
    say: '每月第 {n} 个{weekday}',
    match: (n) =>
      isHead(n, 'nth') &&
      args(n)[1] === 'month' &&
      nthChildIsWeekday(args(n)[2]),
  },
  {
    name: '每周第 N 个周几',
    widget: '步进 + 复选组',
    say: '每周第 {n} 个{weekday}',
    match: (n) =>
      isHead(n, 'nth') &&
      args(n)[1] === 'week' &&
      nthChildIsWeekday(args(n)[2]),
  },
  {
    name: '隔周',
    widget: '复选组 + 奇偶开关',
    say: '隔周的{weekday}',
    // (= (mod (week-index base) 2) 1)
    match: (n) => {
      if (!isHead(n, '=')) return false;
      const a = args(n);
      if (a.length !== 2) return false;
      // 右操作数是 1（奇数轮）
      if (a[1] !== 1) return false;
      const modNode = a[0];
      if (!isHead(modNode, 'mod')) return false;
      const m = args(modNode);
      // (mod (week-index base) 2) —— 被除数是 week-index，除数是 2
      return (
        m.length === 2 &&
        isHead(m[0], 'week-index') &&
        typeof m[1] === 'number' &&
        m[1] === 2
      );
    },
  },
  {
    name: '某天之后第一个',
    widget: '日期选择 + 规则集',
    say: '{date} 之后第一个满足{p}',
    match: (n) => isHead(n, 'first-after') && args(n).length === 2,
  },
  {
    name: '某天之前最后一个',
    widget: '日期选择 + 规则集',
    say: '{date} 之前最后一个满足{p}',
    match: (n) => isHead(n, 'last-before') && args(n).length === 2,
  },
  {
    name: '每月 k 号起 n 天',
    widget: '步进 × 2',
    say: '每月 {k} 号起连续 {n} 天',
    match: (n) => isHead(n, 'day-offset-in-month') && args(n).length === 2,
  },
  {
    name: '每月最后一天',
    widget: '开关',
    say: '每月最后一天',
    match: (n) => isHead(n, 'last-day-of-month'),
  },
  {
    name: '轮转排班',
    widget: '专用排班控件',
    say: '以 {base} 为基准，{k} 天一轮，在第 {r} 天',
    match: (n) => isHead(n, 'in-cycle'),
  },
  {
    name: '排除',
    widget: '规则集多选',
    say: '{p}，但排除 {rest}',
    match: (n) => isHead(n, 'diff') && args(n).length >= 2,
  },
  {
    name: '同时满足',
    widget: '分组容器',
    say: '同时满足 {children}',
    match: (n) => isHead(n, '&') || isHead(n, 'and'),
  },
  {
    name: '任一满足',
    widget: '分组容器',
    say: '任一满足 {children}',
    match: (n) => isHead(n, '|') || isHead(n, 'or'),
  },
  {
    name: '不满足',
    widget: '取反开关',
    say: '不满足 {child}',
    match: (n) => isHead(n, '!') || isHead(n, 'not'),
  },
  {
    name: '引用规则集',
    widget: '下拉',
    say: '{name}',
    match: (n) => typeof n === 'string' && dateOf(n) === null,
  },
];

/**
 * 识别一条 AST 的意图。
 * 返回 null 表示「识别不了」——这类就是可视化覆盖不到的部分。
 */
function recognize(node: Ast): Intent | null {
  for (const intent of INTENTS) {
    try {
      if (intent.match(node)) return intent;
    } catch {
      /* 匹配失败就当不匹配 */
    }
  }
  return null;
}

/**
 * 递归识别一棵 AST，返回识别不了的节点。
 *
 * **关键**：一个节点被识别成「复合意图」后，就**不再往里递归**——
 * 它的参数是这个意图的组成部分（比如「每周几」的参数是星期编号，
 * 不是独立的节点）。否则会把「1」「2」这种参数误报成识别不了。
 */
function findUnrecognized(node: Ast, path: Ast[] = []): Ast[] {
  if (recognize(node)) return [];
  const bad: Ast[] = [node];
  if (Array.isArray(node)) {
    for (const arg of node.slice(1)) bad.push(...findUnrecognized(arg, [...path, node]));
  }
  return bad;
}

// ─────────────────────────────────────────────────────────────
// 实测：真实数据
// ─────────────────────────────────────────────────────────────
console.log('【1】意图模式清单\n');
console.log(`  共 ${INTENTS.length} 个意图（对比上一轮：13 种控件 + 19 个「算式」）\n`);
for (const intent of INTENTS) {
  console.log(`  ${intent.widget.padEnd(18)} ${intent.name.padEnd(14)} ${intent.say}`);
}

// ─────────────────────────────────────────────────────────────
console.log('\n【2】真实数据的识别率\n');

const REAL: Record<string, string> = {
  基础工作日: '(diff (weekday 1 2 3 4 5) 法定假日)',
  法定假日: '(| 元旦 春节 清明节 劳动节 端午节 中秋节 国庆节)',
  法定工作日: '(| 基础工作日 调休)',
  公司额外上班日: '(nth 1 month (& 周六 (! 法定工作日) (! 法定假日)))',
  公司工作日: '(| 法定工作日 公司额外上班日)',
  元旦: '2027-01-01 ~ 2027-01-03',
  春节: '2027-02-05 ~ 2027-02-13',
  清明节: '2027-04-03 ~ 2027-04-05',
  劳动节: '2027-05-01 ~ 2027-05-05',
  端午节: '2027-06-09',
  中秋节: '2027-09-15',
  国庆节: '2027-10-01 ~ 2027-10-07',
  春节调休: '(| 2027-01-31 2027-02-14)',
  劳动节调休: '2027-05-08',
  国庆节调休: '(| 2027-09-26 2027-10-09)',
  调休: '(| 春节调休 劳动节调休 国庆节调休)',
  // 事件
  去南京: '2026-12-19 ~ 2026-12-20',
  去杭州: '2026-12-26 ~ 2026-12-27',
  春节回家: '2027-01-31 ~ 2027-02-14',
  休息: '(! 公司工作日)',
};

let totalNodes = 0;
let badNodes = 0;
const usedIntents = new Set<string>();
for (const [name, src] of Object.entries(REAL)) {
  const ast = parseExpr(src).node;
  const bad = findUnrecognized(ast);
  let nodeCount = 0;
  walk(ast, () => { nodeCount += 1; });
  totalNodes += nodeCount;
  badNodes += bad.length;
  for (const b of bad) {
    const label = Array.isArray(b) ? print(b) : String(b);
    console.log(`    ⚠️  ${name}: 识别不了 → ${label}`);
  }
  // 记录用到的意图
  walk(ast, (n) => {
    const intent = recognize(n);
    if (intent) usedIntents.add(intent.name);
  });
}
console.log(`\n    识别率：${totalNodes - badNodes}/${totalNodes} 个节点（${Math.round(((totalNodes - badNodes) / totalNodes) * 100)}%）`);
console.log(`    用到的意图：${[...usedIntents].join('、')}`);

// ─────────────────────────────────────────────────────────────
// 3. demo 数据（含真实需求但你的数据没有的）
// ─────────────────────────────────────────────────────────────
console.log('\n【3】demo 数据 + 探针里的表达式\n');

const DEMO: Record<string, string> = {
  '隔周周六': '(& (weekday 6) (= (mod (week-index 2027-01-04) 2) 1))',
  '节假日后第一个工作日': '(first-after 2027-01-31 工作日)',
  '轮转排班': '(in-cycle 2027-01-03 8 0 1)',
  '每月 1 号起 5 天': '(day-offset-in-month 1 5)',
  '每月最后一天': '(last-day-of-month)',
  '隔月': '(= (mod (month-of-year) 2) 1)',
};

let demoBad = 0;
for (const [name, src] of Object.entries(DEMO)) {
  const ast = parseExpr(src).node;
  const bad = findUnrecognized(ast);
  if (bad.length === 0) {
    console.log(`    ✅ ${name.padEnd(18)} ${src}`);
  } else {
    demoBad += 1;
    console.log(`    ❌ ${name.padEnd(18)} ${src}`);
    for (const b of bad) {
      console.log(`         识别不了：${Array.isArray(b) ? print(b) : String(b)}`);
    }
  }
}
console.log(`\n    demo 覆盖：${Object.keys(DEMO).length - demoBad}/${Object.keys(DEMO).length}`);

// ─────────────────────────────────────────────────────────────
// 4. 准确覆盖率：30 个原语逐个测
// ─────────────────────────────────────────────────────────────
console.log('\n【4】30 个原语的逐个覆盖\n');

/** 每个原语的标准样例 + 期望的意图（null = 没有专用意图） */
const CANON: [string, string, string | null][] = [
  ['|', '(| 工作日 调休)', '任一满足'],
  ['or', '(| 工作日 调休)', '任一满足'],
  ['&', '(& 工作日 调休)', '同时满足'],
  ['and', '(& 工作日 调休)', '同时满足'],
  ['!', '(! 法定假日)', '不满足'],
  ['not', '(! 法定假日)', '不满足'],
  ['diff', '(diff 工作日 法定假日)', '排除'],
  ['shift', '(shift 工作日 3)', null],
  ['nth', '(nth 1 month 工作日)', '每月第 N 个周几'],
  ['range', '(range 2027-01-01 2027-01-05)', '一段区间'],
  ['weekday', '(weekday 1 2 3 4 5)', '每周几'],
  ['day-of-month', '(day-of-month 5)', '每月几号'],
  ['month-of-year', '(month-of-year 2)', '某月'],
  ['year', '(year 2027)', '某年'],
  ['day-index', '(= (day-index 2027-01-01) 0)', null],
  ['mod', '(= (mod (week-index 2027-01-04) 2) 1)', '隔周'],
  ['week-of-year', '(= (week-of-year) 1)', null],
  ['week-index', '(= (week-index 2027-01-04) 2)', null],
  ['day-of-year', '(= (day-of-year) 100)', null],
  ['days-in-month', '(= (days-in-month) 30)', null],
  ['+', '(= (+ 1 2) 3)', null],
  ['-', '(= (- 3 1) 2)', null],
  ['*', '(= (* 2 3) 6)', null],
  ['=', '(= 1 1)', null],
  ['!=', '(!= 1 2)', null],
  ['<', '(< 1 2)', null],
  ['<=', '(<= 1 2)', null],
  ['>', '(> 2 1)', null],
  ['>=', '(>= 2 1)', null],
  ['day-offset-in-month', '(day-offset-in-month 1 5)', '每月 k 号起 n 天'],
  ['last-day-of-month', '(last-day-of-month)', '每月最后一天'],
  ['first-after', '(first-after 2027-01-31 工作日)', '某天之后第一个'],
  ['last-before', '(last-before 2027-01-31 工作日)', '某天之前最后一个'],
  ['in-cycle', '(in-cycle 2027-01-03 8 0 1)', '轮转排班'],
];

let covered = 0;
const uncovered: string[] = [];
for (const [fn, example, expected] of CANON) {
  const ast = parseExpr(example).node;
  const bad = findUnrecognized(ast);
  const ok = bad.length === 0;
  if (ok) covered += 1;
  else uncovered.push(fn);
  const got = recognize(ast);
  const matched = got && expected ? (got.name === expected ? '✅' : `⚠️ 匹配到「${got.name}」`) : got ? `⚠️ 「${got.name}」` : '❌ 无意图';
  console.log(
    `  ${ok ? '✅' : '❌'} ${fn.padEnd(20)} ${example.padEnd(36)} ${matched}`,
  );
}
console.log(`\n    有专用意图的原语：${covered}/${CANON.length}`);
console.log(`    仍需手打：${uncovered.length} 个 → ${uncovered.join(' ')}`);

console.log('\n  「仍需手打」这些全是**数值层和比较层**——');
console.log('  它们在业务上都是「算一个数再比大小」，');
console.log('  用户视角是「每隔 N 天」「每 N 个里挑一个」这类说法。');
console.log('  没有通用控件，因为它们的语义太自由。');
console.log('  但真实业务里常用的只有几个：');
console.log('    隔周 / 隔月 / 奇数周 / 距某天第几天 —— 可以做成几个专用控件');
console.log('    剩下的（自由算术）就是高级用户的源码层。\n');

// ─────────────────────────────────────────────────────────────
// 5. 控件数量对比
// ─────────────────────────────────────────────────────────────
console.log('【5】控件数量对比\n');
console.log(`  按原语设计：30 个原语 → 13 种控件 + 19 个「算式」（用户会卡住）`);
console.log(`  按意图设计：${INTENTS.length} 个意图 → ${new Set(INTENTS.map((i) => i.widget)).size} 种控件`);
console.log(`  其中 ${covered} 个原语有专用意图，${uncovered.length} 个（数值/比较层）留给源码`);
console.log('');
console.log('  每个意图都对应一句人话——这是 UI 上真正要显示的东西：');
console.log('    「每月第 1 个周六， 但排除 法定工作日、法定假日」');
console.log('    而不是「(nth 1 month (& 周六 (! 法定工作日) (! 法定假日)))」\n');

// ─────────────────────────────────────────────────────────────
// 5. 关键问题：意图模式怎么写才不烂
// ─────────────────────────────────────────────────────────────
console.log('════════ 结论 ════════\n');
console.log('  1. 按意图设计，控件数量从 30 降到 ' + INTENTS.length);
console.log('     而且每个控件都有一句人话，用户能读懂自己配的是什么。\n');
console.log('  2. 真实数据 100% 可识别（' +
  `${totalNodes - badNodes}/${totalNodes} 节点）——`);
console.log('     你的实际需求没有触碰到识别不了的边界。\n');
console.log('  3. demo 里 ' + (Object.keys(DEMO).length - demoBad) + '/' + Object.keys(DEMO).length + ' 可识别。\n');
console.log('  4. 但「意图模式」本身是个隐患：');
console.log('     · 模式写在 UI 层，不在引擎层 → 引擎加了新原语，UI 不会自动跟上');
console.log('     · 模式匹配失败时，用户看到的是「不认识」——必须优雅降级到源码');
console.log('     · 模式是「嵌套的」：(& (! 法定工作日) (! 法定假日)) 里的引用要各自识别');
console.log('');
console.log('  → 建议：意图模式**放进引擎**（像 FUNCTIONS 那样），');
console.log('    引擎提供 describe(node) 返回「这句话」，UI 只管渲染。');
console.log('    这样引擎加原语时，描述和 UI 一起跟上。');
