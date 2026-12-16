/**
 * 结构编辑：增删条件、改条件类型、调整顺序。
 *
 * 这部分是**手机端才需要**的——
 * 终端是「光标在一列槽位上移动」，只能改叶子；
 * 手机是「点开卡片、加条件、删条件」，要能**改变树的结构**。
 *
 * 纯逻辑（无 React、无平台依赖），所以能单独测。
 * 手机端的 RN 组件只是它的薄包装。
 *
 * 路径约定：跟 slots.ts 一致——每一步是「第几个孩子」。
 * `path` 指向节点本身，`parentOf(path)` 是它的父路径。
 */

import type { FormContext, FormNode } from './form.ts';

// ── 结果类型 ──────────────────────────────────────────────────

export type EditResult =
  | { ok: true; form: FormNode; changed: boolean }
  | { ok: false; error: string };

const fail = (error: string): EditResult => ({ ok: false, error });
const same = (form: FormNode): EditResult => ({ ok: true, form, changed: false });

// ── 路径工具 ──────────────────────────────────────────────────

/** 父路径 */
export function parentOf(path: number[]): number[] {
  return path.slice(0, -1);
}

/** 路径的最后一段（是第几个孩子） */
export function indexOf(path: number[]): number {
  return path[path.length - 1] ?? 0;
}

/** 沿路径找到节点 */
export function nodeAt(form: FormNode, path: number[]): FormNode | null {
  let current = form;
  for (const i of path) {
    const child = childAt(current, i);
    if (!child) return null;
    current = child;
  }
  return current;
}

/** 第 i 个孩子 */
export function childAt(form: FormNode, i: number): FormNode | null {
  switch (form.kind) {
    case 'group':
      return form.children[i] ?? null;
    case 'exclude':
      return i === 0 ? form.first : (form.rest[i - 1] ?? null);
    case 'negated':
    case 'offset':
    case 'nth':
    case 'firstAfter':
    case 'lastBefore':
      return i === 0 ? form.child : null;
    default:
      return null;
  }
}

