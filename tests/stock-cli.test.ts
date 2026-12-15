/**
 * meds stock 的漏服登记与盘点，以及 v4 → v5 数据迁移。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const cliPath = path.join(process.cwd(), 'src', 'cli.ts');

function makeDataDir(data: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'byw-stock-'));
  writeFileSync(path.join(dir, 'data.json'), JSON.stringify(data, null, 2), 'utf8');
  return dir;
}

function run(dataDir: string, args: string[]): string {
  return execFileSync(process.execPath, [cliPath, ...args], {
    env: { ...process.env, BYW_DATA_DIR: dataDir, FORCE_COLOR: '0' },
    encoding: 'utf8',
  });
}

/** 跑一条会失败的命令，把 stdout+stderr 一起拿回来（CLI 把错误打在 stdout） */
function runExpectFail(dataDir: string, args: string[]): { output: string; code: number } {
  try {
    const out = execFileSync(process.execPath, [cliPath, ...args], {
      env: { ...process.env, BYW_DATA_DIR: dataDir, FORCE_COLOR: '0' },
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { output: out, code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; status?: number };
    return { output: `${e.stdout ?? ''}${e.stderr ?? ''}`, code: e.status ?? 1 };
  }
}

function readData(dataDir: string): any {
  return JSON.parse(readFileSync(path.join(dataDir, 'data.json'), 'utf8'));
}

const BASE = {
  version: 5,
  settings: { policy: 'whitelist-only', horizonDays: 180 },
  medications: [
    {
      id: 'med_test',
      name: '优甲乐',
      spec: '50ug',
      pillsPerBox: 100,
      dosePerDay: { num: 13, den: 4 },
      boxes: 2,
      loosePills: 106,
      countedAt: '2026-12-10',
    },
  ],
  events: [],
  ruleSets: {},
};

test('v4 数据不做迁移：报错并告诉用户怎么改', () => {
  // 深拷贝——浅拷贝会共享 medications 数组，删 countedAt 会影响其他测试
  const v4 = {
    ...BASE,
    version: 4,
    medications: BASE.medications.map((m) => {
      const copy = { ...m } as Record<string, unknown>;
      delete copy.countedAt;
      return copy;
    }),
  };
  const dir = makeDataDir(v4);
  try {
    // 版本不对 → 直接报错，不静默当空数据
    const { output, code } = runExpectFail(dir, ['plan']);
    assert.match(output, /数据文件是 v4/);
    // 错误信息要自带改法
    assert.match(output, /重新盘点/);
    assert.match(output, /--set-pills/);
    // 退出码非 0
    assert.notEqual(code, 0);
    // 数据文件本身没被动过
    const data = readData(dir);
    assert.equal(data.version, 4, '不该被自动改写');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('漏服登记：写进 missedDoses', () => {
  const dir = makeDataDir(BASE);
  try {
    run(dir, ['meds', 'stock', 'med_test', '--missed', '2026-12-11']);
    const data = readData(dir);
    assert.deepEqual(data.medications[0].missedDoses, ['2026-12-11']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('漏服登记：--missed-days 登记最近 N 天', () => {
  const dir = makeDataDir(BASE);
  try {
    run(dir, ['meds', 'stock', 'med_test', '--missed-days', '2']);
    const data = readData(dir);
    assert.equal(data.medications[0].missedDoses.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('漏服登记：--missed 可重复，多天一次登记', () => {
  const dir = makeDataDir(BASE);
  try {
    run(dir, [
      'meds', 'stock', 'med_test',
      '--missed', '2026-12-11',
      '--missed', '2026-12-12',
      '--missed', '2026-12-13',
    ]);
    const data = readData(dir);
    assert.deepEqual(data.medications[0].missedDoses, [
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('撤销漏服登记', () => {
  const dir = makeDataDir({
    ...BASE,
    medications: [{ ...BASE.medications[0], missedDoses: ['2026-12-11'] }],
  });
  try {
    run(dir, ['meds', 'stock', 'med_test', '--un-miss', '2026-12-11']);
    const data = readData(dir);
    assert.deepEqual(data.medications[0].missedDoses, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('漏服日期格式不对要报错', () => {
  const dir = makeDataDir(BASE);
  try {
    assert.throws(() => run(dir, ['meds', 'stock', 'med_test', '--missed', '12/11']));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('盘点：--set-pills 把 countedAt 更新为今天并清空漏服', () => {
  const dir = makeDataDir({
    ...BASE,
    medications: [{ ...BASE.medications[0], missedDoses: ['2026-12-11'] }],
  });
  try {
    run(dir, ['meds', 'stock', 'med_test', '--set-pills', '100']);
    const data = readData(dir);
    assert.equal(data.medications[0].loosePills, 100);
    assert.deepEqual(data.medications[0].missedDoses, []);
    assert.ok(data.medications[0].countedAt);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('增量（--add-pills）不改变盘点日', () => {
  const dir = makeDataDir(BASE);
  try {
    run(dir, ['meds', 'stock', 'med_test', '--add-pills', '10']);
    const data = readData(dir);
    assert.equal(data.medications[0].loosePills, 116);
    assert.equal(data.medications[0].countedAt, '2026-12-10'); // 盘点日不变
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
