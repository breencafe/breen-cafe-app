import test from 'node:test';
import assert from 'node:assert/strict';
import { PACK_LIMITS, auditSheet, buildAuditorPack, journalsSheet, ledgerSheet, mapLimit, trialBalanceSheet, vatSheet, type PackApi } from '../auditorPack';
import { exportAuditorPackXlsx } from '../xlsxEngine';
import type { AuditRow, JournalDetail, JournalRow, Ledger } from '../financeTypes';

const head = (i: number): JournalRow => ({ id: `j${i}`, number: `JV-${i}`, entry_date: '2026-11-05', journal_type: 'sales', reference: '', description: 'Sales', location_id: 1, location_name: 'Naalya', status: 'posted', source_type: null, reverses_id: null, amount: 1000, created_by_name: 'A' });
const detail = (id: string): JournalDetail => ({
  id, number: `JV-${id}`, entry_date: '2026-11-05', journal_type: 'sales', reference: 'R1', description: 'Day sales', location_id: 1, location_name: 'Naalya', status: 'posted', source_type: null,
  created_by_name: 'Ann', posted_by_name: 'Bob', posted_at: null, reverses_id: null, reverses_number: null, reversed_by: null,
  lines: [{ id: 'l1', line_no: 1, account_id: 'a1', code: '1000', name: 'Cash', debit: 1000, credit: 0, description: '', cost_centre: '' }, { id: 'l2', line_no: 2, account_id: 'a2', code: '4000', name: 'Sales', debit: 0, credit: 1000, description: '', cost_centre: '' }],
});

const auditRow = (i: number): AuditRow => ({ id: `a${i}`, at: '2026-11-05T09:00:00Z', action: i % 2 ? 'update' : 'insert', entity: 'payment_vouchers', record_id: `r${i}`, location_id: 1, branch: 'Naalya', user_name: 'Ann', changed: ['status', 'amount'], old_values: null, new_values: null });

function fakeApi(journalCount: number, calls: string[] = [], auditCount = 3): PackApi {
  const heads = Array.from({ length: journalCount }, (_, i) => head(i + 1));
  return {
    incomeStatement: async () => ({ from: '2026-11-01', to: '2026-11-30', revenue: 1000, cost_of_sales: 0, gross_profit: 1000, operating_expenses: 0, net_profit: 1000, rows: [] }) as never,
    balanceSheet: async () => ({ as_at: '2026-11-30', assets: 1000, liabilities: 0, equity: 1000, rows: [] }) as never,
    apAgeing: async () => ({ as_at: '2026-11-30', rows: [], totals: {} }) as never,
    arAgeing: async () => ({ as_at: '2026-11-30', rows: [], totals: {} }) as never,
    trialBalance: async () => ({ as_at: '2026-11-30', total_debit: 1000, total_credit: 1000, balanced: true, rows: [
      { account_id: 'a1', code: '1000', name: 'Cash', account_type: 'asset', debit: 1000, credit: 0 },
      { account_id: 'a9', code: '9999', name: 'Unused', account_type: 'asset', debit: 0, credit: 0 }] }),
    journals: async (a) => { calls.push(`list@${a.offset}`); const o = a.offset ?? 0; return { total: heads.length, rows: heads.slice(o, o + (a.limit ?? 20)) }; },
    journalGet: async (id) => { calls.push('get'); return detail(id); },
    ledger: async (id) => ({ account: { id, code: '1000', name: 'Cash', normal_balance: 'debit' }, opening: 0, rows: [{ entry_id: 'e', date: '2026-11-05', number: 'JV-1', reference: '', description: 'Sales', location_id: 1, debit: 1000, credit: 0, balance: 1000 }] }) as Ledger,
    audit: async (a) => { calls.push(`audit@${a.offset}`); const all = Array.from({ length: auditCount }, (_, i) => auditRow(i + 1)); const o = a.offset ?? 0; return { total: all.length, rows: all.slice(o, o + (a.limit ?? 25)) }; },
    vatReport: async () => ({ from: '2026-11-01', to: '2026-11-30', vat_rate_pct: 18, gross_sales: 118000, output_vat: 18000, input_vat: 3000, net_vat_payable: 15000 }),
  };
}
const opts = { from: '2026-11-01', to: '2026-11-30', location: null, branchLabel: 'All branches', preparedBy: 'Tester', generatedAt: 'now' };

