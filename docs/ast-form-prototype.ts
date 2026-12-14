/**
 * 验证「可视化编辑层」的技术可行性：
 * 演示 S-表达式 ↔ 结构化表单描述 的双向转换。
 *
 * 这不是产品代码，是可行性验证：证明 engine 的 AST 足以支撑
 * 一个不暴露语法的可视化编辑器，且引擎一行不用改。
 */
import { read, print } from '../src/core/expr.ts';

type Ast = string | number | Ast[];

/** 表单描述：把 AST 渲染成 UI 能画的控件树 */
type FormNode =
  | { kind: 'weekdays'; days: number[] }
  | { kind: 'dayOfMonth'; days: number[] }
  | { kind: 'monthOfYear'; months: number[] }
  | { kind: 'year'; years: number[] }
  | { kind: 'everyDay' }
  | { kind: 'dateRange'; from: string; to: string }
  | { kind: 'nth'; n: number; unit: string; child: FormNode }
  | { kind: 'and'; children: FormNode[] }
  | { kind: 'or'; children: FormNode[] }
  | { kind: 'not'; child: FormNode }
  | { kind: 'diff'; first: FormNode; rest: FormNode[] }
  | { kind: 'shift'; child: FormNode; days: number }
  | { kind: 'ref'; name: string };

/** AST → 表单 */
function toForm(node: Ast): FormNode {
  if (typeof node === 'string') {
    if (node === '每天' || node === '每日') return { kind: 'everyDay' };
    if (node === '周末') return { kind: 'weekdays', days: [6, 0] };
    const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const i = wd.indexOf(node);
    if (i >= 0) return { kind: 'weekdays', days: [i] };
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(node)) return { kind: 'dateRange', from: node, to: node };
    return { kind: 'ref', name: node };
  }
  if (typeof node === 'number') return { kind: 'ref', name: String(node) };
  const [head, ...args] = node;
  if (typeof head !== 'string') return { kind: 'ref', name: '?' };

  switch (head) {
    case '|':
    case 'or':
      return { kind: 'or', children: args.map(toForm) };
    case '&':
    case 'and':
      return { kind: 'and', children: args.map(toForm) };
    case '!':
    case 'not':
      return { kind: 'not', child: toForm(args[0]) };
    case 'diff':
      return { kind: 'diff', first: toForm(args[0]), rest: args.slice(1).map(toForm) };
    case 'shift':
      return { kind: 'shift', child: toForm(args[0]), days: Number(args[1]) };
    case 'nth':
      return { kind: 'nth', n: Number(args[0]), unit: String(args[1]), child: toForm(args[2]) };
    case 'range':
      return { kind: 'dateRange', from: String(args[0]), to: String(args[1]) };
    case 'weekday':
      return { kind: 'weekdays', days: args.map(Number) };
    case 'day-of-month':
      return { kind: 'dayOfMonth', days: args.map(Number) };
    case 'month-of-year':
      return { kind: 'monthOfYear', months: args.map(Number) };
    case 'year':
      return { kind: 'year', years: args.map(Number) };
    default:
      return { kind: 'ref', name: head };
  }
}

/** 表单 → AST（逆向，验证可编辑后能存回去） */
function fromForm(form: FormNode): Ast {
  switch (form.kind) {
    case 'everyDay':
      return '每天';
    case 'weekdays':
      return ['weekday', ...form.days];
    case 'dayOfMonth':
      return ['day-of-month', ...form.days];
    case 'monthOfYear':
      return ['month-of-year', ...form.months];
    case 'year':
      return ['year', ...form.years];
    case 'dateRange':
      return form.from === form.to ? form.from : ['range', form.from, form.to];
    case 'nth':
      return ['nth', form.n, form.unit, fromForm(form.child)];
    case 'and':
      return ['&', ...form.children.map(fromForm)];
    case 'or':
      return ['|', ...form.children.map(fromForm)];
    case 'not':
      return ['!', fromForm(form.child)];
    case 'diff':
      return ['diff', fromForm(form.first), ...form.rest.map(fromForm)];
    case 'shift':
      return ['shift', fromForm(form.child), form.days];
    case 'ref':
      return form.name;
  }
}

/** 表单 → 人类可读的界面文案（这才是用户看到的） */
function describe(form: FormNode): string {
  const WD = ['日', '一', '二', '三', '四', '五', '六'];
  switch (form.kind) {
    case 'everyDay':
      return '每天';
    case 'weekdays':
      return `周${form.days.map((d) => WD[d]).join('、')}`;
    case 'dayOfMonth':
      return `每月 ${form.days.join('、')} 号`;
    case 'monthOfYear':
      return `${form.months.join('、')} 月`;
    case 'year':
      return `${form.years.join('、')} 年`;
    case 'dateRange':
      return form.from === form.to ? form.from : `${form.from} 到 ${form.to}`;
    case 'nth':
      return `每${form.unit === 'month' ? '月' : form.unit === 'year' ? '年' : '周'}第 ${form.n} 个（${describe(form.child)}）`;
    case 'and':
      return form.children.map(describe).join(' 且 ');
    case 'or':
      return form.children.map(describe).join(' 或 ');
    case 'not':
      return `不是（${describe(form.child)}）`;
    case 'diff':
      return `${describe(form.first)} 排除 ${form.rest.map(describe).join('、')}`;
    case 'shift':
      return `${describe(form.child)} 前后偏移 ${form.days} 天`;
    case 'ref':
      return `规则集「${form.name}」`;
  }
}

// ── 验证 ──
const CASES = [
  '(weekday 6 0)',
  '2027-01-31 ~ 2027-02-15',
  '(nth 1 month 周六)',
  '(diff (weekday 1 2 3 4 5) 法定假日)',
  '(| 基础工作日 调休上班日)',
  '(nth 1 month (& 周六 (! 工作日) (! 法定假日)))',
  '每天',
];

console.log('══════ S-表达式 → 表单 → 界面文案 → 表单 → S-表达式 ══════\n');
let allOk = true;
for (const src of CASES) {
  const ast = read(src);
  const form = toForm(ast);
  const back = print(fromForm(form));
  const same = back === print(ast);
  if (!same) allOk = false;
  console.log(`源码   ${src}`);
  console.log(`界面   ${describe(form)}`);
  console.log(`回写   ${back}   ${same ? '✅ 一致' : '⚠ 与规范化后的 AST 不同'}`);
  console.log();
}
console.log(allOk ? '✅ 全部可无损往返（规范化后的形式）' : '⚠ 有差异');
