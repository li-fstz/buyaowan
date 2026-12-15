/**
 * 规则编辑表单（终端版）。
 *
 * 把 FormNode 控制树渲染成可交互的表单：
 *   ↑↓ / tab   换槽位
 *   ←→        槽位内移动（复选组换选项、单选循环）
 *   空格      勾选/取消（复选组）
 *   回车      文本输入框里是「确认这一格」
 *   s         保存
 *   q / esc   取消
 *
 * 保存前会**预览**：人话描述 + 接下来命中的日子。
 * 这是终端原型唯一能验证、而手机端会做得更好的部分——所以先在这验证。
 */

import { Box, Text, useInput } from 'ink';
import React, { useMemo, useState } from 'react';

import {
  applySlots,
  flatten,
  type Field,
  type Slot,
} from './slots.ts';
import {
  fromForm,
  hasRaw,
  rawSources,
  toForm,
  type FormContext,
  type FormNode,
} from '../core/form.ts';
import { describeHuman, matches, parseExpr, print } from '../core/expr.ts';
import { addDays, todayISO, weekdayCN } from '../core/date.ts';
import type { RuleContext } from '../core/expr.ts';

export interface RuleFormProps {
  /** 要编辑的规则集名 */
  name: string;
  /** 当前表达式（源码） */
  source: string;
  /** 可选规则集（下拉用） */
  ruleSets: string[];
  /** 预览用：规则集定义 */
  definitions: Record<string, string>;
  /** 保存（传回新的源码） */
  onSave: (source: string) => void;
  /** 取消 */
  onCancel: () => void;
}

/** 预览看多少天 */
const PREVIEW_DAYS = 30;

