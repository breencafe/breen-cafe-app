import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDocPath, checkDoc, defaultPoLines, estimateVat, guessMime, invoiceActions, poActions, remainingQty, safeFileName, validateInvoice, validatePoLines, validateReceipt, validateVoucher, voucherActions } from '../financeUi';
import { limitedHome, limitedPathOk } from '../financeAccess';
import type { FinanceMe } from '../types';

const me = (o: Partial<FinanceMe> = {}): FinanceMe => ({ allowed: false, limited: true, role: 'manager', is_ceo: false, grants: [], branches: [1], ...o });
const acc = me({ allowed: true, limited: false, role: 'accountant' });
const ceo = me({ allowed: true, limited: false, role: 'owner', is_ceo: true, branches: [] });
const officer = me({ role: 'cashier', grants: ['procurement_officer'] });
const operator = me({ role: 'cashier', grants: ['payment_operator'] });

test('purchase order lines: only what is left, with a price', () => {
  const items = [{ id: 'a', description: 'Flour', quantity: 10, unit_price: 3000, ordered: 4 }, { id: 'b', description: 'Sugar', quantity: 5, unit_price: 4000, ordered: 5 }];
  assert.equal(remainingQty(items[0]), 6);
  const lines = defaultPoLines(items);
  assert.equal(lines.length, 1); assert.equal(lines[0].quantity, '6');
  assert.deepEqual(validatePoLines(lines), { errors: [], items: [{ requisition_item_id: 'a', quantity: 6, unit_price: 3000 }], subtotal: 18000 });
  assert.ok(validatePoLines([{ ...lines[0], quantity: '7' }]).errors[0].includes('only 6 left'));
  assert.ok(validatePoLines([{ ...lines[0], unit_price: '' }]).errors.length === 1);
  assert.deepEqual(validatePoLines([{ ...lines[0], quantity: '', unit_price: '' }]).errors, ['Add at least one item to the order.']);
  assert.equal(estimateVat(100000, true, 18), 18000); assert.equal(estimateVat(100000, false, 18), 0);
});

test('goods received: partial deliveries yes, over-delivery no', () => {
  const l = { id: 'p', description: 'Flour', ordered: 10, received: 4, qty_received: '6', qty_rejected: '' };
  assert.deepEqual(validateReceipt([l]).items, [{ po_item_id: 'p', qty_received: 6, qty_rejected: 0 }]);
  assert.deepEqual(validateReceipt([{ ...l, qty_received: '3' }]).errors, []);
  assert.ok(validateReceipt([{ ...l, qty_received: '7' }]).errors[0].includes('only 6 still due'));
  assert.ok(validateReceipt([{ ...l, qty_received: 'x' }]).errors.length === 1);
  assert.deepEqual(validateReceipt([{ ...l, qty_received: '', qty_rejected: '' }]).errors, ['Enter at least one delivered or rejected quantity.']);
  assert.equal(validateReceipt([{ ...l, qty_received: '', qty_rejected: '2' }]).items[0].qty_rejected, 2);
});

test('invoice form checks', () => {
  const ok = validateInvoice({ supplier_id: 1, location_id: 1, invoice_number: 'INV-9', invoice_date: '2026-11-01', due_date: '2026-12-01', subtotal: '100,000', vat_amount: '18,000' });
  assert.deepEqual(ok.errors, []); assert.equal(ok.total, 118000);
  const bad = validateInvoice({ supplier_id: null, location_id: null, invoice_number: ' ', invoice_date: 'x', due_date: '', subtotal: '0', vat_amount: '' });
  assert.equal(bad.errors.length, 5);
  assert.ok(validateInvoice({ supplier_id: 1, location_id: 1, invoice_number: 'a', invoice_date: '2026-11-10', due_date: '2026-11-01', subtotal: '5', vat_amount: '' }).errors[0].includes('before the invoice date'));
});

test('voucher form checks', () => {
  assert.deepEqual(validateVoucher({ amount: '50,000', method: 'bank', bank_account_id: 'x' }, 80000), { errors: [], amount: 50000 });
  assert.ok(validateVoucher({ amount: '90,000', method: 'bank', bank_account_id: 'x' }, 80000).errors[0].includes('80,000'));
  assert.equal(validateVoucher({ amount: '', method: null, bank_account_id: null }, 1).errors.length, 3);
});

