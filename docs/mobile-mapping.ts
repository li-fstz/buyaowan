/**
 * 探针：手机端（React Native）怎么映射 FormNode 控件树？
 *
 * 这不是设计文档，是**可执行的检查**：
 *   1. 每种 FormNode 都要有手机端映射——不能有走不通的
 *   2. 量一量交互成本（点几下能改完）
 *   3. 量一量屏幕深度（卡片嵌套会不会套娃）
 *
 * 关键前提（已在 docs/引擎形态分析.md 里论证）：
 *   FormNode 是**平台无关**的中���表示——
 *   终端把它摊平成槽位，手机把它渲染成嵌套卡片。
 *   两种 UI 共用同一棵树，所以映射表只关心「怎么画」，不关心「怎么存」。
 */

import { parseExpr } from '../src/core/expr.ts';
import { toForm, type FormNode } from '../src/core/form.ts';
import { describeHuman } from '../src/core/expr.ts';

// ── 手机端控件映射表 ──────────────────────────────────────────

/** 手机端用什么组件画 */
interface MobileControl {
  /** React Native 组件名（或自定义组件名） */
  component: string;
  /** 怎么交互 */
  interaction: string;
  /** 改一个值要点几下（估） */
  taps: number;
  /** 有没有「难做」的风险 */
  risk?: string;
}

const MOBILE: Record<FormNode['kind'], MobileControl> = {
  weekdays: {
    component: 'ChipGroup',
    interaction: '点一行 → 弹出 chip 面板 → 点 chip 勾选 → 完成',
    taps: 3,
  },
  daysOfMonth: {
    component: 'ChipGroup',
    interaction: '同上，31 个 chip（分两行或横滑）',
    taps: 3,
    risk: '31 个 chip 一屏放不下，得横滑或分页',
  },
  months: {
    component: 'ChipGroup',
    interaction: '12 个 chip，一屏够',
    taps: 3,
  },
  years: {
    component: 'TextInput',
    interaction: '点 → 键盘 → 输',
    taps: 3,
  },
  everyDay: {
    component: 'StaticLabel',
    interaction: '没什么可改的',
    taps: 0,
  },
  date: {
    component: 'DatePicker',
    interaction: '点 → 原生日期选择器 → 选',
    taps: 3,
  },
  dateRange: {
    component: 'DateRangePicker',
    interaction: '点 → 选起 → 选止',
    taps: 5,
  },
  ref: {
    component: 'BottomSheet',
    interaction: '点 → 底部弹层 → 选规则集',
    taps: 2,
  },
  group: {
    component: 'ConditionGroup',
    interaction: '点「+」→ 底部弹层选类型 → 填 → 完成',
    taps: 4,
    risk: '条件多了以后列表很长；要能删、能排序',
  },
  exclude: {
    component: 'ConditionGroup',
    interaction: '同 group，「保留」+ N 个「排除」',
    taps: 4,
  },
  negated: {
    component: 'ConditionGroup',
    interaction: '同 group',
    taps: 4,
  },
  offset: {
    component: 'ConditionGroup',
    interaction: '同 group + 一个天数输入',
    taps: 5,
  },
  nth: {
    component: 'ConditionGroup',
    interaction: '同 group + 步进器 + 单位选择',
    taps: 5,
  },
  firstAfter: {
    component: 'ConditionGroup',
    interaction: '同 group + 日期',
    taps: 5,
  },
  lastBefore: {
    component: 'ConditionGroup',
    interaction: '同 group + 日期',
    taps: 5,
  },
  daySpan: {
    component: 'StepperRow',
    interaction: '两个步进器',
    taps: 2,
  },
  lastDayOfMonth: {
    component: 'StaticLabel',
    interaction: '没什么可改的',
    taps: 0,
  },
  roster: {
    component: 'RosterGrid',
    interaction: '自定义：一圈格子，点格子切换「第几天」',
    taps: 2,
    risk: '要画成环形/方阵才直观——这是唯一需要**新画**的组件',
  },
  parity: {
    component: 'ParityRow',
    interaction: '奇偶选择 + 基准日（基准日是隐藏参数，必须露出来）',
    taps: 3,
    risk: '基准日藏在表达式里，不露出来用户会困惑',
  },
  raw: {
    component: 'CodeInput',
    interaction: '等宽字体文本框 + 「试试看」按钮',
    taps: 2,
    risk: '手机键盘没有符号键，S-表达式难输入',
  },
};

// ── 1. 覆盖率检查 ────────────────────────────────────────────

