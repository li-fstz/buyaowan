/**
 * 不药完 手机端（原型）。
 *
 * 这一版只做一件事：**规则的可视化编辑**。
 * 库存、计划、通知都还没接——先把最难的部分（文法可视化）跑通。
 *
 * 闭环：
 *   看懂这是干啥的 → 改规则 → 立刻看到「哪些日子能买药」→ 能新建/删除/撤销
 */

import { StatusBar } from 'expo-status-bar';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { RuleEditor } from './src/components/RuleEditor.tsx';
import { toForm, type FormContext, type FormNode } from '../src/core/form.ts';
import { parseExpr } from '../src/core/expr.ts';

import { color, font, space, touch } from './src/theme.ts';

/** 初始样例——用户可以从这里改，也可以全删了重来 */
const INITIAL_RULES: Record<string, string> = {
  基础工作日: '(diff (weekday 1 2 3 4 5) 法定假日)',
  法定工作日: '(| 基础工作日 调休)',
  法定假日: '(| 元旦 春节 清明节)',
  公司额外上班日: '(nth 1 month (& 周六 (! 法定工作日) (! 法定假日)))',
  元旦: '2027-01-01 ~ 2027-01-03',
  春节: '2027-02-05 ~ 2027-02-13',
  清明节: '2027-04-03 ~ 2027-04-05',
};

