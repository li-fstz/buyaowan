/** 数据文件结构与校验（zod v4） */

import { z } from 'zod';

export const MedicationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  spec: z.string().optional(),
  pillsPerBox: z.number().int().positive(),
  dosePerDay: z.union([
    z.number().positive(),
    z.object({ num: z.number().int().positive(), den: z.number().int().positive() }),
  ]),
  boxes: z.number().min(0),
  loosePills: z.number().int().min(0),
  /** 库存盘点日：boxes/loosePills 是这一天的存量，之后按日剂量扣减 */
  countedAt: z.string().optional(),
  /** 漏服日期：这些天没吃药，不扣库存 */
  missedDoses: z.array(z.string()).optional(),
  pricePerBox: z.number().nonnegative().optional(),
  openShelfDays: z.number().int().positive().optional(),
  note: z.string().optional(),
});

export const EventSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['whitelist', 'blacklist']),
  title: z.string().min(1),
  expr: z.string().min(1),
  note: z.string().optional(),
});

export const SettingsSchema = z.object({
  policy: z.enum(['whitelist-only', 'open']),
  horizonDays: z.number().int().positive(),
});

export const DataSchema = z.object({
  version: z.literal(5),
  settings: SettingsSchema,
  medications: z.array(MedicationSchema),
  events: z.array(EventSchema),
  /** 命名规则集：名字 → 表达式源码（可互相引用，实现级联） */
  ruleSets: z.record(z.string(), z.string()),
});

export type StoredMedication = z.infer<typeof MedicationSchema>;
export type StoredEvent = z.infer<typeof EventSchema>;
export type StoredSettings = z.infer<typeof SettingsSchema>;
export type Data = z.infer<typeof DataSchema>;

export const DEFAULT_SETTINGS: StoredSettings = {
  policy: 'whitelist-only',
  horizonDays: 180,
};

/** 新建药品时的默认参数 */
export const DEFAULT_MED = {
  boxes: 0,
  loosePills: 0,
};
