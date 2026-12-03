import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apAgeingTable, balanceSheetTable, branchProfitTable, bvaTable, cashFlowTable, escapeHtml, fmt, incomeStatementTable, monthlyTable, reportCsvRows, reportHtml } from '../financeReports';
import type { BvaRow, IncomeStatement } from '../financeTypes';

const is: IncomeStatement = { from: '2026-11-01', to: '2026-11-30', revenue: 1000000, cost_of_sales: 400000, gross_profit: 600000, operating_expenses: 250000, net_profit: 350000, rows: [
  { account_id: 'a', code: '4000', name: 'Sales', account_type: 'revenue', amount: 1000000 }, { account_id: 'b', code: '5000', name: 'COGS', account_type: 'cost_of_sales', amount: 400000 },
  { account_id: 'c', code: '6100', name: 'Rent', account_type: 'operating_expense', amount: 250000 }] };

test('number formatting: thousands, brackets for negatives', () => {
  assert.equal(fmt(1250000), '1,250,000'); assert.equal(fmt(-5000), '(5,000)'); assert.equal(fmt(0), '0'); assert.equal(fmt(10.456), '10.46');
});

test('income statement shows each section, subtotals and the margin', () => {
  const t = incomeStatementTable(is, 'All branches');
  assert.deepEqual(t.rows.map((r) => r.cells[0]), ['Revenue', '4000  Sales', 'Total revenue', 'Cost of sales', '5000  COGS', 'Total cost of sales', 'Gross profit', 'Operating expenses', '6100  Rent', 'Total operating expenses', 'Net profit']);
  assert.equal(t.rows.find((r) => r.cells[0] === 'Net profit')?.cells[1], '350,000');
  assert.ok(t.notes.some((n) => n.includes('net margin 35%')));
  assert.equal(incomeStatementTable({ ...is, revenue: 0, gross_profit: 0, net_profit: 0, rows: [] }, 'x').notes.length, 1);   // no margin when there is no revenue
});

test('balance sheet balances and says so (or warns loudly)', () => {
  const d = { as_at: '2026-11-30', assets: 500, liabilities: 200, equity: 250, current_earnings: 50, balanced: true, difference: 0, rows: [
    { account_id: '1', code: '1000', name: 'Cash', account_type: 'asset' as const, amount: 500 }, { account_id: '2', code: '2000', name: 'AP', account_type: 'liability' as const, amount: 200 }, { account_id: '3', code: '3000', name: 'Capital', account_type: 'equity' as const, amount: 250 }] };
  const t = balanceSheetTable(d, 'All'); const total = t.rows.find((r) => r.cells[0] === 'Total liabilities and equity');
  assert.equal(total?.cells[1], '500'); assert.ok(t.notes[0].includes('balances'));
  assert.ok(balanceSheetTable({ ...d, balanced: false, difference: 7 }, 'All').notes[0].includes('OUT OF BALANCE by 7'));
});

test('cash flow groups lines and ends at the closing cash', () => {
  const t = cashFlowTable({ from: 'a', to: 'b', opening: 100, net_change: 70, closing: 170, reconciles: true, rows: [
    { account_id: '1', code: '4000', name: 'Sales', category: 'operating', amount: 200 }, { account_id: '2', code: '6100', name: 'Rent', category: 'operating', amount: -100 }, { account_id: '3', code: '1500', name: 'Equipment', category: 'investing', amount: -30 }] }, 'All');
  assert.equal(t.rows.find((r) => r.cells[0] === 'Net cash from operating activities')?.cells[1], '100');
  assert.equal(t.rows.find((r) => r.cells[0] === 'Net cash from investing activities')?.cells[1], '(30)');
  assert.equal(t.rows.find((r) => r.cells[0] === 'Net cash from financing activities')?.cells[1], '0');
  assert.equal(t.rows[t.rows.length - 1].cells[1], '170');
});

test('payables ageing totals each bucket', () => {
  const t = apAgeingTable({ as_at: 'x', rows: [{ supplier_id: 1, supplier: 'A', not_due: 10, d1_30: 20, d31_60: 0, d61_90: 0, d90_plus: 5, total: 35, invoices: 2 }, { supplier_id: 2, supplier: 'B', not_due: 0, d1_30: 15, d31_60: 5, d61_90: 0, d90_plus: 0, total: 20, invoices: 1 }] }, 'All');
  assert.deepEqual(t.rows[2].raw, ['Total owed', 10, 35, 5, 0, 5, 55]);
});

test('budget versus actual: totals and percentage used', () => {
  const r = (o: Partial<BvaRow>): BvaRow => ({ id: 'x', budget_id: 'b', budget_name: 'Main', budget_status: 'active', location_id: 1, branch: 'Naalya', department: 'Kitchen', category: null, account_code: null, account_name: null,
    original_amount: 1000, revised_amount: 1000, note: '', committed: 200, req_spent: 100, ledger_actual: 300, actual: 300, available: 500, pct_used: 50, ...o });
  const t = bvaTable([r({}), r({ revised_amount: 500, committed: 0, actual: 600, available: -100, pct_used: 120 })], 2026, 'All');
  assert.equal(t.rows[0].cells[0], 'Naalya · Main · Kitchen'); assert.equal(t.rows[1].cells[4], '(100)');
  assert.deepEqual(t.rows[2].raw.slice(0, 5), ['Total', 1500, 200, 900, 400]); assert.equal(t.rows[2].cells[5], '73%');
});

test('branch profitability compares branches on the same basis', () => {
  const t = branchProfitTable([{ location_id: 1, branch: 'Naalya', revenue: 1000, cost_of_sales: 400, operating_expenses: 300 }, { location_id: 2, branch: 'Gayaza', revenue: 0, cost_of_sales: 0, operating_expenses: 50 }], 'a', 'b');
  assert.equal(t.rows[0].cells[5], '300'); assert.equal(t.rows[0].cells[6], '30%'); assert.equal(t.rows[1].cells[6], ''); assert.equal(t.rows[2].cells[5], '250');
});

test('monthly expenditure sums months and totals', () => {
  const t = monthlyTable({ year: 2026, rows: [{ code: '6100', name: 'Rent', account_type: 'operating_expense', months: [100, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50] }] }, 'All');
  assert.equal(t.columns.length, 14); assert.equal(t.rows[0].cells[13], '250'); assert.equal(t.rows[1].cells[12], '50');
});

test('exports: CSV keeps raw numbers; the printable page escapes text', () => {
  const t = incomeStatementTable(is, 'All branches');
  const csv = reportCsvRows(t); assert.equal(csv[0][0], 'Income statement'); assert.deepEqual(csv.find((r) => r[0] === 'Total revenue'), ['Total revenue', 1000000]);
  assert.equal(escapeHtml('<b>"A&B"</b>'), '&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;');
  const html = reportHtml({ ...t, title: 'T <x>' }, 'Ann <script>', 'now');
  assert.ok(html.includes('T &lt;x&gt;') && html.includes('Ann &lt;script&gt;') && !html.includes('<script>'));
});
