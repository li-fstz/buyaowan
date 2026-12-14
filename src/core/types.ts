/**
 * 不药完 —— 核心数据模型（零依赖，可被 node 原生 TS 执行器直接运行）
 *
 * 设计要点
 * 1. 库存是「整盒 + 散片」双轨：现实里药盒总会拆开，拆出来的散片先吃。
 * 2. 事件分白名单（可以买）/ 黑名单（不能买）；默认没有白名单的日子都不能买，且黑名单优先级更高。
 * 3. 工具只回答「哪天去买」；买多少由人自己决定，买完登记库存即可。
 * 4. 所有日期都是本地日历日字符串 YYYY-MM-DD，避免时区漂移。
 */

/** 剂量可以是分数，例如 1/3 片 */
export type { DoseFraction } from './fraction.ts';

/** 本地日历日，格式 YYYY-MM-DD */
export type ISODate = string;

export type EventKind = 'whitelist' | 'blacklist';

/** 白名单 / 黑名单事件 */
export interface CalendarEvent {
  id: string;
  kind: EventKind;
  title: string;
  /** 规则表达式，例如「(weekday 6 0)」「(| 工作日 法定假日)」 */
  expr: string;
  note?: string;
}

/** 命名规则集：名字 → 表达式源码 */
export type RuleSets = Record<string, string>;

/** 全局设置 */
export interface Settings {
  policy: PurchasePolicy;
  horizonDays: number;
}

/** 药品登记信息 */
export interface Medication {
  id: string;
  /** 药品名称，例如「二甲双胍缓释片」 */
  name: string;
  /** 规格，例如「0.5g」 */
  spec?: string;
  /** 每盒多少片 */
  pillsPerBox: number;
  /** 每天吃多少片；整数写数字，分数写 { num, den }（如 1/3 → {num:1,den:3}） */
  dosePerDay: number | import('./fraction.ts').DoseFraction;
  /** 库存：未拆的整盒数 */
  boxes: number;
  /** 库存：已经拆出来的散片 */
  loosePills: number;
  /**
   * 库存盘点日：boxes/loosePills 是这一天的实际存量。
   * 从这天到今天，每过一天扣一次日剂量；漏服的日子（见 missedDoses）不扣。
   * 不填 = 认为库存就是今天的量（不做时间扣减）。
   */
  countedAt?: ISODate;
  /** 漏服日期：这些天没吃药，不扣库存（ISO 日期） */
  missedDoses?: ISODate[];
  /** 单盒价格（元），可选 */
  pricePerBox?: number;
  /** 开封后必须用完的天数（如滴眼液 28 天）；不填 = 不限 */
  openShelfDays?: number;
  note?: string;
}

/** 库存拆解 */
export interface SupplyBreakdown {
  /** 每天吃多少片（数值） */
  dosePerDay: number;
  /** 每天吃多少片（显示用，如 "1/3"） */
  doseText: string;
  /** 名义总片数 = 整盒片数 + 散片（盘点当天的存量） */
  totalPills: number;
  /** 受「开封后限用」约束后的实际可用片数 */
  usablePills: number;
  /** 按当前库存还能吃几天 */
  daysLeft: number;
  /** 散片还能撑几天 */
  looseDays: number;
  /** 整盒还能撑几天 */
  boxDays: number;
  /** 是否受开封保质期限制 */
  shelfLimited: boolean;
  /** 库存盘点日；没有则表示不按时间扣减 */
  countedAt?: ISODate;
  /** 从盘点日到今天，实际吃掉了多少片 */
  consumedPills: number;
  /** 从盘点日到今天，过去多少天（不含今天） */
  elapsedDays: number;
  /** 其中漏服的天数 */
  missedDays: number;
}

/** 哪些日子允许买药 */
export type PurchasePolicy =
  /** 默认：只有白名单日能买，其余日子一律视为「不能买」 */
  | 'whitelist-only'
  /** 宽松：除黑名单外都能买 */
  | 'open';

export interface PlanOptions {
  /** 基准日期 */
  today: ISODate;
  policy: PurchasePolicy;
  /** 搜索窗口天数 */
  horizonDays: number;
}

export type PlanStatus =
  /** 安全：还有不止一次机会 */
  | 'safe'
  /** 紧张：只剩最后一次机会 */
  | 'tight'
  /** 风险：断药前没有任何可买日 */
  | 'risk';

export interface DayCandidate {
  date: ISODate;
  whitelisted: boolean;
  blacklisted: boolean;
  allowed: boolean;
  title?: string;
}

/** 单个药品的购药计划（只给真实日期，不含任何缓冲） */
export interface PurchasePlan {
  medicationId: string;
  name: string;
  spec?: string;
  /** 当前库存情况 */
  supply: SupplyBreakdown;
  /** 最后一天还有药可吃 */
  lastDoseDate: ISODate;
  /** 断药日（第一天没药吃的日子） */
  runOutDate: ISODate;
  /** 死线：最后一个还能买药的日期；null = 断药前根本没有可买日 */
  deadline: ISODate | null;
  /** 今天 → 死线之间所有能买的日子 */
  buyDays: ISODate[];
  /** 今天之后第一个能买的日子（哪怕已经晚于死线） */
  nextAllowedDate: ISODate | null;
  /** 今天能不能买 */
  canBuyToday: boolean;
  status: PlanStatus;
  /** 一句话说明「为什么」 */
  reason: string;
  warnings: string[];
  /** 逐日命中情况（给 tiny 日历打点用） */
  dayMarks: DayCandidate[];
}