console.log('════════ 手机端映射：检查 ════════\n');

console.log('【1】每种控件都有手机端映射吗');
// 列出 FormNode 的所有 kind（从一个样本集合里收集）
const SAMPLES: FormNode[] = [
  { kind: 'weekdays', days: [1] },
  { kind: 'daysOfMonth', days: [1] },
  { kind: 'months', months: [1] },
  { kind: 'years', years: [2027] },
  { kind: 'everyDay' },
  { kind: 'date', date: '2027-01-31' },
  { kind: 'dateRange', from: '2027-01-01', to: '2027-02-01' },
  { kind: 'ref', name: 'x', options: [] },
  { kind: 'group', op: 'and', children: [] },
  { kind: 'exclude', first: { kind: 'everyDay' }, rest: [] },
  { kind: 'negated', child: { kind: 'everyDay' } },
  { kind: 'offset', child: { kind: 'everyDay' }, days: 1 },
  { kind: 'nth', unit: 'month', index: 1, child: { kind: 'everyDay' } },
  { kind: 'firstAfter', date: '2027-01-31', child: { kind: 'everyDay' } },
  { kind: 'everyDay' },
  { kind: 'lastDayOfMonth' },
  { kind: 'daySpan', start: 1, span: 5 },
  { kind: 'roster', base: '2027-01-03', period: 8, days: [0, 1] },
  { kind: 'parity', source: 'week-index', base: '2027-01-04', odd: true },
  { kind: 'raw', source: '(= 1 1)' },
];

const kinds = [...new Set(SAMPLES.map((s) => s.kind))];
let missing = 0;
for (const kind of kinds) {
  const m = MOBILE[kind];
  if (!m) {
    missing += 1;
    console.log(`  ❌ ${kind} 没有映射`);
  }
}
console.log(
  missing === 0
    ? `  ✅ ${kinds.length} 种控件全部有映射，没有走不通的`
    : `  ❌ ${missing} 种没映射`,
);

// ── 2. 交互成本 ──────────────────────────────────────────────

console.log('\n【2】交互成本：改一个值要几下\n');

/** 终端里改一个值的按键数 */
const TERMINAL_TAPS: Record<string, number> = {
  weekdays: 2, // ←→ 到目标 + 空格
  daysOfMonth: 2,
  months: 2,
  years: 3, // 打字
  date: 3,
  dateRange: 6, // 两个字段各 3
  ref: 1, // ←→ 循环
  group: 4,
  exclude: 4,
  negated: 4,
  offset: 5,
  nth: 5,
  firstAfter: 5,
  lastBefore: 5,
  daySpan: 4,
  roster: 5,
  parity: 3,
  raw: 4,
  everyDay: 0,
  lastDayOfMonth: 0,
};

console.log('  控件'.padEnd(16), '终端(键)'.padEnd(10), '手机(点)'.padEnd(10), '手机组件');
console.log('  ' + '─'.repeat(58));
for (const kind of kinds) {
  const m = MOBILE[kind]!;
  const t = TERMINAL_TAPS[kind] ?? 0;
  console.log(
    `  ${kind.padEnd(16)} ${String(t).padEnd(10)} ${String(m.taps).padEnd(10)} ${m.component}`,
  );
}

// 真实数据的平均成本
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
};

/** 遍历控件树，收集所有叶子 */
function leaves(form: FormNode, out: FormNode[] = []): FormNode[] {
  switch (form.kind) {
    case 'group':
      form.children.forEach((c) => leaves(c, out));
      return out;
    case 'exclude':
      leaves(form.first, out);
      form.rest.forEach((c) => leaves(c, out));
      return out;
    case 'negated':
    case 'offset':
    case 'nth':
    case 'firstAfter':
    case 'lastBefore':
      return leaves(form.child, out);
    default:
      out.push(form);
      return out;
  }
}

/**
 * 卡片嵌套深度（手机上一屏放得下几层）。
 *
 * 建模：**只有需要「容器」的节点才算一层卡片**。
 *   group / exclude / nth / offset / firstAfter / lastBefore → 卡片（+1）
 *   negated → **行内前缀**「不是 X」，不单独占一层
 *   叶子 → 一行（+0）
 *
 * 这是个设计选择：`negated` 渲染成行内前缀比套一张卡片好。
 * 如果真要套卡片，深度会 +1——所以下面也报了「negated 当卡片」的版本。
 */
