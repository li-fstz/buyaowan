/**
 * 一次性迁移：旧中缀/口语写法 → S-表达式。
 *
 * 用法：node scripts/migrate-syntax.ts <data.json>（原地改写）
 *
 * 支持迁移的形状（旧数据里出现过的全部）：
 *   A | B | C         → (| A B C)
 *   A + B             → (| A B)
 *   A - B             → (diff A B)
 *   !A                → (! A)
 *   每周六日 / 每周六、周日 → (weekday 6 0)
 *   周一至周五         → (weekday 1 2 3 4 5)
 *   每月5号            → (day-of-month 5)
 *   每月第N个X且条件…   → (nth N month (& X (! 条件) …))
 *   日期 / 区间 / 名字  → 原样
 */

import { readFileSync, writeFileSync } from 'node:fs';

const WEEKDAY: Record<string, number> = {
  日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6,
};
const CN: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function cnNum(text: string): number | null {
  if (/^\d+$/.test(text)) return Number(text);
  if (CN[text]) return CN[text];
  return null;
}

function weekdays(text: string): number[] {
  const found = new Set<number>();
  for (const m of text.matchAll(/(?:周|星期|礼拜)([一二三四五六日天])/g)) {
    const v = WEEKDAY[m[1]];
    if (v !== undefined) found.add(v);
  }
  if (found.size === 0 && /周末/.test(text)) {
    found.add(6);
    found.add(0);
  }
  // 「每周六日」这种省略第二个「周」的写法
  if (/^(每|星期|礼拜|周)/.test(text)) {
    const tail = /([一二三四五六日天])+$/.exec(text);
    if (tail) {
      for (const ch of tail[1]) {
        const v = WEEKDAY[ch];
        if (v !== undefined) found.add(v);
      }
    }
  }
  return [...found].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
}

/** 原子迁移 */
function atom(text: string): string {
  const src = text.trim();
  if (/^(每天|每日|天天)$/.test(src)) return '每天';

  const head = /^每(?:个)?月(?:第)?(最后|一|二|两|三|四|五|六|七|八|九|十|\d+)(?:一)?个?(.+)$/.exec(src);
  if (head) {
    const ordinal = head[1] === '最后' ? -1 : cnNum(head[1]);
    const tail = head[2].trim();
    if (ordinal !== null) {
      let target: string | null = null;
      if (tail === '工作日') target = '工作日';
      else if (/^(休息日|非工作日|不上班日)$/.test(tail)) target = '(! 工作日)';
      else {
        const [first, ...filters] = tail.split('且');
        const days = weekdays(first);
        if (days.length === 1) {
          let acc = `周${['日', '一', '二', '三', '四', '五', '六'][days[0]]}`;
          for (const part of filters) {
            const m = /^(非|不是|不在)?(工作日|法定假日|节假日)$/.exec(part.trim());
            if (!m) return src;
            const base = m[2] === '工作日' ? '工作日' : '法定假日';
            const term = m[1] ? `(! ${base})` : base;
            acc = acc.startsWith('(& ')
              ? `${acc.slice(0, -1)} ${term})`
              : `(& ${acc} ${term})`;
          }
          target = acc;
        }
      }
      if (target) return `(nth ${ordinal} month ${target})`;
    }
  }

  const monthly = /^每(?:个)?月\s*(\d+|[一二两三四五六七八九十]+)\s*[号日]?$/.exec(src);
  if (monthly) {
    const day = cnNum(monthly[1]);
    if (day) return `(day-of-month ${day})`;
  }

  const range = /^周([一二三四五六日天])至周([一二三四五六日天])$/.exec(src);
  if (range) {
    const from = WEEKDAY[range[1]];
    const to = WEEKDAY[range[2]];
    const out: number[] = [];
    for (let w = from; w <= to; w += 1) out.push(w);
    return `(weekday ${out.join(' ')})`;
  }

  if (/^(每|星期|礼拜|周)/.test(src)) {
    const days = weekdays(src);
    if (days.length > 0) return `(weekday ${days.join(' ')})`;
  }

  return src; // 日期 / 区间 / 名字
}

const DATE_RANGE = /\d{4}-\d{1,2}-\d{1,2}(\s*~\s*\d{4}-\d{1,2}-\d{1,2})?/g;

/** 整条表达式迁移 */
function migrate(source: string): string {
  const src = source.trim();
  if (!src) return src;

  // 先把日期/区间挖掉，免得日期里的 - 被当成减号
  const dates: string[] = [];
  const masked = src.replace(DATE_RANGE, (m) => {
    dates.push(m);
    return `@@${dates.length - 1}@@`;
  });
  const unmask = (text: string): string =>
    text.replace(/@@(\d+)@@/g, (_m, i: string) => dates[Number(i)] ?? '');

  const result = migrateMasked(masked);
  return unmask(result);
}

function migrateMasked(input: string): string {
  const src = input.trim();
  if (!src) return src;

  // 顶层拆分：先 | 再 + 再 -（不碰括号内的）
  const splitTop = (text: string, ops: string[]): string[] => {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (depth === 0 && ops.includes(ch) && ch !== undefined) {
        parts.push(current);
        current = '';
        continue;
      }
      current += ch;
    }
    parts.push(current);
    return parts.map((p) => p.trim()).filter(Boolean);
  };

  for (const op of ['|', '+']) {
    const parts = splitTop(src, [op]);
    if (parts.length > 1) {
      return `(| ${parts.map(migrateMasked).join(' ')})`;
    }
  }
  const diff = splitTop(src, ['-']);
  if (diff.length > 1) {
    return `(diff ${diff.map(migrateMasked).join(' ')})`;
  }
  if (src.startsWith('!')) {
    return `(! ${migrateMasked(src.slice(1))})`;
  }
  if (src.startsWith('(') && src.endsWith(')')) {
    return src;
  }
  return atom(src);
}

const file = process.argv[2];
if (!file) {
  console.error('用法：node scripts/migrate-syntax.ts <data.json>');
  process.exit(1);
}

const data = JSON.parse(readFileSync(file, 'utf8'));
let changed = 0;

for (const [name, expr] of Object.entries(data.ruleSets ?? {})) {
  const next = migrate(String(expr));
  if (next !== expr) {
    console.log(`  规则集 ${name}\n    旧 ${expr}\n    新 ${next}`);
    data.ruleSets[name] = next;
    changed += 1;
  }
}

for (const event of data.events ?? []) {
  const next = migrate(String(event.expr));
  if (next !== event.expr) {
    console.log(`  事件 ${event.title}\n    旧 ${event.expr}\n    新 ${next}`);
    event.expr = next;
    changed += 1;
  }
}

writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
console.log(`\n迁移完成：${changed} 条`);
