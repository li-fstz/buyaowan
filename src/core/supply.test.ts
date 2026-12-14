/**
 * 库存按时间扣减 + 漏服登记。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { breakdown, consumedSince, registerMissed, unregisterMissed } from './supply.ts';
import type { Medication } from './types.ts';

function med(overrides: Partial<Medication> = {}): Medication {
  return {
    id: 'med_x',
    name: '测试药',
    pillsPerBox: 30,
    dosePerDay: 2,
    boxes: 1,
    loosePills: 17,
    ...overrides,
  };
}

test('没有 countedAt：不做时间扣减', () => {
  const s = breakdown(med(), '2026-12-12');
  assert.equal(s.totalPills, 47);
  assert.equal(s.daysLeft, 23);
  assert.equal(s.consumedPills, 0);
  assert.equal(s.elapsedDays, 0);
});

test('countedAt 之后按日剂量扣减', () => {
  // 盘点日 2026-12-10，到 2026-12-12 过了 2 天，每天 2 片 → 吃 4 片
  const s = breakdown(med({ countedAt: '2026-12-10' }), '2026-12-12');
  assert.equal(s.elapsedDays, 2);
  assert.equal(s.consumedPills, 4);
  assert.equal(s.daysLeft, 21); // 47 - 4 = 43 片，43 ÷ 2 = 21 天
});

test('漏服的日子不扣库存', () => {
  const s = breakdown(
    med({ countedAt: '2026-12-10', missedDoses: ['2026-12-11'] }),
    '2026-12-12',
  );
  assert.equal(s.elapsedDays, 2);
  assert.equal(s.missedDays, 1);
  assert.equal(s.consumedPills, 2); // 只吃了 12-10 那天
  assert.equal(s.daysLeft, 22); // 45 ÷ 2 = 22
});

test('漏服日在盘点日之前或今天，不影响', () => {
  const s = breakdown(
    med({ countedAt: '2026-12-10', missedDoses: ['2026-12-09', '2026-12-12'] }),
    '2026-12-12',
  );
  assert.equal(s.missedDays, 0); // 12-09 在盘点日前，12-12 是今天（还没吃）
  assert.equal(s.consumedPills, 4);
});

test('分数剂量按时间扣减', () => {
  // 13/4 片/天，盘点后 2 天 → 2 × 13/4 = 6.5 → 向上取整 7 片
  const s = breakdown(
    med({
      dosePerDay: { num: 13, den: 4 },
      pillsPerBox: 100,
      boxes: 2,
      loosePills: 106,
      countedAt: '2026-12-10',
    }),
    '2026-12-12',
  );
  assert.equal(s.totalPills, 306); // 盘点当天的存量
  assert.equal(s.consumedPills, 7);
  assert.equal(s.daysLeft, Math.floor((306 - 7) / (13 / 4)));
});

test('countedAt 在未来：不扣减（手误保护）', () => {
  const s = breakdown(med({ countedAt: '2026-12-20' }), '2026-12-12');
  assert.equal(s.elapsedDays, 0);
  assert.equal(s.consumedPills, 0);
});

test('消耗量精确：1/3 片/天 × 3 天 = 1 片', () => {
  const s = breakdown(
    med({ dosePerDay: { num: 1, den: 3 }, boxes: 0, loosePills: 47, countedAt: '2026-12-10' }),
    '2026-12-13',
  );
  assert.equal(s.elapsedDays, 3);
  assert.equal(s.consumedPills, 1);
});

test('consumedSince 单独可用', () => {
  const r = consumedSince(med({ countedAt: '2026-12-10' }), '2026-12-13');
  assert.equal(r.elapsedDays, 3);
  assert.equal(r.missedDays, 0);
  assert.equal(r.pills, 6);
});

test('库存扣完不会变负', () => {
  const s = breakdown(
    med({ boxes: 0, loosePills: 2, countedAt: '2026-12-10' }),
    '2026-12-20',
  );
  assert.equal(s.consumedPills, 20);
  assert.equal(s.daysLeft, 0);
});

test('registerMissed：登记并去重', () => {
  const m = med();
  const added = registerMissed(m, ['2026-12-11', '2026-12-12']);
  assert.deepEqual(added, ['2026-12-11', '2026-12-12']);
  assert.deepEqual(m.missedDoses, ['2026-12-11', '2026-12-12']);

  // 重复登记不重复加
  const again = registerMissed(m, ['2026-12-11']);
  assert.deepEqual(again, []);
  assert.equal(m.missedDoses?.length, 2);
});

test('registerMissed：按日期排序', () => {
  const m = med();
  registerMissed(m, ['2026-12-13', '2026-12-11']);
  assert.deepEqual(m.missedDoses, ['2026-12-11', '2026-12-13']);
});

test('unregisterMissed：撤销成功与失败', () => {
  const m = med({ missedDoses: ['2026-12-11', '2026-12-12'] });
  assert.equal(unregisterMissed(m, '2026-12-11'), true);
  assert.deepEqual(m.missedDoses, ['2026-12-12']);
  assert.equal(unregisterMissed(m, '2026-12-11'), false);
});
