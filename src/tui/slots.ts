/**
 * 控制树 ↔ 可编辑槽位。
 *
 * 终端放不下嵌套的卡片（手机的 UI 层才做那个），
 * 所以这里把 FormNode 树**摊平成一列可编辑的槽位**，
 * 每个槽位记着自己��树里的**路径**——编辑时按路径回写。
 *
 * 这层是纯逻辑（无 React），方便单独测试。
 */

import type { FormNode } from '../core/form.ts';

// ── 槽位 ──────────────────────────────────────────────────────

/** 一个可编辑的字段 */
export type Field =
  /** 复选组（星期、几号、月份） */
  | {
      kind: 'toggle';
      selected: number[];
      options: number[];
      names: string[];
      /** 当前停在第几个选项（空格键切换的就是它） */
      cursor: number;
    }
  /** 文本 */
  | { kind: 'text'; value: string; hint?: string }
  /** 数字 */
  | { kind: 'number'; value: number; min?: number; max?: number; hint?: string }
  /** 单选（下拉） */
  | { kind: 'choice'; value: string; options: string[] };

/** 一个可编辑的槽位（可能含多个字段，比如日期区间有起止两个） */
export interface Slot {
  /** 在 FormNode 树里的路径——每一步是「第几个孩子」 */
  path: number[];
  /** 这一行显示的标签 */
  label: string;
  /** 字段 */
  fields: Field[];
  /** 当前聚焦第几个字段 */
  focus: number;
}

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'];

/** 节点的孩子数 */
export function childCount(form: FormNode): number {
  switch (form.kind) {
    case 'group':
      return form.children.length;
    case 'exclude':
      return 1 + form.rest.length;
    case 'negated':
    case 'offset':
    case 'nth':
    case 'firstAfter':
    case 'lastBefore':
      return 1;
    default:
      return 0;
  }
}

/** 第 i 个孩子 */
export function getChild(form: FormNode, i: number): FormNode {
  switch (form.kind) {
    case 'group':
      return form.children[i]!;
    case 'exclude':
      return i === 0 ? form.first : form.rest[i - 1]!;
    default:
      return (form as { child: FormNode }).child;
  }
}

/** 替换第 i 个孩子 */
export function setChild(form: FormNode, i: number, child: FormNode): FormNode {
  switch (form.kind) {
    case 'group': {
      const children = [...form.children];
      children[i] = child;
      return { ...form, children };
    }
    case 'exclude': {
      if (i === 0) return { ...form, first: child };
      const rest = [...form.rest];
      rest[i - 1] = child;
      return { ...form, rest };
    }
    case 'negated':
    case 'offset':
    case 'nth':
    case 'firstAfter':
    case 'lastBefore':
      return { ...form, child };
    default:
      return form;
  }
}

/**
 * 光标初始停在「第一个被选中的选项」上——
 * 停在未选中的项上会让用户按好几次右键才够得着已选的内容。
 */
function firstSelected(selected: number[], options: number[]): number {
  const idx = options.findIndex((o) => selected.includes(o));
  return idx < 0 ? 0 : idx;
}

/** 这个节点自己是不是可编辑的（叶子） */
function isEditableLeaf(form: FormNode): boolean {
  return childCount(form) === 0;
}

/**
 * 把一个叶子节点变成槽位。
 * 返回 null 表示这个叶子不需要编辑（比如「每天」没有可改的东西）。
 */
