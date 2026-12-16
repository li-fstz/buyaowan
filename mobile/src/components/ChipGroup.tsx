/**
 * ChipGroup：多选控件（星期几、每月几号、哪几个月）。
 *
 * 为什么是自己画而不是用 RN 的现成组件：
 *   · 要保证每个 chip 至少 44pt 触摸目标（终端验不了的硬指标）
 *   · 选中/未选要在深色背景上一眼分清
 *
 * 交互：点 chip 切换选中。再点「完成」收起（由父组件管）。
 */

import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { color, font, space, touch } from '../theme.ts';

export interface ChipGroupProps {
  /** 每个选项的显示文字 */
  options: string[];
  /** 选中的索引 */
  selected: number[];
  /** 点一个选项 */
  onToggle: (index: number) => void;
  /** 选项太多时横滑（31 个「几号」用这个） */
  scrollable?: boolean;
}

export function ChipGroup({
  options,
  selected,
  onToggle,
  scrollable = false,
}: ChipGroupProps) {
  const chips = options.map((label, i) => {
    const on = selected.includes(i);
    return (
      <Pressable
        key={i}
        onPress={() => onToggle(i)}
        // 触摸目标不小于 44pt——视觉可以小，按钮不能小
        style={({ pressed }) => [
          styles.chip,
          on && styles.chipOn,
          pressed && styles.chipPressed,
        ]}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        accessibilityLabel={label}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      >
        <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    );
  });

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollRow}
      >
        {chips}
      </ScrollView>
    );
  }

  return <View style={styles.wrap}>{chips}</View>;
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    // 必须能收缩——嵌套深一层时可用宽度会变窄，
    // 不收缩的话芯片会撑出一行而不是换行
    flexShrink: 1,
    minWidth: 0,
  },
  scrollRow: {
    flexDirection: 'row',
    gap: space.sm,
    paddingVertical: space.xs,
    paddingRight: space.lg,
  },
  chip: {
    minWidth: touch.minTarget,
    minHeight: touch.minTarget,
    paddingHorizontal: space.md,
    borderRadius: touch.minTarget / 2,
    backgroundColor: color.chipOff,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: color.border,
  },
  chipOn: {
    backgroundColor: color.chipOn,
    borderColor: color.chipOn,
  },
  chipPressed: {
    opacity: 0.7,
  },
  chipText: {
    color: color.text,
    fontSize: font.body,
  },
  chipTextOn: {
    color: '#ffffff',
    fontWeight: '600',
  },
});