export default function App() {
  // 规则集是可改的数据，不是写死的常量
  const [rules, setRules] = useState<Record<string, string>>(INITIAL_RULES);
  const [name, setName] = useState('基础工作日');
  const [loaded, setLoaded] = useState<{ form: FormNode; error: string }>(() =>
    loadForm('基础工作日', INITIAL_RULES),
  );
  // 撤销栈——删除条件/改控件都能退回去
  const [history, setHistory] = useState<FormNode[]>([]);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);

  const ctx: FormContext = useMemo(
    () => ({ ruleSets: Object.keys(rules).filter((n) => n !== name) }),
    [rules, name],
  );

  const names = Object.keys(rules);

  /** 改控件（带撤销） */
  const changeForm = (form: FormNode) => {
    setHistory((h) => [...h.slice(-19), loaded.form]);
    setLoaded({ form, error: '' });
  };

  /** 撤销 */
  const undo = () => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1]!;
      setLoaded({ form: prev, error: '' });
      return h.slice(0, -1);
    });
  };

  /** 换一条规则编辑 */
  const switchTo = (n: string) => {
    setName(n);
    setLoaded(loadForm(n, rules));
    setHistory([]);
  };

  /** 新建规则 */
  const createRule = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (rules[trimmed]) {
      Alert.alert('这个名字已经在用了', `「${trimmed}」已存在，换一个。`);
      return;
    }
    setRules((r) => ({ ...r, [trimmed]: '每天' }));
    setNewName('');
    setAdding(false);
    switchTo(trimmed);
  };

  /** 删除规则——要确认，因为可能有别的规则引用它 */
  const deleteRule = (n: string) => {
    const usedBy = Object.entries(rules)
      .filter(([k, v]) => k !== n && v.includes(n))
      .map(([k]) => k);
    if (usedBy.length > 0) {
      Alert.alert(
        '删不掉',
        `「${n}」还被这些规则用到：\n${usedBy.join('、')}\n\n先改掉它们，或者留着。`,
      );
      return;
    }
    Alert.alert('删掉这条规则？', `「${n}」删掉后就没了。\n（这是原型，刷新页面会恢复）`, [
      { text: '算了', style: 'cancel' },
      {
        text: '删掉',
        style: 'destructive',
        onPress: () => {
          const next = { ...rules };
          delete next[n];
          setRules(next);
          const rest = Object.keys(next);
          if (rest.length > 0) switchTo(rest[0]!);
        },
      },
    ]);
  };

  /** 重命名规则 */
  const renameRule = (from: string, to: string) => {
    const trimmed = to.trim();
    if (!trimmed || trimmed === from) return;
    if (rules[trimmed]) {
      Alert.alert('名字重复', `「${trimmed}」已经存在了。`);
      return;
    }
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(rules)) {
      next[k === from ? trimmed : k] = k === from ? v : v.split(from).join(trimmed);
    }
    setRules(next);
    if (name === from) switchTo(trimmed);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>规则</Text>
          {/* 放标题行——放标签栏里会被右边裁掉，用户根本发现不了 */}
          <Pressable
            onPress={() => setAdding((v) => !v)}
            style={({ pressed }) => [styles.addBtn, pressed && styles.rowPressed]}
            accessibilityRole="button"
          >
            <Text style={styles.addBtnText}>+ 新建</Text>
          </Pressable>
        </View>
        <Text style={styles.subtitle}>
          规则决定哪些日子可以去买药。下面改的是「{name}」。
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {names.map((n) => (
            <Pressable
              key={n}
              onPress={() => switchTo(n)}
              onLongPress={() => renameRule(n, n)}
              style={[styles.tab, n === name && styles.tabOn]}
              accessibilityRole="button"
            >
              <Text style={[styles.tabText, n === name && styles.tabTextOn]}>{n}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {adding ? (
          <View style={styles.newRow}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="规则名，比如「我的买药日」"
              placeholderTextColor={color.textDim}
              style={styles.newInput}
              autoFocus
              onSubmitEditing={createRule}
              returnKeyType="done"
            />
            <Pressable onPress={createRule} style={styles.newOk} accessibilityRole="button">
              <Text style={styles.newOkText}>建好</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {loaded.error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>这条规则读不出来</Text>
          <Text style={styles.errorText}>{loaded.error}</Text>
        </View>
      ) : (
        <RuleEditor
          form={loaded.form}
          onChange={changeForm}
          ctx={ctx}
          definitions={rules}
          canUndo={history.length > 0}
          onUndo={undo}
          onDeleteRule={() => deleteRule(name)}
        />
      )}
    </SafeAreaView>
  );
}

/**
 * 载入一条规则的控制树。
 *
 * 解析失败要**把原因带出来**——不能静默变成源码编辑，
 * 不然用户看到「一堆代码」却不知道为什么。
 */
function loadForm(name: string, rules: Record<string, string>): { form: FormNode; error: string } {
  const source = rules[name] ?? '每天';
  const ruleSets = Object.keys(rules).filter((n) => n !== name);
  try {
    const expr = parseExpr(source, { knownNames: ruleSets });
    return { form: toForm(expr.node, { ruleSets }), error: '' };
  } catch (err) {
    return { form: { kind: 'raw', source }, error: (err as Error).message };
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: color.text,
    fontSize: 24,
    fontWeight: '700',
  },
  addBtn: {
    minHeight: touch.minTarget,
    paddingHorizontal: space.lg,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: color.accent,
  },
  addBtnText: {
    color: color.accent,
    fontSize: font.body,
    fontWeight: '600',
  },
  rowPressed: {
    opacity: 0.6,
  },
  subtitle: {
    color: color.textDim,
    fontSize: font.label,
    marginTop: space.xs,
    marginBottom: space.md,
  },
  tabs: {
    gap: space.sm,
    paddingBottom: space.sm,
    alignItems: 'center',
  },
  tab: {
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: 999,
    backgroundColor: color.card,
    overflow: 'hidden',
  },
  tabOn: {
    backgroundColor: color.accent,
  },
  tabText: {
    color: color.textDim,
    fontSize: font.body,
  },
  tabTextOn: {
    color: '#ffffff',
    fontWeight: '600',
  },
  newRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.sm,
  },
  newInput: {
    flex: 1,
    minHeight: touch.minTarget,
    paddingHorizontal: space.md,
    borderRadius: 10,
    backgroundColor: color.card,
    color: color.text,
    fontSize: font.body,
  },
  newOk: {
    minHeight: touch.minTarget,
    paddingHorizontal: space.lg,
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: color.accent,
  },
  newOkText: {
    color: '#ffffff',
    fontSize: font.body,
    fontWeight: '600',
  },
  errorBox: {
    margin: space.lg,
    padding: space.lg,
    borderRadius: 12,
    backgroundColor: color.cardAlt,
    borderWidth: 1,
    borderColor: color.danger,
  },
  errorTitle: {
    color: color.danger,
    fontSize: font.body,
    fontWeight: '700',
    marginBottom: space.xs,
  },
  errorText: {
    color: color.text,
    fontSize: font.body,
    lineHeight: 22,
  },
});
