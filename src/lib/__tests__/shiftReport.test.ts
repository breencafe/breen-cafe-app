import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shiftCsvRows, shiftReportText, varianceLabel } from '../shiftReport';
import type { CashReport } from '../types';

const report: CashReport = {
  id: 7, status: 'closed', opened_at: '2026-10-16T05:00:00Z', closed_at: '2026-10-16T15:00:00Z', opened_by: 'Ana', closed_by: 'Ben',
  opening_float: 50_000, cash_sales: 300_000, cash_refunds: 10_000, pay_ins: 20_000, pay_outs: 15_000,
  expected_cash: 345_000, counted_cash: 340_000, variance: -5_000, note: 'Wrong change given',
  by_method: [{ method: 'cash', count: 20, collected: 300_000 }, { method: 'mtn_momo', count: 5, collected: 80_000 }],
  refunds_by_method: [{ method: 'cash', count: 1, amount: 10_000 }], orders: 25, gross_sales: 400_000, discounts: 12_000,
  movements: [{ id: 1, kind: 'pay_out', amount: 15_000, reason: 'Bought ice', at: '2026-10-16T08:00:00Z', by: 'Ana' }],
};

test('variance wording', () => {
  assert.equal(varianceLabel(0), 'Balanced');
  assert.equal(varianceLabel(2_500), 'Over by UGX 2,500');
  assert.equal(varianceLabel(-5_000), 'Short by UGX 5,000');
  assert.equal(varianceLabel(null), '');
});

test('the drawer arithmetic printed in the report adds up', () => {
  const { opening_float, cash_sales, cash_refunds, pay_ins, pay_outs, expected_cash, counted_cash, variance } = report;
  assert.equal(opening_float + cash_sales - cash_refunds + pay_ins - pay_outs, expected_cash);
  assert.equal((counted_cash as number) - expected_cash, variance);
});

test('text report shows the key numbers', () => {
  const t = shiftReportText(report, 'Breen Cafe');
  for (const needle of ['End of day report', 'Shift #7', 'Expected in drawer: UGX 345,000', 'Counted: UGX 340,000', 'Short by UGX 5,000', 'Bought ice', 'Wrong change given']) {
    assert.ok(t.includes(needle), `missing: ${needle}`);
  }
});

test('csv report carries pay-outs as negative amounts', () => {
  const rows = shiftCsvRows(report);
  assert.deepEqual(rows.find((r) => r[0] === 'Pay-outs'), ['Pay-outs', -15_000]);
  assert.deepEqual(rows.find((r) => r[0] === 'Expected in drawer'), ['Expected in drawer', 345_000]);
});