function leafToSlot(form: FormNode, path: number[], label: string): Slot | null {
  switch (form.kind) {
    case 'weekdays':
      return {
        path,
        label,
        focus: 0,
        fields: [
          {
            kind: 'toggle',
            selected: [...form.days],
            options: [0, 1, 2, 3, 4, 5, 6],
            names: WEEKDAY_NAMES,
            cursor: firstSelected([...form.days], [0, 1, 2, 3, 4, 5, 6]),
          },
        ],
      };
    case 'daysOfMonth':
      return {
        path,
        label,
        focus: 0,
        fields: [
          {
            kind: 'toggle',
            selected: [...form.days],
            options: Array.from({ length: 31 }, (_, i) => i + 1),
            names: Array.from({ length: 31 }, (_, i) => String(i + 1)),
            cursor: firstSelected([...form.days], Array.from({ length: 31 }, (_, i) => i + 1)),
          },
        ],
      };
    case 'months':
      return {
        path,
        label,
        focus: 0,
        fields: [
          {
            kind: 'toggle',
            selected: [...form.months],
            options: Array.from({ length: 12 }, (_, i) => i + 1),
            names: Array.from({ length: 12 }, (_, i) => `${i + 1}`),
            cursor: firstSelected([...form.months], Array.from({ length: 12 }, (_, i) => i + 1)),
          },
        ],
      };
    case 'years':
      return {
        path,
        label,
        focus: 0,
        fields: [
          { kind: 'text', value: form.years.join(','), hint: '逗号分隔，如 2027,2028' },
        ],
      };
    case 'date':
      return {
        path,
        label,
        focus: 0,
        fields: [{ kind: 'text', value: form.date, hint: '2027-01-31' }],
      };
    case 'dateRange':
      return {
        path,
        label,
        focus: 0,
        fields: [
          { kind: 'text', value: form.from, hint: '起' },
          { kind: 'text', value: form.to, hint: '止' },
        ],
      };
    case 'ref':
      return {
        path,
        label,
        focus: 0,
        fields: [{ kind: 'choice', value: form.name, options: form.options }],
      };
    case 'everyDay':
      return null; // 没什么可改的
    case 'lastDayOfMonth':
      return null;
    case 'daySpan':
      return {
        path,
        label,
        focus: 0,
        fields: [
          { kind: 'number', value: form.start, min: 1, max: 31, hint: '从' },
          { kind: 'number', value: form.span, min: 1, max: 31, hint: '连续' },
        ],
      };
    case 'roster':
      return {
        path,
        label,
        focus: 0,
        fields: [
          { kind: 'text', value: form.base, hint: '基准日' },
          { kind: 'number', value: form.period, min: 1, max: 60, hint: '周期' },
          { kind: 'text', value: form.days.join(','), hint: '第几天' },
        ],
      };
    case 'parity':
      return {
        path,
        label,
        focus: 0,
        fields: [
          { kind: 'text', value: form.base ?? '', hint: '基准日（可空）' },
          { kind: 'choice', value: form.odd ? '奇数轮' : '偶数轮', options: ['奇数轮', '偶数轮'] },
        ],
      };
    case 'raw':
      return {
        path,
        label: '源码',
        focus: 0,
        fields: [{ kind: 'text', value: form.source }],
      };
    default:
      return null;
  }
}

/**
 * 把整棵树摊平成槽位列表。
 *
 * 结构类节点（group / exclude / …）自己不产生槽位——
 * 它们只是把参数摊开。
 */
export function flatten(form: FormNode, path: number[] = [], label = ''): Slot[] {
  if (isEditableLeaf(form)) {
    const slot = leafToSlot(form, path, label || defaultLabel(form));
    return slot ? [slot] : [];
  }
  const out: Slot[] = [];
  const count = childCount(form);
  for (let i = 0; i < count; i += 1) {
    const child = getChild(form, i);
    const childLabel = childLabelFor(form, i);
    out.push(...flatten(child, [...path, i], childLabel));
  }
  return out;
}

/** 组合子给孩子的标签——这是 UI 上显示的措辞 */
function childLabelFor(parent: FormNode, i: number): string {
  switch (parent.kind) {
    case 'group':
      return parent.op === 'and' ? (i === 0 ? '条件' : '且') : i === 0 ? '任一' : '或';
    case 'exclude':
      return i === 0 ? '保留' : '排除';
    case 'negated':
      return '不是';
    case 'offset':
      return '条件';
    case 'nth':
      return '第几个';
    case 'firstAfter':
      return '满足';
    case 'lastBefore':
      return '满足';
    default:
      return '';
  }
}