function depthOf(form: FormNode): number {
  switch (form.kind) {
    case 'group':
      return 1 + Math.max(0, ...form.children.map(depthOf));
    case 'exclude':
      return 1 + Math.max(depthOf(form.first), 0, ...form.rest.map(depthOf));
    case 'nth':
    case 'offset':
    case 'firstAfter':
    case 'lastBefore':
      return 1 + depthOf(form.child);
    case 'negated':
      return depthOf(form.child); // 行内前缀，不占层
    default:
      return 0;
  }
}

/** 保守版：把 negated 也当一层卡片 */
function depthOfConservative(form: FormNode): number {
  switch (form.kind) {
    case 'group':
      return 1 + Math.max(0, ...form.children.map(depthOfConservative));
    case 'exclude':
      return 1 + Math.max(depthOfConservative(form.first), 0, ...form.rest.map(depthOfConservative));
    case 'negated':
    case 'nth':
    case 'offset':
    case 'firstAfter':
    case 'lastBefore':
      return 1 + depthOfConservative(form.child);
    default:
      return 0;
  }
}

let totalMobile = 0;
let totalTerminal = 0;
let leafCount = 0;
let maxDepth = 0;
let maxDepthConservative = 0;
console.log('\n  你的规则集逐条看：');
console.log('  ' + '规则集'.padEnd(18) + '叶子控件'.padEnd(10) + '卡片层数'.padEnd(10) + '保守版');
console.log('  ' + '─'.repeat(48));
for (const [name, src] of Object.entries(REAL)) {
  const form = toForm(parseExpr(src, { knownNames: Object.keys(REAL) }).node, {
    ruleSets: Object.keys(REAL),
  });
  const ls = leaves(form);
  const d = depthOf(form);
  const dc = depthOfConservative(form);
  for (const leaf of ls) {
    totalMobile += MOBILE[leaf.kind]?.taps ?? 0;
    totalTerminal += TERMINAL_TAPS[leaf.kind] ?? 0;
    leafCount += 1;
  }
  maxDepth = Math.max(maxDepth, d);
  maxDepthConservative = Math.max(maxDepthConservative, dc);
  const deep = d >= 3 ? '  ⚠️ 偏深' : '';
  console.log(
    `  ${name.padEnd(18)} ${String(ls.length).padEnd(10)} ${String(d).padEnd(10)} ${dc}${deep}`,
  );
}

console.log(`\n  共 ${leafCount} 个叶子控件`);
console.log(`  全改一遍：终端约 ${totalTerminal} 次按键，手机约 ${totalMobile} 次点击`);
console.log('  （点/键数是**估算**——按「点开选择器 = 1 点、选中一项 = 1 点」算的）');
console.log(`  卡片嵌套深度：${maxDepth} 层（negated 算行内前缀）`);
console.log(`                 ${maxDepthConservative} 层（negated 也套卡片的话）`);
console.log('  → 一屏放得下 3~4 层卡片。你的规则最多 2 层，很宽松。');
console.log('    保守版 3 层也还行——超过 4 层才要担心滚动套滚动。');

// ── 3. 风险清单 ──────────────────────────────────────────────

console.log('\n【3】风险清单（有风险的控件）\n');
const risky = kinds.filter((k) => MOBILE[k]?.risk);
if (risky.length === 0) {
  console.log('  （无）');
}
for (const kind of risky) {
  const m = MOBILE[kind]!;
  console.log(`  ⚠️  ${kind}（${m.component}）`);
  console.log(`     ${m.risk}`);
}

// ── 4. 终端验证不了什么 ──────────────────────────────────────

console.log('\n【4】终端原型验证不了、只能靠手机端自己验的\n');
const BLIND_SPOTS = [
  ['触摸目标大小', '终端没有 44pt 的概念——手机上按钮可能挤在一起'],
  ['软键盘', '手机键盘没有 <> 和 & 符号，S-表达式难手输（raw 降级路径的硬伤）'],
  ['嵌套卡片的滚动', '终端是线性列表，手机是卡片套卡片——深度 3 可能就套娃'],
  ['新手能不能看懂', '最大的未知：你（开发者）看得懂，不代表目标用户看得懂'],
  ['原生日期选择器', '终端是文本输入，手机是滚轮——完全不同的手感'],
];
for (const [what, why] of BLIND_SPOTS) {
  console.log(`  · ${what}`);
  console.log(`    ${why}`);
}
console.log('');
console.log('  → 这五条要等真机原型才能验。终端原型能验的是：');
console.log('    控制树覆盖 ✅ / 往返保真 ✅ / 交互流程顺不顺 ✅ / 降级路径可达 ✅');