export function RuleForm({
  name,
  source,
  ruleSets,
  definitions,
  onSave,
  onCancel,
}: RuleFormProps) {
  const formCtx: FormContext = { ruleSets };
  const today = todayISO();

  // 初始控制树——解析失败就退回 raw
  const [form, setForm] = useState<FormNode>(() => {
    try {
      const expr = parseExpr(source, { knownNames: ruleSets });
      return toForm(expr.node, formCtx);
    } catch {
      return { kind: 'raw', source };
    }
  });

  const [slots, setSlots] = useState<Slot[]>(() => flatten(form));
  const [cursor, setCursor] = useState(0);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>('');

  // 当前预览用的表达式
  const preview = useMemo(() => {
    try {
      const ast = fromForm(applySlots(form, slots), formCtx);
      const src = print(ast);
      const expr = parseExpr(src, { knownNames: ruleSets });
      const ctx: RuleContext = {
        ruleSets: definitions,
        today,
        cache: new Map(),
        stack: [],
      };
      const hits: string[] = [];
      for (let i = 0; i < PREVIEW_DAYS; i += 1) {
        const d = addDays(today, i);
        try {
          if (matches(expr, d, ctx)) hits.push(d);
        } catch {
          break;
        }
      }
      return { ok: true as const, src, human: describeHuman(expr), hits };
    } catch (err) {
      return { ok: false as const, error: (err as Error).message };
    }
  }, [form, slots, ruleSets, definitions, today, formCtx]);

  const move = (delta: number) => {
    setCursor((c) => {
      const next = c + delta;
      if (next < 0) return slots.length - 1;
      if (next >= slots.length) return 0;
      return next;
    });
  };

  useInput((input, key) => {
    // 文本编辑中：字符进文本框
    if (editing) {
      const slot = slots[cursor];
      if (!slot) return;
      if (key.return) {
        setEditing(false);
        return;
      }
      if (key.backspace || key.delete) {
        setSlots((prev) => {
          const next = [...prev];
          const s = { ...next[cursor], fields: next[cursor].fields.map((f) => ({ ...f })) };
          const f = s.fields[s.focus];
          if (f?.kind === 'text') {
            s.fields[s.focus] = { ...f, value: f.value.slice(0, -1) };
          } else if (f?.kind === 'number') {
            const str = String(f.value);
            s.fields[s.focus] = { ...f, value: Number(str.slice(0, -1) || '0') };
          }
          next[cursor] = s;
          return next;
        });
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        setSlots((prev) => {
          const next = [...prev];
          const s = { ...next[cursor], fields: next[cursor].fields.map((f) => ({ ...f })) };
          const f = s.fields[s.focus];
          if (f?.kind === 'text') {
            s.fields[s.focus] = { ...f, value: f.value + input };
          } else if (f?.kind === 'number') {
            const digits = input.replace(/\D/g, '');
            if (digits) {
              const v = Number(String(f.value) + digits);
              const max = f.max ?? Infinity;
              s.fields[s.focus] = { ...f, value: Math.min(v, max) };
            }
          }
          next[cursor] = s;
          return next;
        });
      }
      return;
    }

    if (key.escape) {
      onCancel();
      return;
    }
    if (input === 'q') {
      onCancel();
      return;
    }
    if (input === 's') {
      if (preview.ok) onSave(preview.src);
      else setError('先改到能解析的状态再保存');
      return;
    }
    if (key.upArrow || (key.tab && key.shift)) {
      move(-1);
      return;
    }
    if (key.downArrow || key.tab) {
      move(1);
      return;
    }

    const slot = slots[cursor];
    if (!slot) return;

    if (key.leftArrow) {
      setSlots((prev) => {
        const next = [...prev];
        const s = { ...next[cursor], fields: next[cursor].fields.map((f) => ({ ...f })) };
        const f = s.fields[s.focus];
        if (f?.kind === 'toggle') {
          s.fields[s.focus] = { ...f, cursor: Math.max(0, f.cursor - 1) };
        } else if (s.focus > 0) {
          s.focus -= 1;
        }
        next[cursor] = s;
        return next;
      });
      return;
    }
    if (key.rightArrow) {
      setSlots((prev) => {
        const next = [...prev];
        const s = { ...next[cursor], fields: next[cursor].fields.map((f) => ({ ...f })) };
        const f = s.fields[s.focus];
        if (f?.kind === 'toggle') {
          s.fields[s.focus] = { ...f, cursor: Math.min(f.options.length - 1, f.cursor + 1) };
        } else if (f?.kind === 'choice') {
          const i = f.options.indexOf(f.value);
          s.fields[s.focus] = { ...f, value: f.options[(i + 1) % f.options.length]! };
        } else if (s.focus < s.fields.length - 1) {
          s.focus += 1;
        }
        next[cursor] = s;
        return next;
      });
      return;
    }
    if (input === ' ') {
      // 空格：勾选/取消当前停着的那个选项
      setSlots((prev) => {
        const next = [...prev];
        const s = { ...next[cursor], fields: next[cursor].fields.map((f) => ({ ...f })) };
        const f = s.fields[s.focus];
        if (f?.kind === 'toggle') {
          const opt = f.options[f.cursor]!;
          const sel = new Set(f.selected);
          if (sel.has(opt)) sel.delete(opt);
          else sel.add(opt);
          s.fields[s.focus] = { ...f, selected: [...sel] };
        }
        next[cursor] = s;
        return next;
      });
      return;
    }
    if (key.return) {
      // 回车：进入文本编辑
      const f = slot.fields[slot.focus];
      if (f?.kind === 'text' || f?.kind === 'number') setEditing(true);
    }
  });

  const slot = slots[cursor];

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box>
        <Text bold color="green">
          编辑规则集「{name}」
        </Text>
      </Box>

      {slots.length === 0 ? (
        <Box marginTop={1}>
          <Text dimColor>这条规则没有可编辑的部分（见下面的源码）。</Text>
        </Box>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          {slots.map((s, i) => (
            <SlotRow
              key={s.path.join('.')}
              slot={s}
              active={i === cursor}
              editing={editing && i === cursor}
            />
          ))}
        </Box>
      )}

      {/* 预览 */}
      <Box flexDirection="column" marginTop={1}>
        <Text bold>预览</Text>
        {preview.ok ? (
          <>
            <Text color="cyan">{preview.human}</Text>
            <Text dimColor>{preview.src}</Text>
            <Text>
              接下来 {PREVIEW_DAYS} 天命中：
              {preview.hits.length > 0
                ? preview.hits
                    .slice(0, 8)
                    .map((d) => `${d}(${weekdayCN(d as never)})`)
                    .join(' ')
                : '（没有）'}
              {preview.hits.length > 8 ? ' …' : ''}
            </Text>
          </>
        ) : (
          <Text color="red">{preview.error}</Text>
        )}
      </Box>

      {error ? <Text color="red">{error}</Text> : null}

      {hasRaw(form) ? (
        <Box flexDirection="column" marginTop={1}>
          <Text color="yellow">有部分内容只能用源码编辑：</Text>
          {rawSources(form).map((s, i) => (
            <Text key={i} dimColor>
              {'  '}
              {s}
            </Text>
          ))}
        </Box>
      ) : null}

      <Box marginTop={1}>
        <Text dimColor>
          ↑↓ 换行 · ←→ 行内移动 · 空格勾选 · 回车编辑 · s 保存 · q 取消
        </Text>
      </Box>
    </Box>
  );
}