/** 叶子自己的默认标签 */
function defaultLabel(form: FormNode): string {
  switch (form.kind) {
    case 'weekdays':
      return '星期';
    case 'daysOfMonth':
      return '几号';
    case 'months':
      return '月份';
    case 'years':
      return '年份';
    case 'date':
      return '日期';
    case 'dateRange':
      return '区间';
    case 'ref':
      return '规则集';
    case 'daySpan':
      return '起止';
    case 'roster':
      return '轮转';
    case 'parity':
      return '间隔';
    case 'raw':
      return '源码';
    default:
      return '';
  }
}

/** 把字段的当前值套回节点 */
function fieldToNode(form: FormNode, fields: Field[]): FormNode {
  switch (form.kind) {
    case 'weekdays': {
      const f = fields[0];
      const days = f?.kind === 'toggle' ? [...f.selected].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)) : form.days;
      return { ...form, days };
    }
    case 'daysOfMonth': {
      const f = fields[0];
      const days = f?.kind === 'toggle' ? [...f.selected].sort((a, b) => a - b) : form.days;
      return { ...form, days };
    }
    case 'months': {
      const f = fields[0];
      const months = f?.kind === 'toggle' ? [...f.selected].sort((a, b) => a - b) : form.months;
      return { ...form, months };
    }
    case 'years': {
      const f = fields[0];
      const years = parseNumbers(f?.kind === 'text' ? f.value : '');
      return { ...form, years };
    }
    case 'date': {
      const f = fields[0];
      return { ...form, date: f?.kind === 'text' ? f.value.trim() : form.date };
    }
    case 'dateRange': {
      const from = fields[0]?.kind === 'text' ? fields[0].value.trim() : form.from;
      const to = fields[1]?.kind === 'text' ? fields[1].value.trim() : form.to;
      return { ...form, from, to };
    }
    case 'ref': {
      const f = fields[0];
      return { ...form, name: f?.kind === 'choice' ? f.value : form.name };
    }
    case 'daySpan': {
      const start = fields[0]?.kind === 'number' ? fields[0].value : form.start;
      const span = fields[1]?.kind === 'number' ? fields[1].value : form.span;
      return { ...form, start, span };
    }
    case 'roster': {
      const base = fields[0]?.kind === 'text' ? fields[0].value.trim() : form.base;
      const period = fields[1]?.kind === 'number' ? fields[1].value : form.period;
      const days = parseNumbers(fields[2]?.kind === 'text' ? fields[2].value : '');
      return { ...form, base, period, days };
    }
    case 'parity': {
      const base = fields[0]?.kind === 'text' ? fields[0].value.trim() : (form.base ?? '');
      const odd = fields[1]?.kind === 'choice' ? fields[1].value === '奇数轮' : form.odd;
      return { ...form, base: base === '' ? null : base, odd };
    }
    case 'raw': {
      const f = fields[0];
      return { ...form, source: f?.kind === 'text' ? f.value : form.source };
    }
    default:
      return form;
  }
}

/** 解析「1,2,3」这样的数字列表 */
export function parseNumbers(text: string): number[] {
  return text
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    // 空串要滤掉——Number('') 是 0，会把空输入变成「0」
    .filter((s) => s !== '')
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n));
}

/** 按路径把槽位的字段写回树 */
export function applySlots(form: FormNode, slots: Slot[]): FormNode {
  let current = form;
  for (const slot of slots) {
    current = updateAt(current, slot.path, slot.fields);
  }
  return current;
}

/** 按路径更新一个节点 */
function updateAt(form: FormNode, path: number[], fields: Field[]): FormNode {
  if (path.length === 0) return fieldToNode(form, fields);
  const [i, ...rest] = path;
  const child = getChild(form, i);
  return setChild(form, i, updateAt(child, rest, fields));
}
