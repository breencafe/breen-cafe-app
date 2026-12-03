import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionsFor, itemsTotal, lineTotal, parseAmount, rangeFor, stepFor, validateRequisition } from '../financeUi';
import type { FinanceMe } from '../types';
import type { ReqStatus } from '../financeTypes';

const me = (o: Partial<FinanceMe> = {}): FinanceMe => ({ allowed: true, limited: false, role: 'accountant', is_ceo: false, grants: [], branches: [1], ...o });
const req = (status: ReqStatus, o: Record<string, unknown> = {}) => ({ status, requester_id: 'req', location_id: 1, budget_exception: false, hold_from: null, ...o }) as Parameters<typeof actionsFor>[0];
const ids = (a: ReturnType<typeof actionsFor>) => a.decisions.map((d) => d.id);

test('amounts', () => {
  assert.equal(parseAmount('1,200'), 1200); assert.equal(parseAmount('2.5'), 2.5);
  assert.equal(parseAmount('-3'), null); assert.equal(parseAmount('abc'), null); assert.equal(parseAmount(''), null);
  assert.equal(lineTotal(3, 1200.5), 3601.5); assert.equal(itemsTotal([{ quantity: 2, unit_price: 500 }, { quantity: 1.5, unit_price: 1000 }]), 2500);
});

test('requisition form validation', () => {
  const ok = validateRequisition({ purpose: 'Flour', required_by: '2026-12-01', location_id: 1, items: [{ description: 'Flour', quantity: '10', unit_price: '3,000' }, { description: '', quantity: '', unit_price: '' }] }, '2026-11-24');
  assert.deepEqual(ok.errors, []); assert.equal(ok.total, 30000); assert.equal(ok.items.length, 1);
  const bad = validateRequisition({ purpose: ' ', required_by: '2026-11-01', location_id: null, items: [{ description: 'x', quantity: '0', unit_price: '5' }] }, '2026-11-24');
  assert.equal(bad.errors.length, 4);
  assert.ok(validateRequisition({ purpose: 'a', required_by: '', location_id: 1, items: [] }, '2026-11-24').errors.includes('Add at least one item.'));
});

test('dashboard date presets', () => {
  const d = new Date(2026, 10, 24);                                       // Tue 24 Nov 2026
  assert.deepEqual(rangeFor('today', d), { from: '2026-11-24', to: '2026-11-24' });
  assert.deepEqual(rangeFor('week', d), { from: '2026-11-23', to: '2026-11-24' });
  assert.deepEqual(rangeFor('month', d), { from: '2026-11-01', to: '2026-11-24' });
  assert.deepEqual(rangeFor('prev_month', d), { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(rangeFor('quarter', d), { from: '2026-10-01', to: '2026-11-24' });
  assert.deepEqual(rangeFor('year', d), { from: '2026-01-01', to: '2026-11-24' });
  assert.deepEqual(rangeFor('prev_month', new Date(2026, 0, 15)), { from: '2025-12-01', to: '2025-12-31' });
  assert.equal(rangeFor('custom', d, { from: '2026-11-10', to: '2026-11-01' }), null);
  assert.deepEqual(rangeFor('custom', d, { from: '2026-11-01', to: '2026-11-10' }), { from: '2026-11-01', to: '2026-11-10' });
});

test('workflow steps', () => {
  assert.equal(stepFor('submitted'), 'operations'); assert.equal(stepFor('accountant_verification'), 'accountant');
  assert.equal(stepFor('ceo_approval'), 'ceo'); assert.equal(stepFor('on_hold', 'accountant_verification'), 'accountant');
  assert.equal(stepFor('on_hold', 'approved'), 'ceo'); assert.equal(stepFor('procurement'), null); assert.equal(stepFor('draft'), null);
});

test('only the CEO can approve, and never their own request', () => {
  assert.deepEqual(ids(actionsFor(req('ceo_approval'), me({ is_ceo: true, role: 'owner', branches: [] }), 'ceo')), ['approve', 'return', 'reject', 'hold']);
  assert.deepEqual(ids(actionsFor(req('ceo_approval', { requester_id: 'ceo' }), me({ is_ceo: true, role: 'owner' }), 'ceo')), []);
  assert.deepEqual(ids(actionsFor(req('ceo_approval'), me(), 'acc')), []);                       // accountant has no CEO approval
});

test('an over-budget request needs a written reason to approve', () => {
  const a = actionsFor(req('ceo_approval', { budget_exception: true }), me({ is_ceo: true, role: 'owner' }), 'ceo').decisions;
  assert.equal(a.find((d) => d.id === 'approve')?.needsComment, true);
  assert.equal(a.find((d) => d.id === 'reject')?.needsComment, true);
  assert.equal(actionsFor(req('ceo_approval'), me({ is_ceo: true, role: 'owner' }), 'ceo').decisions.find((d) => d.id === 'approve')?.needsComment, false);
});

test('accountant verifies only in their branches; operations needs the reviewer permission', () => {
  assert.deepEqual(ids(actionsFor(req('accountant_verification'), me(), 'acc')), ['pass', 'return', 'reject', 'hold']);
  assert.deepEqual(ids(actionsFor(req('accountant_verification', { location_id: 2 }), me(), 'acc')), []);
  assert.deepEqual(ids(actionsFor(req('submitted'), me(), 'acc')), []);
  const ops = me({ role: 'manager', allowed: false, limited: true, grants: ['operations_reviewer'] });
  assert.deepEqual(ids(actionsFor(req('submitted'), ops, 'mgr')), ['pass', 'return', 'reject', 'hold']);
  assert.deepEqual(ids(actionsFor(req('accountant_verification'), ops, 'mgr')), []);
});

test('hold and resume', () => {
  assert.deepEqual(ids(actionsFor(req('on_hold', { hold_from: 'ceo_approval' }), me({ is_ceo: true, role: 'owner' }), 'ceo')), ['resume']);
  assert.deepEqual(ids(actionsFor(req('on_hold', { hold_from: 'accountant_verification' }), me(), 'acc')), ['resume']);
  assert.deepEqual(ids(actionsFor(req('approved'), me({ is_ceo: true, role: 'owner' }), 'ceo')), ['hold']);
});

test('requester: edit and submit drafts, revise approved ones, cannot act on own request', () => {
  const r = me({ role: 'manager', allowed: false, limited: true, grants: ['requester'] });
  const draft = actionsFor(req('draft', { requester_id: 'u1' }), r, 'u1');
  assert.equal(draft.edit && draft.submit && draft.cancel, true);
  assert.equal(actionsFor(req('submitted', { requester_id: 'u1' }), r, 'u1').edit, false);
  assert.equal(actionsFor(req('approved', { requester_id: 'u1' }), r, 'u1').revise, true);
  assert.equal(actionsFor(req('draft', { requester_id: 'other' }), r, 'u1').edit, false);
  assert.equal(actionsFor(req('draft', { requester_id: 'u1' }), me({ role: 'manager', allowed: false, grants: [] }), 'u1').edit, false);
});