/** 一行槽位 */
function SlotRow({
  slot,
  active,
  editing,
}: {
  slot: Slot;
  active: boolean;
  editing: boolean;
}) {
  // 多字段的槽位，字段之间要有分隔——不然「8」和「0,1」会连成「80,1」
  const multi = slot.fields.length > 1;
  return (
    <Box>
      <Text color={active ? 'green' : undefined} bold={active}>
        {active ? '▸ ' : '  '}
        {slot.label}
      </Text>
      <Text> </Text>
      {slot.fields.map((f, i) => (
        <Box key={i}>
          {multi && hintOf(f) ? <Text dimColor>{`${hintOf(f)} `}</Text> : null}
          <FieldView field={f} active={active && slot.focus === i} editing={editing} />
          {multi && i < slot.fields.length - 1 ? <Text dimColor> · </Text> : null}
          {!multi && active && hintOf(f) ? (
            <Text dimColor>{` （${hintOf(f)}）`}</Text>
          ) : null}
        </Box>
      ))}
    </Box>
  );
}

/** 字段的提示文字（只有部分字段类型有） */
function hintOf(field: Field): string | undefined {
  return field.kind === 'text' || field.kind === 'number' ? field.hint : undefined;
}

/** 一个字段的显示 */
function FieldView({
  field,
  active,
  editing,
}: {
  field: Field;
  active: boolean;
  editing: boolean;
}) {
  if (field.kind === 'toggle') {
    return (
      <Text>
        {field.options.map((opt, i) => {
          const on = field.selected.includes(opt);
          const cur = i === field.cursor;
          const mark = on ? '☑' : '☐';
          const name = field.names[i] ?? String(opt);
          return (
            <Text
              key={opt}
              color={cur && active ? 'green' : undefined}
              bold={cur && active}
            >
              {cur && active ? '‹' : ''}
              {mark}
              {name}
              {cur && active ? '›' : ''}{' '}
            </Text>
          );
        })}
      </Text>
    );
  }
  if (field.kind === 'choice') {
    const i = field.options.indexOf(field.value);
    const other = field.options.filter((o) => o !== field.value);
    return (
      <Text color={active ? 'cyan' : undefined}>
        ‹ {field.value} ›{other.length > 0 ? ` （还有 ${other.length} 个可选）` : ''}
      </Text>
    );
  }
  if (field.kind === 'number') {
    return (
      <Text color={active ? 'cyan' : undefined}>
        {editing ? `${field.value}▏` : String(field.value)}
      </Text>
    );
  }
  // text
  return (
    <Text color={active ? 'cyan' : undefined}>
      {editing ? `${field.value}▏` : field.value || '—'}
    </Text>
  );
}