test('invoice actions: only the accountant, only when it matches', () => {
  const inv = { status: 'registered', match_status: 'matched', balance: 100, location_id: 1 } as const;
  assert.equal(invoiceActions(inv, acc).verify, true);
  assert.equal(invoiceActions({ ...inv, match_status: 'discrepancy' }, acc).verify, false);
  assert.equal(invoiceActions({ ...inv, match_status: 'discrepancy' }, acc).resolve, true);
  assert.equal(invoiceActions(inv, ceo).verify, false);
  assert.equal(invoiceActions(inv, officer).verify, false);
  assert.equal(invoiceActions({ ...inv, status: 'verified' }, acc).voucher, true);
  assert.equal(invoiceActions({ ...inv, status: 'registered' }, acc).voucher, false);       // unverified invoices cannot be paid
  assert.equal(invoiceActions({ ...inv, status: 'verified', location_id: 2 }, acc).voucher, false);
  assert.equal(invoiceActions({ ...inv, status: 'paid', balance: 0 }, acc).voucher, false);
});

test('voucher actions: CEO decides, someone else pays', () => {
  const v = { status: 'pending_approval', location_id: 1, prepared_by: 'acc', approved_by: null } as const;
  assert.equal(voucherActions(v, ceo, 'ceo').decide, true);
  assert.equal(voucherActions(v, acc, 'acc').decide, false);
  assert.equal(voucherActions({ ...v, prepared_by: 'ceo' }, ceo, 'ceo').decide, false);
  assert.equal(voucherActions(v, acc, 'acc').cancel, true);
  const ap = { ...v, status: 'approved', approved_by: 'ceo' } as const;
  assert.equal(voucherActions(ap, operator, 'op').record, true);
  assert.equal(voucherActions(ap, acc, 'acc').record, false);                               // the accountant cannot record a payment
  assert.equal(voucherActions(ap, ceo, 'ceo').record, false);
  assert.equal(voucherActions(ap, me({ grants: ['payment_operator'] }), 'acc').record, false);   // preparer cannot execute
  assert.ok(voucherActions(ap, me({ grants: ['payment_operator'] }), 'acc').blockedReason);
  assert.equal(voucherActions({ ...ap, status: 'executed' }, operator, 'op').record, false);
});

test('purchase order actions', () => {
  const po: Parameters<typeof poActions>[0] = { status: 'issued', location_id: 1, deliveries: [], invoices: [] };
  assert.equal(poActions(po, officer).receive, true); assert.equal(poActions(po, officer).cancel, true);
  assert.equal(poActions(po, acc).receive, false);                                          // the accountant does not record deliveries
  assert.equal(poActions({ ...po, status: 'draft' }, officer).issue, true);
  assert.equal(poActions({ ...po, deliveries: [{}] }, officer).cancel, false);
  assert.equal(poActions({ ...po, status: 'partially_received' }, acc).close, true);
  assert.equal(poActions({ ...po, location_id: 2 }, officer).receive, false);
});

test('limited users reach only their own pages', () => {
  assert.equal(limitedPathOk('/finance/procurement/po/1', officer), true);
  assert.equal(limitedPathOk('/finance/procurement', operator), false);
  assert.equal(limitedPathOk('/finance/payments/abc', operator), true);
  assert.equal(limitedPathOk('/finance/payments', officer), false);
  assert.equal(limitedPathOk('/finance/invoices', operator), false);
  assert.equal(limitedPathOk('/finance', officer), false);
  assert.equal(limitedHome(officer), '/finance/procurement'); assert.equal(limitedHome(operator), '/finance/payments');
  assert.equal(limitedHome(me({ role: 'cashier', grants: ['requester', 'payment_operator'] })), '/finance/requisitions');
});

test('attached files: type, size and a branch-scoped path', () => {
  assert.equal(checkDoc('application/pdf', 1000), null);
  assert.ok(checkDoc('application/zip', 10)); assert.ok(checkDoc('image/png', 11 * 1024 * 1024));
  assert.equal(guessMime('Scan.JPG'), 'image/jpeg'); assert.equal(guessMime('x.exe'), '');
  assert.equal(safeFileName('../../My Receipt (1).pdf'), 'My-Receipt-1.pdf');
  const p = buildDocPath(7, 'payment_voucher', 'ab12', 'Slip 1.png');
  assert.equal(p, '7/payment_voucher/ab12-Slip-1.png'); assert.ok(!p.includes('..'));
});
