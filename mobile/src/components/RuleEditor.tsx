/**
 * RuleEditor：把 FormNode 控件树渲染成手机表单。
 *
 * 结构：
 *   group / exclude  →  一张卡片（卡片里可以再套卡片）
 *   negated          →  行内前缀「不是 X」（不单独占一层）
 *   叶子             →  一行（标签 + 控件）
 *
 * 改结构的操作（加/删/移/换类型）都走 core/form-edit.ts——
 * 那是纯逻辑，在主仓库里测过；这里只是调用。
 */

import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  addCondition,
  canRemoveAt,
  changeConditionKind,
  removeCondition,
  CONDITION_LABELS,
  type ConditionKind,
} from '../../../src/core/form-edit.ts';
import type { FormContext, FormNode } from '../../../src/core/form.ts';
import { fromForm } from '../../../src/core/form.ts';
import { describeAst } from '../../../src/core/describe.ts';

import { BottomSheet } from './BottomSheet.tsx';
import { ChipGroup } from './ChipGroup.tsx';
import { color, font, space, touch } from '../theme.ts';
import { addDays, todayISO, weekdayCN } from '../../../src/core/date.ts';
import { collectDates, parseExpr, print } from '../../../src/core/expr.ts';
import type { RuleContext } from '../../../src/core/expr.ts';

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

export interface RuleEditorProps {
  /** 当前控件树 */
  form: FormNode;
  /** 改了（传回新的树） */
  onChange: (form: FormNode) => void;
  /** 上下文（下拉选项用） */
  ctx: FormContext;
  /** 其它规则的定义——算命中日期要用 */
  definitions: Record<string, string>;
  /** 有没有可撤销的改动 */
  canUndo: boolean;
  /** 撤销 */
  onUndo: () => void;
  /** 删掉整条规则 */
  onDeleteRule: () => void;
}

/** 往前看多少天 */
const PREVIEW_DAYS = 60;

export function RuleEditor({
  form,
  onChange,
  ctx,
  definitions,
  canUndo,
  onUndo,
  onDeleteRule,
}: RuleEditorProps) {
  const [picker, setPicker] = useState<{
    path: number[];
    kind: 'ref' | 'condition';
  } | null>(null);

  const preview = useMemo(() => {
    try {
      return describeAst(fromForm(form, ctx));
    } catch (err) {
      return `（还解析不了：${(err as Error).message}）`;
    }
  }, [form, ctx]);

  /** 命中哪些天——这是用户真正关心的结果 */
  const hits = useMemo(() => {
    try {
      const ast = fromForm(form, ctx);
      const expr = parseExpr(print(ast), { knownNames: ctx.ruleSets });
      const today = todayISO();
      const ruleCtx: RuleContext = {
        ruleSets: definitions,
        today,
        cache: new Map(),
        stack: [],
      };
      const end = addDays(today, PREVIEW_DAYS);
      return collectDates(expr, today, end, ruleCtx);
    } catch {
      return [] as string[];
    }
  }, [form, ctx, definitions]);

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      {/* 结果先说——用户要的是「哪天能买药」，不是控件 */}
      <View style={styles.hitBox}>
        <Text style={styles.hitTitle}>
          接下来 {PREVIEW_DAYS} 天，这条规则管住 {hits.length} 天
        </Text>
        {hits.length > 0 ? (
          <Text style={styles.hitList}>
            {hits
              .slice(0, 12)
              .map((d) => `${d.slice(5)} ${weekdayCN(d)}`)
              .join('  ')}
            {hits.length > 12 ? ' …' : ''}
          </Text>
        ) : (
          <Text style={styles.hitNone}>一天都没有——检查一下条件是不是太严了</Text>
        )}
      </View>

      <NodeView
        form={form}
        root={form}
        path={[]}
        ctx={ctx}
        onChange={onChange}
        onPick={setPicker}
      />

      {/* 操作条：撤销 + 删掉整条 */}
      <View style={styles.actionBar}>
        <Pressable
          onPress={onUndo}
          disabled={!canUndo}
          style={({ pressed }) => [
            styles.actionBtn,
            !canUndo && styles.actionBtnOff,
            pressed && canUndo && styles.rowPressed,
          ]}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canUndo }}
        >
          <Text style={[styles.actionText, !canUndo && styles.actionTextOff]}>
            ↶ 撤销
          </Text>
        </Pressable>
        <Pressable
          onPress={onDeleteRule}
          style={({ pressed }) => [styles.actionBtn, pressed && styles.rowPressed]}
          accessibilityRole="button"
        >
          <Text style={[styles.actionText, styles.actionDanger]}>删掉整条规则</Text>
        </Pressable>
      </View>

      <View style={styles.previewBox}>
        <Text style={styles.previewTitle}>这条规则是</Text>
        <Text style={styles.previewText}>{preview}</Text>
      </View>

      {picker ? (
        <BottomSheet
          visible
          title={picker.kind === 'ref' ? '选一个规则集' : '选条件类型'}
          options={
            picker.kind === 'ref'
              ? ctx.ruleSets.map((name) => ({ label: name }))
              : (Object.keys(CONDITION_LABELS) as ConditionKind[]).map((k) => ({
                  label: CONDITION_LABELS[k],
                }))
          }
          onSelect={(option, i) => {
            if (picker.kind === 'ref') {
              const result = changeConditionKind(form, picker.path, 'ref', ctx);
              if (result.ok) {
                // 换完类型还要把名字改对
                const next = setRefName(result.form, picker.path, option.label);
                onChange(next);
              }
            } else {
              const kinds = Object.keys(CONDITION_LABELS) as ConditionKind[];
              const result = changeConditionKind(form, picker.path, kinds[i]!, ctx);
              if (result.ok) onChange(result.form);
            }
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      ) : null}
    </ScrollView>
  );
}

