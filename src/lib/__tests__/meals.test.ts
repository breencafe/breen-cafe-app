import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_RATES, eachDay, mealCsvRows, mealMoney, mealRate, pricesSet } from '../meals';
import type { MealReport } from '../types';

const rates = { cost_breakfast: 800, cost_lunch: 1500, price_breakfast: 1000, price_lunch: 2000 };

test('eachDay is inclusive and handles month ends', () => {
  assert.deepEqual(eachDay('2026-10-30', '2026-11-02'), ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
  assert.deepEqual(eachDay('2026-10-16', '2026-10-16'), ['2026-10-16']);
  assert.deepEqual(eachDay('2026-10-17', '2026-10-16'), []);
});

test('meal money multiplies plates by the per-plate rates', () => {
  assert.deepEqual(mealMoney(rates, 100, 50), { cost: 100 * 800 + 50 * 1500, charge: 100 * 1000 + 50 * 2000 });
  assert.deepEqual(mealMoney(NO_RATES, 100, 50), { cost: 0, charge: 0 });
  assert.equal(mealRate(rates, 'lunch', 'price'), 2000);
});

test('prices count as set only when something is above zero', () => {
  assert.equal(pricesSet(NO_RATES), false);
  assert.equal(pricesSet({ ...NO_RATES, price_lunch: 1 }), true);
});

test('CSV report fills gap days with zero and totals match', () => {
  const r: MealReport = {
    from: '2026-10-14', to: '2026-10-16', breakfast: 298, lunch: 0, plates: 298, serving_days: 1,
    daily: [{ date: '2026-10-16', breakfast: 298, lunch: 0 }], by_class: [{ class: 'P2', breakfast: 138, lunch: 0, plates: 138 }, { class: '', breakfast: 160, lunch: 0, plates: 160 }],
  };
  const rows = mealCsvRows(r, null, { cafe_name: 'Breen Cafe', school_name: 'Test School' } as never, rates);
  const dayRows = rows.filter((x) => typeof x[0] === 'string' && /^2026-10-1\d$/.test(x[0] as string));
  assert.equal(dayRows.length, 3);
  assert.deepEqual(dayRows[0], ['2026-10-14', 0, 0, 0]);
  assert.deepEqual(dayRows[2], ['2026-10-16', 298, 0, 298]);
  assert.deepEqual(rows.find((x) => x[0] === 'Total'), ['Total', 298, 0, 298]);
  assert.deepEqual(rows.find((x) => x[0] === 'No class'), ['No class', 160, 0, 160]);
});
