/**
 * BottomSheet：从底部滑出的选择面板。
 *
 * 手机上代替终端「←→ 循环」和「列表里移动光标」的方式。
 * 两种用途：
 *   · 选一个值（规则集、日期、条件类型）
 *   · 选一组值（多选）
 */

import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { color, font, space, touch } from '../theme.ts';

export interface SheetOption {
  label: string;
  /** 副标题（比如说明这个条件是干什么的） */
  hint?: string;
  /** 不可选 */
  disabled?: boolean;
}

export interface BottomSheetProps {
  visible: boolean;
  title?: string;
  options: SheetOption[];
  /** 当前选中的（单选时用） */
  selected?: string;
  /** 点一项 */
  onSelect: (option: SheetOption, index: number) => void;
  onClose: () => void;
}

export function BottomSheet({
  visible,
  title,
  options,
  selected,
  onSelect,
  onClose,
}: BottomSheetProps) {
  const { height } = useWindowDimensions();
  const slide = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(slide, {
      toValue: visible ? 1 : 0,
      duration: visible ? 220 : 160,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [visible, slide]);

  if (!visible) return null;

  const translateY = slide.interpolate({
    inputRange: [0, 1],
    outputRange: [height * 0.5, 0],
  });

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="关闭" />
      <Animated.View style={[styles.sheet, { transform: [{ translateY }] }]}>
        {title ? <Text style={styles.title}>{title}</Text> : null}
        <ScrollView
          // 面板最多占 70% 屏高，剩下的给背景
          style={{ maxHeight: height * 0.7 }}
          contentContainerStyle={styles.list}
        >
          {options.map((option, i) => {
            const isSelected = option.label === selected;
            return (
              <Pressable
                key={i}
                onPress={() => {
                  if (option.disabled) return;
                  onSelect(option, i);
                }}
                disabled={option.disabled}
                style={({ pressed }) => [
                  styles.row,
                  pressed && !option.disabled && styles.rowPressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected, disabled: option.disabled }}
              >
                <View style={styles.rowText}>
                  <Text
                    style={[
                      styles.rowLabel,
                      isSelected && styles.rowLabelOn,
                      option.disabled && styles.rowLabelDisabled,
                    ]}
                  >
                    {option.label}
                  </Text>
                  {option.hint ? <Text style={styles.rowHint}>{option.hint}</Text> : null}
                </View>
                {isSelected ? <Text style={styles.check}>✓</Text> : null}
              </Pressable>
            );
          })}
        </ScrollView>
        <Pressable style={styles.cancel} onPress={onClose} accessibilityRole="button">
          <Text style={styles.cancelText}>取消</Text>
        </Pressable>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#00000099',
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: color.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingTop: space.lg,
    paddingBottom: space.xl,
  },
  title: {
    color: color.textDim,
    fontSize: font.label,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  list: {
    paddingBottom: space.sm,
  },
  row: {
    minHeight: touch.row,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  rowPressed: {
    backgroundColor: color.cardAlt,
  },
  rowText: {
    flex: 1,
  },
  rowLabel: {
    color: color.text,
    fontSize: font.body,
  },
  rowLabelOn: {
    color: color.accent,
    fontWeight: '600',
  },
  rowLabelDisabled: {
    color: color.textDim,
  },
  rowHint: {
    color: color.textDim,
    fontSize: font.label,
    marginTop: 2,
  },
  check: {
    color: color.accent,
    fontSize: font.title,
    fontWeight: '700',
  },
  cancel: {
    marginTop: space.sm,
    marginHorizontal: space.lg,
    minHeight: touch.minTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: color.cardAlt,
  },
  cancelText: {
    color: color.text,
    fontSize: font.body,
    fontWeight: '600',
  },
});