test('the pack has every sheet an auditor asks for', async () => {
  const { sheets, notes } = await buildAuditorPack(fakeApi(3), opts);
  assert.deepEqual(sheets.map((s) => s.name), ['About', 'Trial Balance', 'General Ledger', 'Journals', 'Income Statement', 'Balance Sheet', 'AP Ageing', 'AR Ageing', 'VAT', 'Audit Trail']);
  assert.equal(notes.length, 0);
  const journals = sheets.find((s) => s.name === 'Journals')!;
  assert.equal(journals.rows.length, 6, '3 journals x 2 lines');
  // accounts with no movement get no ledger: only account a1 appears
  const ledger = sheets.find((s) => s.name === 'General Ledger')!;
  assert.equal(ledger.rows.length, 2, 'opening row + one posting');
});

test('amounts are numbers, not formatted text, so auditors can sum them', async () => {
  const { sheets } = await buildAuditorPack(fakeApi(1), opts);
  const tb = sheets.find((s) => s.name === 'Trial Balance')!;
  assert.equal(typeof tb.rows[0][3], 'number');
  assert.equal(vatSheet({ from: 'a', to: 'b', vat_rate_pct: 18, gross_sales: 1, output_vat: 2, input_vat: 3, net_vat_payable: -1 }).rows.at(-1)?.[0], 'VAT refundable');
});

test('journals are paged 100 at a time and capped with a note', async () => {
  const calls: string[] = [];
  const { sheets, notes } = await buildAuditorPack(fakeApi(PACK_LIMITS.journals + 250, calls), opts);
  assert.equal(calls.filter((c) => c === 'get').length, PACK_LIMITS.journals);
  assert.ok(calls.includes('list@100'));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /first 1500 of 1750/);
  assert.ok(sheets[0].rows.some((r) => r[0] === 'Note'), 'the note is also in the workbook');
});

test('the finished workbook opens as a zip with every sheet', async () => {
  const { sheets } = await buildAuditorPack(fakeApi(2), opts);
  const bytes = exportAuditorPackXlsx(sheets);
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');
  const text = Buffer.from(bytes).toString('latin1');
  for (const name of ['General Ledger', 'Journals', 'Trial Balance', 'VAT', 'Audit Trail']) assert.ok(text.includes(name), name);
});

test('mapLimit keeps order and never exceeds the limit', async () => {
  let active = 0; let peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active--; return x * 2; });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14]);
  assert.ok(peak <= 3);
  assert.equal(trialBalanceSheet({ as_at: 'x', rows: [], total_debit: 1, total_credit: 2, balanced: false }).rows.at(-1)?.[1], 'TRIAL BALANCE DOES NOT AGREE');
  assert.equal(ledgerSheet([]).rows.length + journalsSheet([]).rows.length, 0);
});

test('the audit trail sheet lists changed fields only for updates and is capped with a note', async () => {
  const sheet = auditSheet([auditRow(1), auditRow(2)]);
  assert.equal(sheet.rows[0][1], 'update'); assert.equal(sheet.rows[0][6], 'status, amount');
  assert.equal(sheet.rows[1][6], '', 'an insert has no changed-field list');
  const calls: string[] = [];
  const { sheets, notes } = await buildAuditorPack(fakeApi(1, calls, PACK_LIMITS.audit + 120), opts);
  assert.equal(sheets.find((s) => s.name === 'Audit Trail')!.rows.length, PACK_LIMITS.audit);
  assert.ok(notes.some((n) => /newest 2000 of 2120 audit entries/.test(n)));
});
