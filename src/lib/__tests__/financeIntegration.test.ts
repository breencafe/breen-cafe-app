import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPostingRange, describeResult, reconciliation, unpostedTotal, validateGoLive, validateTransfer } from '../financeIntegration';
import type { PostingPreview } from '../financeTypes';

const preview = (o: Partial<PostingPreview> = {}): PostingPreview => ({ go_live: '2026-11-01', effective_from: '2026-11-01', days: [], source: { sales: 1000, delivery: 100, payments: 1100, refunds: 50, cogs: 400 },
  ledger: { sales: 1000, delivery: 100, refunds: 50, cogs: 400 }, unposted: { cash_sessions: 0, cash_movements: 0, purchases: 0, purchase_payments: 0, invoices: 0, payments: 0 }, errors: [], ...o });

test('default range is the last seven days, never before go-live', () => {
  const t = new Date(2026, 10, 24);
  assert.deepEqual(defaultPostingRange(t, null), { from: '2026-11-18', to: '2026-11-24' });
  assert.deepEqual(defaultPostingRange(t, '2026-11-20'), { from: '2026-11-20', to: '2026-11-24' });
  assert.deepEqual(defaultPostingRange(t, '2026-01-01'), { from: '2026-11-18', to: '2026-11-24' });
});

test('reconciliation: the ledger agrees with the till only when nothing is waiting and every difference is zero', () => {
  assert.equal(reconciliation(preview()).upToDate, true);
  const off = reconciliation(preview({ ledger: { sales: 900, delivery: 100, refunds: 50, cogs: 400 } }));
  assert.equal(off.upToDate, false); assert.equal(off.rows[0].difference, 100);
  const waiting = reconciliation(preview({ days: [{ location_id: 1, branch: 'A', date: '2026-11-02', orders: 3, sales: 10, delivery: 0, payments: 10, refunds: 0, cogs: 4, pending: true }] }));
  assert.equal(waiting.upToDate, false); assert.equal(waiting.pendingDays, 1);
});

test('unposted items are totalled', () => {
  assert.equal(unpostedTotal({ cash_sessions: 1, cash_movements: 2, purchases: 3, purchase_payments: 0, invoices: 1, payments: 1 }), 8);
});

test('posting results are explained in plain words', () => {
  assert.deepEqual(describeResult({ pos_days: 2, cash: 1, purchases: 0, invoices: 3, payments: 0, errors: 0 }), ['Posted: 2 till days, 1 cash drawer item, 3 supplier invoices.']);
  assert.deepEqual(describeResult({ pos_days: 0, cash: 0, purchases: 0, invoices: 0, payments: 0, errors: 0 }), ['Nothing new to post: the ledger was already up to date.']);
  assert.ok(describeResult({ pos_days: 1, cash: 0, purchases: 0, invoices: 0, payments: 0, errors: 2 })[1].includes('2 items could not be posted'));
  assert.deepEqual(describeResult({ pos_days: 0, cash: 0, purchases: 0, invoices: 0, payments: 0, errors: 0, note: 'Nothing before the go-live date is posted' }), ['Nothing before the go-live date is posted']);
});

test('go-live date checks', () => {
  assert.equal(validateGoLive('', '2026-11-24').ok, true);
  assert.ok(validateGoLive('soon', '2026-11-24').error);
  assert.equal(validateGoLive('2026-11-01', '2026-11-24').warning, null);
  assert.ok(validateGoLive('2026-01-01', '2026-11-24').warning);
});

test('inter-branch transfer form', () => {
  assert.deepEqual(validateTransfer({ from: 1, to: 2, amount: '50,000', description: 'Flour' }), []);
  assert.equal(validateTransfer({ from: 1, to: 1, amount: '0', description: ' ' }).length, 3);
  assert.deepEqual(validateTransfer({ from: null, to: null, amount: '5', description: 'x' }), ['Choose both branches.']);
});
