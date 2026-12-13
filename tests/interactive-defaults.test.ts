/**
 * 交互模式：已给的选项应作为默认值被沿用，而不是被丢弃。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const cliPath = path.join(process.cwd(), 'src', 'cli.ts');

interface Result {
  output: string;
  events: { kind: string; title: string; expr: string }[];
}

function runInteractive(args: string[], steps: string[][]): Promise<Result> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'byw-def-'));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, 'events', 'add', ...args], {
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
      // 当前阶段等到对应提示词出现才喂键
      const marker = markers[step];
      if (marker && clean.includes(marker) && !seen.includes(marker)) {
        seen += marker;
        const keys = steps[step];
        step++;
        child.stdin.write(Buffer.concat(keys.map((k) => Buffer.from(k, 'utf8'))));
        if (step >= steps.length) child.stdin.end();
      }
    }, 60);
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

test('给了 --title：交互时标题问句带出该值并默认填好', async () => {
  const r = await runInteractive(['--title', '周末买药日'], [['(weekday 6 0)', '\r'], ['\r'], ['\r']]);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].title, '周末买药日');
  // 问句应提示已给的值
  assert.match(r.output, /已给「周末买药日」/);
});

test('给了 --blacklist：交互默认停在黑名单', async () => {
  const r = await runInteractive(['--blacklist'], [['(weekday 0)', '\r'], ['\r'], ['周日不去', '\r']]);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].kind, 'blacklist');
  assert.equal(r.events[0].title, '周日不去');
});

test('给了 --blacklist 和 --title：两者都被沿用', async () => {
  const r = await runInteractive(
    ['--blacklist', '--title', '出门'],
    [['(weekday 0)', '\r'], ['\r'], ['\r']],
  );
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].kind, 'blacklist');
  assert.equal(r.events[0].title, '出门');
});

test('完全不给参数：标题留空则用兜底默认值', async () => {
  const r = await runInteractive([], [['(weekday 0)', '\r'], ['\x1b[B', '\r'], ['\r']]);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].kind, 'blacklist');
  assert.equal(r.events[0].title, '不能买药');
});
