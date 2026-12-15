/**
 * 数据读写：本地 JSON 文件（原子写入）。
 *
 * 不做版本迁移——旧版本数据直接报错，并告诉用户怎么改。
 * 这和规则表达式的处理一致：错误信息自带正确写法，不写迁移脚本。
 */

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
    version: 5,
    settings: { ...DEFAULT_SETTINGS },
    medications: [],
    events: [],
    ruleSets: {},
  };
}

/**
 * 版本不对 → 明确报错，并告诉用户怎么改。
 *
 * 不做自动迁移，也不写迁移脚本——和规则表达式的处理一致：
 * 错误信息自带正确写法。
 */
function assertCurrentVersion(raw: unknown): void {
  const version = (raw as { version?: number } | null)?.version ?? 1;
  if (version === 5) return;
  if (version === 4) {
    throw new Error(
      `数据文件是 v4，当前引擎是 v5。v4 的药品没有「盘点日」字段——\n` +
        `每味药重新盘点一次就行（把当前实际存量写进去）：\n` +
        `  byw meds stock <药名> --set-pills <当前散装片数>\n` +
        `  byw meds stock <药名> --set-boxes <当前整盒数>`,
    );
  }
  throw new Error(
    `数据文件是 v${version}，当前引擎是 v5。` +
      `这个版本太旧了，请重新建一份数据文件：\n` +
      `  ${dataFile()}`,
  );
}

/**
 * 读取数据；文件不存在或损坏时返回空数据。
 *
 * 版本不对会**抛错**而不是静默当空数据——否则用户会以为
 * 自己登记的药品全没了。
 */
export function loadData(): Data {
  const file = dataFile();
  if (!existsSync(file)) return emptyData();

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    console.error(`⚠ 数据文件读不出来，按空数据处理：${file}`);
    return emptyData();
  }

  // 版本不对 → 直接抛，别吞
  assertCurrentVersion(raw);

  const parsed = DataSchema.safeParse(raw);
  if (!parsed.success) {
    console.error('⚠ 数据文件格式有问题，已忽略：', parsed.error.issues[0]?.message);
    return emptyData();
  }
  return parsed.data;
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