/** 替换第 i 个孩子 */
export function replaceChild(form: FormNode, i: number, child: FormNode): FormNode {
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

/** 父节点里第 i 个孩子替换掉（路径的最后一段） */
function replaceAt(form: FormNode, path: number[], child: FormNode): FormNode {
  if (path.length === 0) return child;
  const parent = parentOf(path);
  const i = indexOf(path);
  const parentNode = nodeAt(form, parent);
  if (!parentNode) return form;
  const newParent = replaceChild(parentNode, i, child);
  return replaceAt(form, parent, newParent);
}

// ── 能加/能删的容器 ───────────────────────────────────────────

/** 这个节点能往里加孩子吗 */
export function canAdd(form: FormNode): boolean {
  return form.kind === 'group' || form.kind === 'exclude';
}

/** 这个节点的孩子能不能删（最后一个不能删——会空掉） */
export function canRemove(form: FormNode): boolean {
  switch (form.kind) {
    case 'group':
      return form.children.length > 1;
    case 'exclude':
      return form.rest.length > 0;
    default:
      return false;
  }
}

/**
 * 某个位置的条件能不能删。
 *
 * UI 要靠它决定**要不要显示删除按钮**——
 * 显示了却删不掉，比不显示更糟。
 *
 * 规则：
 *   · group：至少留一个
 *   · exclude：「保留」不能删（它是主体）；
 *     排除项也不能删到只剩一个——diff 至少要 2 个参数
 */
export function canRemoveAt(form: FormNode, path: number[]): boolean {
  if (path.length === 0) return false;
  const parent = nodeAt(form, parentOf(path));
  if (!parent) return false;
  switch (parent.kind) {
    case 'group':
      return parent.children.length > 1;
    case 'exclude':
      // 第 0 个是「保留」，永远不能删
      if (indexOf(path) === 0) return false;
      // 删到只剩「保留」就违反 diff 的参数下限了
      return parent.rest.length > 1;
    default:
      return false;
  }
}

// ── 新建条件 ──────────────────────────────────────────────────

/** 能加进容器的条件类型（叶子 + 组合子） */
export type ConditionKind =
  | 'weekdays'
  | 'daysOfMonth'
  | 'months'
  | 'years'
  | 'date'
  | 'dateRange'
  | 'ref'
  | 'daySpan'
  | 'roster'
  | 'parity'
  | 'lastDayOfMonth'
  | 'everyDay'
  | 'group'
  | 'exclude'
  | 'negated';

/** 新建一个默认值的条件 */
export function newCondition(kind: ConditionKind, ctx: FormContext): FormNode {
  switch (kind) {
    case 'weekdays':
      return { kind: 'weekdays', days: [1, 2, 3, 4, 5] };
    case 'daysOfMonth':
      return { kind: 'daysOfMonth', days: [1] };
    case 'months':
      return { kind: 'months', months: [1] };
    case 'years':
      return { kind: 'years', years: [new Date().getUTCFullYear()] };
    case 'date':
      return { kind: 'date', date: '2027-01-01' };
    case 'dateRange':
      return { kind: 'dateRange', from: '2027-01-01', to: '2027-01-07' };
    case 'ref':
      return { kind: 'ref', name: ctx.ruleSets[0] ?? '', options: ctx.ruleSets };
    case 'daySpan':
      return { kind: 'daySpan', start: 1, span: 3 };
    case 'roster':
      return { kind: 'roster', base: '2027-01-03', period: 8, days: [0] };
    case 'parity':
      return { kind: 'parity', source: 'week-index', base: '2027-01-04', odd: true };
    case 'lastDayOfMonth':
      return { kind: 'lastDayOfMonth' };
    case 'everyDay':
      return { kind: 'everyDay' };
    case 'group':
      return { kind: 'group', op: 'and', children: [{ kind: 'everyDay' }] };
    case 'exclude':
      return { kind: 'exclude', first: { kind: 'everyDay' }, rest: [] };
    case 'negated':
      return { kind: 'negated', child: { kind: 'everyDay' } };
  }
}

/** 条件类型的中文名（UI 上显示） */
export const CONDITION_LABELS: Record<ConditionKind, string> = {
  weekdays: '星期几',
  daysOfMonth: '每月几号',
  months: '哪几个月',
  years: '哪几年',
  date: '某一天',
  dateRange: '一段区间',
  ref: '引用规则集',
  daySpan: '每月 k 号起 n 天',
  roster: '轮转排班',
  parity: '隔周 / 隔月',
  lastDayOfMonth: '每月最后一天',
  everyDay: '每天',
  group: '组合（同时/任一）',
  exclude: '排除',
  negated: '不是',
};

// ── 加条件 ────────────────────────────────────────────────────

/**
 * 在容器里加一个条件。
 *
 * @param path 容器自己的路径（空 = 根）
 * @param at   插到第几个（省略 = 末尾）
 */
export function addCondition(
  form: FormNode,
  path: number[],
  kind: ConditionKind,
  ctx: FormContext,
  at?: number,
): EditResult {
  const container = nodeAt(form, path);
  if (!container) return fail('找不到那个位置');
  if (!canAdd(container)) return fail('这里不能加条件');

  const child = newCondition(kind, ctx);

  switch (container.kind) {
    case 'group': {
      const children = [...container.children];
      const index = at === undefined ? children.length : Math.max(0, Math.min(at, children.length));
      children.splice(index, 0, child);
      return { ok: true, form: replaceAt(form, path, { ...container, children }), changed: true };
    }
    case 'exclude': {
      const rest = [...container.rest];
      const index = at === undefined ? rest.length : Math.max(0, Math.min(at, rest.length));
      rest.splice(index, 0, child);
      return { ok: true, form: replaceAt(form, path, { ...container, rest }), changed: true };
    }
    default:
      return fail('这里不能加条件');
  }
}

// ── 删条件 ────────────────────────────────────────────────────

/**
 * 删掉一个条件。
 *
 * **最后一个不能删**——删空了容器就没意义了。
 * （`exclude` 的「保留」那一个也不能删。）
 */
export function removeCondition(form: FormNode, path: number[]): EditResult {
  if (path.length === 0) return fail('根条件不能删');
  const target = nodeAt(form, path);
  if (!target) return fail('找不到那个条件');
  const parent = nodeAt(form, parentOf(path));
  if (!parent) return fail('找不到父节点');

  switch (parent.kind) {
    case 'group': {
      if (parent.children.length <= 1) return fail('至少要留一个条件');
      const children = parent.children.filter((_, i) => i !== indexOf(path));
      return {
        ok: true,
        form: replaceAt(form, parentOf(path), { ...parent, children }),
        changed: true,
      };
    }
    case 'exclude': {
      // 第 0 个是「保留」，不能删
      if (indexOf(path) === 0) return fail('「保留」的条件不能删');
      // 删到只剩「保留」的话，diff 就只有 1 个参数了（引擎要求至少 2 个）
      if (parent.rest.length <= 1) return fail('至少要留一个「排除」的条件');
      const rest = parent.rest.filter((_, i) => i !== indexOf(path) - 1);
      return {
        ok: true,
        form: replaceAt(form, parentOf(path), { ...parent, rest }),
        changed: true,
      };
    }
    default:
      return fail('这里不能删条件');
  }
}

// ── 调顺序 ────────────────────────────────────────────────────

/**
 * 把条件往上/往下挪一位。
 *
 * 只在同一个容器内挪——`exclude` 的「保留」固定在第一位，不动。
 */
export function moveCondition(form: FormNode, path: number[], delta: number): EditResult {
  if (path.length === 0) return fail('根条件不能移动');
  const parent = nodeAt(form, parentOf(path));
  if (!parent) return fail('找不到父节点');
  const from = indexOf(path);
  const to = from + delta;

  switch (parent.kind) {
    case 'group': {
      if (to < 0 || to >= parent.children.length) return same(form);
      const children = [...parent.children];
      const [moved] = children.splice(from, 1);
      children.splice(to, 0, moved!);
      return { ok: true, form: replaceAt(form, parentOf(path), { ...parent, children }), changed: true };
    }
    case 'exclude': {
      // rest 里的是「排除」列表；第 0 个孩子是「保留」，不参与移动
      const listIndex = from - 1;
      const restIndex = listIndex + delta;
      if (listIndex < 0 || restIndex < 0 || restIndex >= parent.rest.length) return same(form);
      const rest = [...parent.rest];
      const [moved] = rest.splice(listIndex, 1);
      rest.splice(restIndex, 0, moved!);
      return { ok: true, form: replaceAt(form, parentOf(path), { ...parent, rest }), changed: true };
    }
    default:
      return same(form);
  }
}

// ── 换条件类型 ────────────────────────────────────────────────

/**
 * 把一个条件换成别的类型。
 *
 * @param keep 尽量保留原值（比如「星期一」→ 「某一天」保留不了，
 *              但「星期一」→「星期几」能保留）
 */
export function changeConditionKind(
  form: FormNode,
  path: number[],
  kind: ConditionKind,
  ctx: FormContext,
): EditResult {
  const target = nodeAt(form, path);
  if (!target) return fail('找不到那个条件');
  if (target.kind === kind) return same(form);

  const fresh = newCondition(kind, ctx);
  // 能保留就保留——少让用户重填
  const merged = carryOver(target, fresh);
  return { ok: true, form: replaceAt(form, path, merged), changed: true };
}

/** 换类型时尽量把原值带过去 */
function carryOver(old: FormNode, fresh: FormNode): FormNode {
  if (old.kind === 'ref' && fresh.kind === 'ref') {
    return { ...fresh, name: old.name };
  }
  if (old.kind === 'date' && fresh.kind === 'date') {
    return fresh;
  }
  return fresh;
}
