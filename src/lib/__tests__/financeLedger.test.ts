import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journalActions, journalTotals, onNormalSide, parseStatementLines, periodActions, reconcileDiff, validateJournal } from '../financeUi';
import type { FinanceMe } from '../types';

const me = (o: Partial<FinanceMe> = {}): FinanceMe => ({ allowed: true, limited: false, role: 'accountant', is_ceo: false, grants: [], branches: [1], ...o });
const ceo = me({ role: 'owner', is_ceo: true, branches: [] });
const base = { location_id: 1, entry_date: '2026-11-10', journal_type: 'manual' as const, reference: '', description: '' };

test('a journal must balance before it can be saved', () => {
  const ok = validateJournal({ ...base, lines: [{ account_id: 'a', debit: '100,000', credit: '', description: '' }, { account_id: 'b', debit: '', credit: '100000', description: 'x' }, { account_id: null, debit: '', credit: '', description: '' }] });
  assert.deepEqual(ok.errors, []); assert.equal(ok.lines.length, 2); assert.equal(ok.totals.balanced, true);
  const off = validateJournal({ ...base, lines: [{ account_id: 'a', debit: '100', credit: '', description: '' }, { account_id: 'b', debit: '', credit: '90', description: '' }] });
  assert.equal(off.errors.length, 1); assert.ok(off.errors[0].includes('does not balance')); assert.equal(off.totals.difference, 10);
});

test('journal line mistakes are caught', () => {
  const both = validateJournal({ ...base, lines: [{ account_id: 'a', debit: '5', credit: '5', description: '' }, { account_id: 'b', debit: '', credit: '5', description: '' }] });
  assert.ok(both.errors[0].includes('either a debit or a credit'));
  const none = validateJournal({ ...base, lines: [{ account_id: 'a', debit: '', credit: '', description: '' }, { account_id: 'b', debit: '5', credit: '', description: '' }] });
  assert.ok(none.errors.some((e) => e.includes('Line 1')));
  assert.ok(validateJournal({ ...base, lines: [{ account_id: null, debit: '5', credit: '', description: '' }, { account_id: 'b', debit: '', credit: '5', description: '' }] }).errors[0].includes('choose an account'));
  assert.ok(validateJournal({ ...base, lines: [{ account_id: 'a', debit: '5', credit: '', description: '' }] }).errors.includes('A journal needs at least two lines.'));
  assert.ok(validateJournal({ ...base, location_id: null, entry_date: 'soon', lines: [] }).errors.length >= 3);
  assert.equal(journalTotals([{ debit: '0.1', credit: '' }, { debit: '0.2', credit: '' }, { debit: '', credit: '0.3' }]).balanced, true);   // no floating point drift
});

test('balances are shown on the account’s normal side', () => {
  assert.equal(onNormalSide(5000, 'debit'), 5000); assert.equal(onNormalSide(-5000, 'credit'), 5000); assert.equal(onNormalSide(-5000, 'debit'), -5000);
});

test('posted journals are reversed, never edited', () => {
  const acc = me();
  assert.deepEqual(journalActions({ status: 'draft', journal_type: 'manual', location_id: 1 }, acc), { edit: true, post: true, discard: true, reverse: false });
  assert.deepEqual(journalActions({ status: 'posted', journal_type: 'manual', location_id: 1 }, acc), { edit: false, post: false, discard: false, reverse: true });
  assert.equal(journalActions({ status: 'posted', journal_type: 'reversal', location_id: 1 }, acc).reverse, false);     // a reversal cannot be reversed
  assert.equal(journalActions({ status: 'reversed', journal_type: 'manual', location_id: 1 }, acc).reverse, false);
  assert.equal(journalActions({ status: 'posted', journal_type: 'manual', location_id: 2 }, acc).reverse, false);       // other branch
  assert.deepEqual(journalActions({ status: 'draft', journal_type: 'manual', location_id: 1 }, ceo), { edit: false, post: false, discard: false, reverse: false });   // the CEO views, the accountant books
  assert.equal(journalActions({ status: 'draft', journal_type: 'manual', location_id: 1 }, me({ role: 'manager', allowed: false })).post, false);
});

test('periods close only after they end; only the CEO re-opens', () => {
  const open = { status: 'open', end_date: '2026-10-31' } as const;
  assert.equal(periodActions(open, me(), '2026-11-24').close, true);
  assert.equal(periodActions({ ...open, end_date: '2026-11-30' }, me(), '2026-11-24').close, false);
  assert.equal(periodActions({ status: 'closed', end_date: '2026-10-31' }, me(), '2026-11-24').reopen, false);
  assert.equal(periodActions({ status: 'closed', end_date: '2026-10-31' }, ceo, '2026-11-24').reopen, true);
});

test('pasted statement lines', () => {
  const r = parseStatementLines('2026-11-02, Deposit MoMo, REF1, 250,000\n2026-11-03\tBank charge\t\t(5000)\n\n2026-11-04, Transfer to supplier, TX9, -120000');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.rows.map((x) => x.amount), [250000, -5000, -120000]);
  assert.equal(r.rows[0].reference, 'REF1'); assert.equal(r.rows[1].description, 'Bank charge');
  const bad = parseStatementLines('yesterday, x, 5\n2026-11-01, y, 0\n2026-11-01');
  assert.equal(bad.rows.length, 0); assert.equal(bad.errors.length, 3);
});

test('reconciliation arithmetic', () => {
  assert.equal(reconcileDiff(1000000, -200000, 800000), 0);        // an outstanding payment of 200,000
  assert.equal(reconcileDiff(1000000, 50000, 1000000), 50000);
  assert.equal(reconcileDiff(100.1, 0.2, 100.3), 0);
});

import { AUDIT_ENTITY_LABEL, auditLines } from '../financeUi';
test('audit lines: edits show old → new, new records show their key fields', () => {
  assert.deepEqual(auditLines({ action: 'update', changed: ['status', 'estimated_total'], old_values: { status: 'draft', estimated_total: 100 }, new_values: { status: 'submitted', estimated_total: 150 } }),
    ['status: draft → submitted', 'estimated_total: 100 → 150']);
  const ins = auditLines({ action: 'insert', changed: [], old_values: null, new_values: { id: 'x', number: 'REQ-1', note: '', created_at: 't', status: 'draft' } });
  assert.deepEqual(ins, ['number: REQ-1', 'status: draft']);
  assert.deepEqual(auditLines({ action: 'delete', changed: [], old_values: { id: 'x', name: 'Old' }, new_values: null }), ['name: Old']);
  assert.ok(auditLines({ action: 'update', changed: ['x'], old_values: { x: 'a'.repeat(200) }, new_values: { x: 'b' } })[0].includes('...'));
  assert.equal(AUDIT_ENTITY_LABEL.journal_entries, 'Journal');
});
