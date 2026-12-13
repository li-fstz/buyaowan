/**
 * 交互模式端到端测试。
 *
 * `byw events add` 不带参数时进入交互问答。这里通过向子进程 stdin
 * 喂预设按键，驱动真实的交互流程，验证：
 *   - 表达式输入与校验（非法表达式应报错且不保存）
 *   - 黑白名单选择
 *   - 标题输入
 *   - 相对日期展开
 *   - 取消（Ctrl+C）不落盘
 *
 * 直接跑 src/cli.ts，不依赖 dist/，因此 npm test 无需先 build。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const cliPath = path.join(process.cwd(), 'src', 'cli.ts');

interface Scenario {
  steps: string[][];
  expectSaved: boolean;
  expect?: { kind?: string; title?: string; expr?: string };
  expectError?: string;
}

interface Result {
  output: string;
  events: { kind: string; title: string; expr: string }[];
}

/** 跑一遍交互，喂入按键，返回输出与落盘的事件 */
function runInteractive(s: Scenario): Promise<Result> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'byw-e2e-'));

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, 'events', 'add'], {
      env: { ...process.env, BYW_DATA_DIR: dataDir, FORCE_COLOR: '0' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));

    // 按「等子进程输出出现提示词」推进，而不是固定节奏——
    // 固定节奏在并发跑时不可靠（进程启动快慢不同）。
    const markers = ['规则表达式', '这条规则是', '事件标题'];
    let step = 0;
    let seen = '';
    const timer = setInterval(() => {
      const clean = out.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
      const marker = markers[step];
      if (marker && clean.includes(marker) && !seen.includes(marker)) {
        seen += marker;
        const keys = s.steps[step];
        step++;
        child.stdin.write(Buffer.concat(keys.map((k) => Buffer.from(k, 'utf8'))));
        if (step >= s.steps.length) child.stdin.end();
      }
    }, 60);

    // 超时保护
    const killTimer = setTimeout(() => child.kill(), 15_000);

    child.on('error', (e) => {
      clearInterval(timer);
      clearTimeout(killTimer);
      rmSync(dataDir, { recursive: true, force: true });
      reject(e);
    });

    child.on('close', () => {
      clearInterval(timer);
      clearTimeout(killTimer);
      const file = path.join(dataDir, 'data.json');
      const events = existsSync(file)
        ? (JSON.parse(readFileSync(file, 'utf8')) as { events: Result['events'] }).events
        : [];
      rmSync(dataDir, { recursive: true, force: true });
      resolve({ output: out.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, ''), events });
    });
  });
}

test('交互：白名单事件', async () => {
  const r = await runInteractive({
    steps: [['(weekday 6 0)', '\r'], ['\r'], ['周末买药日', '\r']],
    expectSaved: true,
  });
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].kind, 'whitelist');
  assert.equal(r.events[0].title, '周末买药日');
  assert.equal(r.events[0].expr, '(weekday 6 0)');
});

test('交互：下箭头选黑名单', async () => {
  const r = await runInteractive({
    steps: [['2027-01-31 ~ 2027-02-13', '\r'], ['\x1b[B', '\r'], ['春节回家', '\r']],
    expectSaved: true,
  });
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].kind, 'blacklist');
  assert.equal(r.events[0].title, '春节回家');
  assert.equal(r.events[0].expr, '2027-01-31 ~ 2027-02-13');
});

test('交互：相对日期会被展开成绝对区间', async () => {
  const r = await runInteractive({
    steps: [['下周末', '\r'], ['\x1b[B', '\r'], ['出门', '\r']],
    expectSaved: true,
  });
  assert.equal(r.events.length, 1);
  // 展开后的具体日期由当天决定，只断言它是合法区间
  assert.match(r.events[0].expr, /^\d{4}-\d{2}-\d{2} ~ \d{4}-\d{2}-\d{2}$/);
});

test('交互：非法表达式报错且不保存', async () => {
  const r = await runInteractive({
    steps: [['每周六周日', '\r']],
    expectSaved: false,
  });
  assert.equal(r.events.length, 0);
  assert.match(r.output, /口语写法已移除/);
});

test('交互：Ctrl+C 取消不保存', async () => {
  const r = await runInteractive({
    steps: [['\x03']],
    expectSaved: false,
  });
  assert.equal(r.events.length, 0);
  assert.match(r.output, /已取消/);
});
