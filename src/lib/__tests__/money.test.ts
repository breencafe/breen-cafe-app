import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactUgx, discountAmount, orderTotals, resolvePayments, ugx, type PayRow } from '../money';

const row = (method: PayRow['method'], amount: string, reference = ''): PayRow => ({ id: `${method}${amount}`, method, amount, reference });

test('ugx formats whole shillings with separators', () => {
  assert.equal(ugx(1234567), 'UGX 1,234,567');
  assert.equal(ugx(0), 'UGX 0');
  assert.equal(ugx(null), 'UGX 0');
  assert.equal(ugx(-5000), '-UGX 5,000');
  assert.equal(ugx(1999.6), 'UGX 2,000');
});

test('compactUgx abbreviates thousands and millions', () => {
  assert.equal(compactUgx(950), '950');
  assert.equal(compactUgx(12_500), '13K');
  assert.equal(compactUgx(2_400_000), '2.4M');
  assert.equal(compactUgx(25_000_000), '25M');
});

test('discounts: percent, fixed, capped and empty', () => {
  assert.equal(discountAmount(50_000, { type: 'percent', value: 10 } as never), 5_000);
  assert.equal(discountAmount(50_000, { type: 'percent', value: 250 } as never), 50_000, 'percent is capped at 100');
  assert.equal(discountAmount(20_000, { type: 'fixed', value: 30_000 } as never), 20_000, 'never more than the subtotal');
  assert.equal(discountAmount(20_000, { type: 'fixed', value: -500 } as never), 0, 'negative discounts are ignored');
  assert.equal(discountAmount(20_000, null), 0);
});

test('order totals: delivery fee only applies to delivery orders', () => {
  assert.deepEqual(orderTotals(30_000, null, 5_000, 'dine_in'), { subtotal: 30_000, discount: 0, fee: 0, total: 30_000 });
  assert.deepEqual(orderTotals(30_000, null, 5_000, 'delivery'), { subtotal: 30_000, discount: 0, fee: 5_000, total: 35_000 });
  assert.equal(orderTotals(30_000, { type: 'percent', value: 10 } as never, 5_000, 'delivery').total, 32_000);
  assert.equal(orderTotals(30_000, null, -1_000, 'delivery').fee, 0, 'negative fees are ignored');
});

test('paying exact cash leaves nothing due and no change', () => {
  const r = resolvePayments([row('cash', '15000')], 15_000);
  assert.equal(r.change, 0); assert.equal(r.remaining, 0);
  assert.deepEqual(r.payments, [{ method: 'cash', amount: 15_000, reference: undefined }]);
});

test('extra cash becomes change and the recorded cash is reduced so the till balances', () => {
  const r = resolvePayments([row('cash', '20,000')], 15_000);
  assert.equal(r.change, 5_000);
  assert.equal(r.remaining, 0);
  assert.equal(r.payments.reduce((s, p) => s + p.amount, 0), 15_000);
});

test('split payment: change comes out of the cash part only', () => {
  const r = resolvePayments([row('mtn_momo', '10000', 'TX123'), row('cash', '10000')], 15_000);
  assert.equal(r.change, 5_000);
  assert.equal(r.overpaidNonCash, false);
  assert.deepEqual(r.payments.map((p) => [p.method, p.amount]), [['mtn_momo', 10_000], ['cash', 5_000]]);
  assert.equal(r.missingRef, false);
});

test('paying too much by mobile money is flagged, never turned into change', () => {
  const r = resolvePayments([row('airtel_money', '15000', 'A1')], 10_000);
  assert.equal(r.change, 0);
  assert.equal(r.overpaidNonCash, true);
});

test('mobile money without a reference is flagged', () => {
  assert.equal(resolvePayments([row('mtn_momo', '10000')], 10_000).missingRef, true);
  assert.equal(resolvePayments([row('mtn_momo', '10000', '  ')], 10_000).missingRef, true);
  assert.equal(resolvePayments([row('cash', '10000')], 10_000).missingRef, false);
});

test('part payment reports what is still owed', () => {
  const r = resolvePayments([row('cash', '5000')], 20_000);
  assert.equal(r.remaining, 15_000);
  assert.equal(r.change, 0);
});

test('blank, negative and junk amounts are ignored', () => {
  const r = resolvePayments([row('cash', ''), row('cash', 'abc'), row('cash', '-300')], 10_000);
  assert.deepEqual(r.payments, []);
  assert.equal(r.remaining, 10_000);
});
