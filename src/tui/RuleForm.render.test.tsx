/**
 * 渲染测试：用假 stdout 把 RuleForm 渲染出来。
 *
 * TUI 在没有 TTY 的环境跑不了交互，但**渲染**可以测——
 * 至少能证明组件不会崩、输出的是人话。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Writable } from 'node:stream';

import { render } from 'ink';
import React from 'react';

import { RuleForm } from './RuleForm.tsx';

class FakeStdout extends Writable {
  columns = 100;
  rows = 40;
  chunks: string[] = [];
  override _write(chunk: unknown, _enc: unknown, cb: () => void): void {
    this.chunks.push(String(chunk));
    cb();
  }
  output(): string {
    return this.chunks.join('');
  }
}

function renderForm(source: string): { stdout: FakeStdout; unmount: () => void } {
  const stdout = new FakeStdout();
  const instance = render(
    React.createElement(RuleForm, {
      name: '测试规则',
      source,
      ruleSets: ['法定假日', '工作日'],
      definitions: {
        法定假日: '2027-01-31 ~ 2027-02-15',
        工作日: '(weekday 1 2 3 4 5)',
      },
      onSave: () => {},
      onCancel: () => {},
    }),
    // debug:true 让 Ink 直接写帧（绕过 log-update）——假 stdout 才能收到
    { stdout: stdout as unknown as NodeJS.WriteStream, patchConsole: false, debug: true },
  );
  return { stdout, unmount: () => instance.unmount() };
}

/** 等渲染完成 */
function afterRender(fn: () => void): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => {
      fn();
      resolve();
    }, 150);
  });
}

test('RuleForm 能渲染出可读的表单', () => {
  const { stdout, unmount } = renderForm('(diff (weekday 1 2 3 4 5) 法定假日)');
  return afterRender(() => {
    const text = stdout.output();
    unmount();
    assert.ok(text.includes('编辑规则集'), `应显示标题，实际：${text.slice(0, 200)}`);
    assert.ok(text.includes('预览'), '应有预览区');
    assert.ok(text.includes('保留'), '应有「保留」条件的复选组');
    assert.ok(text.includes('排除'), '应有「排除」条件');
    assert.ok(text.includes('☑一'), '应显示已勾选的星期');
  });
});

test('RuleForm 预览区显示人话和命中的日子', () => {
  const { stdout, unmount } = renderForm('(weekday 1 2 3 4 5)');
  return afterRender(() => {
    const text = stdout.output();
    unmount();
    assert.ok(text.includes('周一'), '应显示人话描述');
    assert.ok(text.includes('命中'), '应显示命中信息');
  });
});

test('RuleForm 对看不懂的规则降级成源码', () => {
  const { stdout, unmount } = renderForm('(= (+ 1 2) 3)');
  return afterRender(() => {
    const text = stdout.output();
    unmount();
    assert.ok(text.includes('源码'), '应提示只能用源码编辑');
    assert.ok(text.includes('(= (+ 1 2) 3)'), '应显示原始源码');
  });
});

test('RuleForm 渲染不崩（各种形状都试一遍）', () => {
  const sources = [
    '(weekday 1 2 3 4 5)',
    '2027-01-31 ~ 2027-02-15',
    '(nth 1 month (& 周六 (! 法定假日)))',
    '(diff (weekday 1 2 3 4 5) 法定假日)',
    '(in-cycle 2027-01-03 8 0 1)',
    '每天',
    '(last-day-of-month)',
    '(= (mod (week-index 2027-01-04) 2) 1)',
    '(= (+ 1 2) 3)',
  ];
  for (const src of sources) {
    const { stdout, unmount } = renderForm(src);
    assert.doesNotThrow(() => unmount(), `渲染 ${src} 不该崩`);
    assert.ok(stdout.output().length > 0, `${src} 应有输出`);
  }
});
