/** 数据读写：本地 JSON 文件（原子写入）+ 旧版本迁移 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { DataSchema, DEFAULT_SETTINGS, type Data } from './schema.ts';
import { createContext, type PlanContext } from '../core/calendar.ts';
import type { Medication, PlanOptions } from '../core/types.ts';

export function dataDir(): string {
  return process.env.BYW_DATA_DIR ?? path.join(homedir(), '.config', 'bu-yao-wan');
}

export function dataFile(): string {
  return path.join(dataDir(), 'data.json');
}

export function emptyData(): Data {
  return {
    version: 4,
    settings: { ...DEFAULT_SETTINGS },
    medications: [],
    events: [],
    ruleSets: {},
  };
}

/** 旧版本数据 → 明确要求先迁移，绝不静默改坏 */
function assertCurrentVersion(raw: unknown): void {
  const version = (raw as { version?: number } | null)?.version ?? 1;
  if (version !== 4) {
    throw new Error(
      `数据文件是旧语法（v${version}），当前引擎是 v4。先迁移：\n` +
        `  node scripts/migrate-syntax.ts ${dataFile()}`,
    );
  }
}

/** 读取数据；文件不存在或损坏时返回空数据 */
export function loadData(): Data {
  const file = dataFile();
  if (!existsSync(file)) return emptyData();
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    assertCurrentVersion(raw);
    const parsed = DataSchema.safeParse(raw);
    if (!parsed.success) {
      console.error('⚠ 数据文件格式有问题，已忽略：', parsed.error.issues[0]?.message);
      return emptyData();
    }
    return parsed.data;
  } catch {
    return emptyData();
  }
}

/** 原子写入 */
export function saveData(data: Data): void {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const file = dataFile();
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  renameSync(tmp, file);
}

/** 读改写 */
export function updateData(mutator: (data: Data) => void): Data {
  const data = loadData();
  mutator(data);
  saveData(data);
  return data;
}

/** 把存储结构转成核心结构（补齐可选字段） */
export function toMedications(data: Data): Medication[] {
  return data.medications.map((med) => ({ ...med }));
}

/** 生成 PlanOptions */
export function toPlanOptions(data: Data, today: string): PlanOptions {
  return {
    today,
    policy: data.settings.policy,
    horizonDays: data.settings.horizonDays,
  };
}

/** 生成求值上下文（含命名规则集，规则集之间可级联引用） */
export function toContext(data: Data, today: string): PlanContext {
  return createContext(data.ruleSets, data.events, today);
}