/** 把某个位置的 ref 名字改成指定值 */
function setRefName(form: FormNode, path: number[], name: string): FormNode {
  if (path.length === 0) {
    return form.kind === 'ref' ? { ...form, name } : form;
  }
  const [i, ...rest] = path;
  const child = childOf(form, i);
  if (!child) return form;
  const newChild = setRefName(child, rest, name);
  return replaceChild(form, i, newChild);
}

function childOf(form: FormNode, i: number): FormNode | null {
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

function replaceChild(form: FormNode, i: number, child: FormNode): FormNode {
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

// ── 节点渲染 ──────────────────────────────────────────────────

interface NodeViewProps {
  form: FormNode;
  /** 根节点——所有路径操作都要用它，不能用局部 form */
  root: FormNode;
  path: number[];
  ctx: FormContext;
  onChange: (form: FormNode) => void;
  onPick: (p: { path: number[]; kind: 'ref' | 'condition' }) => void;
}

function NodeView({ form, root, path, ctx, onChange, onPick }: NodeViewProps) {
  /**
   * 删除按钮——只在真能删的时候才给。
   *
   * 注意：判断和删除都要用 **root**。
   * 局部 form 配全局路径，在深度 1 时碰巧能work，深度 2 就全错了。
   */
  const removeFor = (p: number[]) =>
    canRemoveAt(root, p) ? () => onChange(removeAt(root, p)) : undefined;

  switch (form.kind) {
    case 'group':
      return (
        <Card
          title={form.op === 'and' ? '同时满足' : '任一满足'}
          onAdd={() => {
            const result = addCondition(root, path, 'weekdays', ctx);
            if (result.ok) onChange(result.form);
          }}
        >
          {form.children.map((child, i) => (
            <NodeView
              key={i}
              form={child}
              root={root}
              path={[...path, i]}
              ctx={ctx}
              onChange={onChange}
              onPick={onPick}
            />
          ))}
        </Card>
      );

    case 'exclude':
      return (
        <Card
          title="保留，但排除这些"
          onAdd={() => {
            const result = addCondition(root, path, 'ref', ctx);
            if (result.ok) onChange(result.form);
          }}
        >
          <Text style={styles.keepLabel}>保留</Text>
          <NodeView
            form={form.first}
            root={root}
            path={[...path, 0]}
            ctx={ctx}
            onChange={onChange}
            onPick={onPick}
          />
          {form.rest.map((child, i) => (
            <NodeView
              key={i}
              form={child}
              root={root}
              path={[...path, i + 1]}
              ctx={ctx}
              onChange={onChange}
              onPick={onPick}
            />
          ))}
        </Card>
      );

    case 'negated':
      return (
        <View style={styles.negatedRow}>
          <Text style={styles.negatedPrefix}>不是</Text>
          <View style={styles.negatedBody}>
            <NodeView
              form={form.child}
              root={root}
              path={[...path, 0]}
              ctx={ctx}
              onChange={onChange}
              onPick={onPick}
            />
          </View>
        </View>
      );

    case 'offset':
    case 'nth':
    case 'firstAfter':
    case 'lastBefore':
      return (
        <Card title={cardTitleOf(form)}>
          <NodeView
            form={form.child}
            root={root}
            path={[...path, 0]}
            ctx={ctx}
            onChange={onChange}
            onPick={onPick}
          />
        </Card>
      );

    case 'weekdays':
      return (
        <Row label="星期" onRemove={removeFor(path)}>
          <ChipGroup
            options={WEEKDAY_LABELS}
            selected={form.days}
            onToggle={(i) => {
              const days = new Set(form.days);
              if (days.has(i)) days.delete(i);
              else days.add(i);
              onChange(replaceAtPath(root, path, { ...form, days: [...days].sort() }));
            }}
          />
        </Row>
      );

    case 'months':
      return (
        <Row label="哪几个月" onRemove={removeFor(path)}>
          <ChipGroup
            options={Array.from({ length: 12 }, (_, i) => `${i + 1} 月`)}
            selected={form.months.map((m) => m - 1)}
            onToggle={(i) => {
              const months = new Set(form.months);
              const m = i + 1;
              if (months.has(m)) months.delete(m);
              else months.add(m);
              onChange(replaceAtPath(root, path, { ...form, months: [...months].sort() }));
            }}
          />
        </Row>
      );

    case 'daysOfMonth':
      return (
        <Row label="每月几号" onRemove={removeFor(path)}>
          <ChipGroup
            options={Array.from({ length: 31 }, (_, i) => `${i + 1}`)}
            selected={form.days.map((d) => d - 1)}
            scrollable
            onToggle={(i) => {
              const days = new Set(form.days);
              const d = i + 1;
              if (days.has(d)) days.delete(d);
              else days.add(d);
              onChange(replaceAtPath(root, path, { ...form, days: [...days].sort() }));
            }}
          />
        </Row>
      );

    case 'ref':
      return (
        <Row label="规则集" onTap={() => onPick({ path, kind: 'ref' })} onRemove={removeFor(path)}>
          <Text style={styles.value}>{form.name || '（选一个）'}</Text>
        </Row>
      );

    case 'date':
      return (
        <Row label="日期" onRemove={removeFor(path)}>
          <Text style={styles.value}>{form.date}</Text>
        </Row>
      );

    case 'dateRange':
      return (
        <Row label="区间" onRemove={removeFor(path)}>
          <Text style={styles.value}>
            {form.from} 到 {form.to}
          </Text>
        </Row>
      );

    case 'daySpan':
      return (
        <Row label="每月起止" onRemove={removeFor(path)}>
          <Text style={styles.value}>
            {form.start} 号起，连续 {form.span} 天
          </Text>
        </Row>
      );

    case 'roster':
      return (
        <Row label="轮转" onRemove={removeFor(path)}>
          <Text style={styles.value}>
            {form.base} 起，{form.period} 天一轮
          </Text>
        </Row>
      );

    case 'parity':
      return (
        <Row label="间隔" onRemove={removeFor(path)}>
          <Text style={styles.value}>
            {form.odd ? '奇数轮' : '偶数轮'}
            {form.base ? `（基准 ${form.base}）` : ''}
          </Text>
        </Row>
      );

    case 'everyDay':
    case 'lastDayOfMonth':
      return (
        <Row label={cardTitleOf(form)}>
          <Text style={styles.valueDim}>（没什么可改的）</Text>
        </Row>
      );

    case 'years':
      return (
        <Row label="哪几年" onRemove={removeFor(path)}>
          <Text style={styles.value}>{form.years.join('、')} 年</Text>
        </Row>
      );

    case 'raw':
      return (
        <Row label="源码" onTap={() => onPick({ path, kind: 'condition' })} onRemove={removeFor(path)}>
          <Text style={styles.mono} numberOfLines={2}>
            {form.source}
          </Text>
        </Row>
      );
  }
}

/** 在树里按路径替换节点 */
function replaceAtPath(form: FormNode, path: number[], node: FormNode): FormNode {
  if (path.length === 0) return node;
  const [i, ...rest] = path;
  const child = childOf(form, i);
  if (!child) return form;
  return replaceChild(form, i, replaceAtPath(child, rest, node));
}

/** 删掉某个路径的节点（删不掉就原样返回） */
function removeAt(form: FormNode, path: number[]): FormNode {
  if (path.length === 0) return form;
  const parentPath = path.slice(0, -1);
  const index = path[path.length - 1]!;
  const parent = nodeAtPath(form, parentPath);
  if (!parent) return form;
  // 借用 core 的删除逻辑——保证规则一致
  const result = removeCondition(form, path);
  return result.ok ? result.form : form;
}

function nodeAtPath(form: FormNode, path: number[]): FormNode | null {
  let current: FormNode | null = form;
  for (const i of path) {
    if (!current) return null;
    current = childOf(current, i);
  }
  return current;
}

// ── 小组件 ────────────────────────────────────────────────────

function Card({
  title,
  children,
  onAdd,
}: {
  title: string;
  children: React.ReactNode;
  onAdd?: () => void;
}) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      <View style={styles.cardBody}>{children}</View>
      {onAdd ? (
        <Pressable
          onPress={onAdd}
          style={({ pressed }) => [styles.addBtn, pressed && styles.addBtnPressed]}
          accessibilityRole="button"
        >
          <Text style={styles.addText}>+ 加一个条件</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Row({
  label,
  children,
  onTap,
  onRemove,
}: {
  label: string;
  children: React.ReactNode;
  onTap?: () => void;
  onRemove?: () => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.rowHead}>
        <Text style={styles.rowLabel}>{label}</Text>
        {onRemove ? (
          <Pressable
            onPress={onRemove}
            style={({ pressed }) => [styles.removeBtn, pressed && styles.rowPressed]}
            accessibilityRole="button"
            accessibilityLabel={`删除「${label}」条件`}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Text style={styles.removeText}>×</Text>
          </Pressable>
        ) : null}
      </View>
      <Pressable
        onPress={onTap}
        disabled={!onTap}
        style={({ pressed }) => [styles.rowControl, pressed && onTap && styles.rowPressed]}
        accessibilityRole={onTap ? 'button' : undefined}
      >
        {children}
      </Pressable>
    </View>
  );
}

/** 卡片标题——要带上单位，不能只写「第几个」 */
function cardTitleOf(form: FormNode): string {
  switch (form.kind) {
    case 'offset':
      return '往后几天';
    case 'nth': {
      const unit = form.unit === 'week' ? '每周' : '每月';
      return `${unit}第几个`;
    }
    case 'firstAfter':
      return '之后第一个满足的';
    case 'lastBefore':
      return '之前最后一个满足的';
    case 'everyDay':
      return '每天';
    case 'lastDayOfMonth':
      return '每月最后一天';
    default:
      return '条件';
  }
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: color.bg,
  },
  content: {
    padding: space.lg,
    paddingBottom: space.xl * 2,
    // 让卡片按容器宽度拉伸，而不是按内容算宽
    alignItems: 'stretch',
  },
  card: {
    backgroundColor: color.card,
    borderRadius: 14,
    padding: space.lg,
    marginBottom: touch.gap,
    borderWidth: 1,
    borderColor: color.border,
    // 用 stretch 不用 width:'100%'——在 RNW 里百分比宽度会按内容算宽，导致溢出
    alignSelf: 'stretch',
  },
  cardTitle: {
    color: color.textDim,
    fontSize: font.label,
    marginBottom: space.sm,
  },
  cardBody: {
    gap: space.sm,
  },
  keepLabel: {
    color: color.textDim,
    fontSize: font.label,
  },
  negatedRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  negatedPrefix: {
    color: color.textDim,
    fontSize: font.body,
    // 和下面那一行的标签文字对齐（标签行高 28，文字约 18 高 → 差 5）
    paddingTop: 5,
  },
  negatedBody: {
    flex: 1,
  },
  row: {
    alignSelf: 'stretch',
  },
  rowHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 28,
  },
  rowMain: {
    flex: 1,
    minHeight: touch.row,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: space.sm,
    gap: space.md,
  },
  removeBtn: {
    // 不要用负外边距——那会把内容顶出容器，撑出横向滚动条。
    // 触摸目标靠 hitSlop 补足（见组件里的 hitSlop）。
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeText: {
    color: color.danger,
    fontSize: 22,
    lineHeight: 24,
  },
  rowPressed: {
    opacity: 0.6,
  },
  rowLabel: {
    color: color.textDim,
    fontSize: font.label,
  },
  rowControl: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    // 控件要能收缩，否则嵌套深了会撑出容器
    flexShrink: 1,
    minWidth: 0,
  },
  value: {
    color: color.accent,
    fontSize: font.body,
  },
  valueDim: {
    color: color.textDim,
    fontSize: font.body,
  },
  mono: {
    color: color.text,
    fontSize: font.mono,
    fontFamily: 'Menlo',
  },
  addBtn: {
    minHeight: touch.minTarget,
    justifyContent: 'center',
    marginTop: space.sm,
  },
  addBtnPressed: {
    opacity: 0.6,
  },
  addText: {
    color: color.accent,
    fontSize: font.body,
    fontWeight: '600',
  },
  previewBox: {
    backgroundColor: color.cardAlt,
    borderRadius: 12,
    padding: space.lg,
    marginTop: space.sm,
    alignSelf: 'stretch',
  },
  hitBox: {
    backgroundColor: color.accentSoft,
    borderRadius: 12,
    padding: space.lg,
    marginBottom: touch.gap,
    alignSelf: 'stretch',
    borderWidth: 1,
    borderColor: color.accent,
  },
  hitTitle: {
    color: color.text,
    fontSize: font.body,
    fontWeight: '700',
    marginBottom: space.xs,
  },
  hitList: {
    color: color.text,
    fontSize: font.label,
    lineHeight: 20,
  },
  hitNone: {
    color: color.textDim,
    fontSize: font.label,
  },
  actionBar: {
    flexDirection: 'row',
    gap: space.sm,
    marginTop: space.sm,
    alignSelf: 'stretch',
  },
  actionBtn: {
    flex: 1,
    minHeight: touch.minTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.border,
  },
  actionBtnOff: {
    opacity: 0.45,
  },
  actionText: {
    color: color.text,
    fontSize: font.body,
  },
  actionTextOff: {
    color: color.textDim,
  },
  actionDanger: {
    color: color.danger,
  },
  previewTitle: {
    color: color.textDim,
    fontSize: font.label,
    marginBottom: space.xs,
  },
  previewText: {
    color: color.text,
    fontSize: font.body,
    lineHeight: 22,
    // 不加这个，长句会溢出卡片而不是换行
    flexShrink: 1,
  },
});
