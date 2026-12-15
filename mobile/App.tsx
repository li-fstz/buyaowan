/**
 * 不药完 手机端（原型）。
 *
 * 这一版只做一件事：**规则的可视化编辑**。
 * 库存、计划、通知都还没接——先把最难的部分（文法可视化）跑通。
 *
 * 数据先用本地样例：真机验证交互之前，不值得先做数据层。
 */

import { StatusBar } from 'expo-status-bar';
import React, { useMemo, useState } from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';

import { RuleEditor } from './src/components/RuleEditor.tsx';
import { toForm, type FormContext, type FormNode } from '../src/core/form.ts';
import { parseExpr } from '../src/core/expr.ts';

import { color, font, space } from './src/theme.ts';

/** 样例数据——先验证交互，不做数据层 */
const SAMPLE_RULES: Record<string, string> = {
  基础工作日: '(diff (weekday 1 2 3 4 5) 法定假日)',
  法定假日: '(| 元旦 春节 清明节)',
  公司额外上班日: '(nth 1 month (& 周六 (! 法定工作日) (! 法定假日)))',
  元旦: '2027-01-01 ~ 2027-01-03',
  春节: '2027-02-05 ~ 2027-02-13',
  清明节: '2027-04-03 ~ 2027-04-05',
};

export default function App() {
  const [name, setName] = useState('基础工作日');
  const [form, setForm] = useState<FormNode>(() => loadForm('基础工作日'));

  const ctx: FormContext = useMemo(
    () => ({ ruleSets: Object.keys(SAMPLE_RULES).filter((n) => n !== name) }),
    [name],
  );

  const names = Object.keys(SAMPLE_RULES);

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Text style={styles.title}>编辑规则</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {names.map((n) => (
            <Text
              key={n}
              onPress={() => {
                setName(n);
                setForm(loadForm(n));
              }}
              style={[styles.tab, n === name && styles.tabOn]}
            >
              {n}
            </Text>
          ))}
        </ScrollView>
      </View>

      <RuleEditor form={form} onChange={setForm} ctx={ctx} />
    </SafeAreaView>
  );
}

/** 载入一条规则的控制树 */
function loadForm(name: string): FormNode {
  const source = SAMPLE_RULES[name] ?? '每天';
  try {
    const expr = parseExpr(source, { knownNames: Object.keys(SAMPLE_RULES) });
    return toForm(expr.node, { ruleSets: Object.keys(SAMPLE_RULES).filter((n) => n !== name) });
  } catch {
    return { kind: 'raw', source };
  }
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: color.bg,
  },
  header: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
  },
  title: {
    color: color.text,
    fontSize: 24,
    fontWeight: '700',
    marginBottom: space.md,
  },
  tabs: {
    gap: space.sm,
    paddingBottom: space.sm,
  },
  tab: {
    color: color.textDim,
    fontSize: font.body,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: 999,
    backgroundColor: color.card,
    overflow: 'hidden',
  },
  tabOn: {
    color: '#ffffff',
    backgroundColor: color.accent,
    fontWeight: '600',
  },
});
