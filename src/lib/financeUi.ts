import { addDays, pad, ymd } from './time';
import type { Decision, DocEntity, InvoiceStatus, ItemInput, MatchStatus, PayMethod, PoStatus, ProcItem, ReqRow, ReqStatus, VoucherStatus } from './financeTypes';
import type { FinanceMe, Role } from './types';

export const STATUS_LABEL: Record<ReqStatus, string> = {
  draft: 'Draft', submitted: 'Submitted', operations_review: 'Operations review', accountant_verification: 'Accountant verification',
  ceo_approval: 'Awaiting Manager', approved: 'Approved', procurement: 'Procurement', goods_received: 'Goods received',
  invoice_verified: 'Invoice verified', payment: 'Payment', completed: 'Completed', returned: 'Returned', rejected: 'Rejected',
  cancelled: 'Cancelled', on_hold: 'On hold',
};
export type Tone = 'neutral' | 'info' | 'warn' | 'good' | 'bad';
export function statusTone(s: ReqStatus): Tone {
  if (s === 'approved' || s === 'completed') return 'good';
  if (s === 'rejected' || s === 'cancelled') return 'bad';
  if (s === 'returned' || s === 'on_hold') return 'warn';
  if (s === 'draft') return 'neutral';
  return 'info';
}
/** Groups used by the list filters. */
export const STATUS_GROUPS: { key: string; label: string; statuses: ReqStatus[] | null }[] = [
  { key: 'all', label: 'All', statuses: null },
  { key: 'review', label: 'In review', statuses: ['submitted', 'operations_review', 'accountant_verification'] },
  { key: 'ceo', label: 'Awaiting Manager', statuses: ['ceo_approval'] },
  { key: 'approved', label: 'Approved', statuses: ['approved', 'procurement', 'goods_received', 'invoice_verified', 'payment'] },
  { key: 'attention', label: 'Needs attention', statuses: ['returned', 'on_hold'] },
  { key: 'done', label: 'Closed', statuses: ['completed', 'rejected', 'cancelled'] },
  { key: 'draft', label: 'Drafts', statuses: ['draft'] },
];

/* ---------- money in forms ---------- */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const lineTotal = (qty: number, price: number) => round2(qty * price);
export const itemsTotal = (items: Pick<ItemInput, 'quantity' | 'unit_price'>[]) => round2(items.reduce((s, i) => s + lineTotal(i.quantity, i.unit_price), 0));
export function parseAmount(text: string): number | null {
  const t = text.replace(/[,\s]/g, '');
  if (t === '' || !/^\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export interface FormItem { description: string; quantity: string; unit_price: string }
export interface FormState { purpose: string; required_by: string; items: FormItem[]; location_id: number | null }
export function validateRequisition(f: FormState, todayIso: string): { errors: string[]; items: ItemInput[]; total: number } {
  const errors: string[] = [];
  if (!f.location_id) errors.push('Choose a branch.');
  if (!f.purpose.trim()) errors.push('Say what the purchase is for.');
  if (f.required_by.trim() && !isIsoDate(f.required_by.trim())) errors.push('Write the delivery date as YYYY-MM-DD.');
  else if (f.required_by.trim() && f.required_by.trim() < todayIso) errors.push('The delivery date cannot be in the past.');
  const items: ItemInput[] = [];
  f.items.forEach((it, i) => {
    const blank = !it.description.trim() && !it.quantity.trim() && !it.unit_price.trim();
    if (blank) return;
    const q = parseAmount(it.quantity); const p = parseAmount(it.unit_price);
    if (!it.description.trim()) errors.push(`Item ${i + 1}: add a description.`);
    else if (q === null || q <= 0) errors.push(`Item ${i + 1}: quantity must be more than zero.`);
    else if (p === null) errors.push(`Item ${i + 1}: enter the unit price.`);
    else items.push({ description: it.description.trim(), quantity: q, unit_price: p });
  });
  if (items.length === 0 && !errors.some((e) => e.startsWith('Item'))) errors.push('Add at least one item.');
  return { errors, items, total: itemsTotal(items) };
}

/* ---------- date presets for the dashboard ---------- */
export type RangePreset = 'today' | 'week' | 'month' | 'prev_month' | 'quarter' | 'year' | 'custom';
export const PRESET_LABEL: Record<RangePreset, string> = {
  today: 'Today', week: 'This week', month: 'This month', prev_month: 'Previous month', quarter: 'This quarter', year: 'This year', custom: 'Custom',
};
export function rangeFor(preset: RangePreset, today: Date, custom?: { from: string; to: string }): { from: string; to: string } | null {
  const y = today.getFullYear(); const m = today.getMonth();
  switch (preset) {
    case 'today': return { from: ymd(today), to: ymd(today) };
    case 'week': return { from: ymd(addDays(today, -((today.getDay() + 6) % 7))), to: ymd(today) };      // Monday to today
    case 'month': return { from: `${y}-${pad(m + 1)}-01`, to: ymd(today) };
    case 'prev_month': { const last = new Date(y, m, 0); return { from: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-01`, to: ymd(last) }; }
    case 'quarter': return { from: `${y}-${pad(Math.floor(m / 3) * 3 + 1)}-01`, to: ymd(today) };
    case 'year': return { from: `${y}-01-01`, to: ymd(today) };
    case 'custom': return custom && isIsoDate(custom.from) && isIsoDate(custom.to) && custom.from <= custom.to ? custom : null;
  }
}

/* ---------- who can do what to a requisition (the server re-checks every one of these) ---------- */
export interface DecisionButton { id: Decision; via: 'review' | 'approve'; label: string; tone: 'good' | 'warn' | 'bad' | 'soft'; needsComment: boolean }
export interface ActionSet { edit: boolean; submit: boolean; cancel: boolean; revise: boolean; decisions: DecisionButton[] }
type ReqLike = Pick<ReqRow, 'status' | 'requester_id' | 'location_id' | 'budget_exception'> & { hold_from?: ReqStatus | null };
export type WorkStep = 'operations' | 'accountant' | 'ceo' | null;

export function stepFor(status: ReqStatus, holdFrom?: ReqStatus | null): WorkStep {
  const by = (s: ReqStatus | null | undefined): WorkStep =>
    s === 'submitted' || s === 'operations_review' ? 'operations' : s === 'accountant_verification' ? 'accountant' : s === 'ceo_approval' || s === 'approved' ? 'ceo' : null;
  return status === 'on_hold' ? by(holdFrom) : by(status);
}

export function actionsFor(req: ReqLike, me: FinanceMe, userId: string, _role?: Role): ActionSet {
  const own = req.requester_id === userId;
  const canRequest = me.grants.includes('requester');
  const editable = req.status === 'draft' || req.status === 'returned';
  const set: ActionSet = {
    edit: own && canRequest && editable, submit: own && canRequest && editable,
    cancel: (own && editable) || (me.is_ceo && (req.status === 'approved' || req.status === 'on_hold')),
    revise: own && canRequest && (req.status === 'approved' || req.status === 'procurement'),
    decisions: [],
  };
  if (own) return set;                                  // nobody works on their own request
  const branchOk = me.is_ceo || me.branches.includes(req.location_id);
  const step = stepFor(req.status, req.hold_from);
  const resume: DecisionButton = { id: 'resume', via: 'review', label: 'Resume', tone: 'good', needsComment: false };
  const hold = (via: 'review' | 'approve'): DecisionButton => ({ id: 'hold', via, label: 'Put on hold', tone: 'soft', needsComment: false });
  const ret = (via: 'review' | 'approve'): DecisionButton => ({ id: 'return', via, label: 'Return for clarification', tone: 'warn', needsComment: true });
  const rej = (via: 'review' | 'approve'): DecisionButton => ({ id: 'reject', via, label: 'Reject', tone: 'bad', needsComment: true });

  if (step === 'operations' && me.grants.includes('operations_reviewer') && branchOk) {
    set.decisions = req.status === 'on_hold' ? [resume]
      : [{ id: 'pass', via: 'review', label: 'Pass to accountant', tone: 'good', needsComment: false }, ret('review'), rej('review'), hold('review')];
  } else if (step === 'accountant' && me.role === 'accountant' && branchOk) {
    set.decisions = req.status === 'on_hold' ? [resume]
      : [{ id: 'pass', via: 'review', label: 'Verify and send to Manager', tone: 'good', needsComment: false }, ret('review'), rej('review'), hold('review')];
  } else if (step === 'ceo' && (me.is_ceo || ((me.role === 'manager' || me.grants.includes('manager_approver')) && branchOk))) {
    if (req.status === 'ceo_approval') {
      set.decisions = [{ id: 'approve', via: 'approve', label: req.budget_exception ? 'Approve despite budget' : 'Approve', tone: 'good', needsComment: req.budget_exception },
        ret('approve'), rej('approve'), hold('approve')];
    } else if (req.status === 'approved') set.decisions = [hold('approve')];
    else if (req.status === 'on_hold') set.decisions = [{ ...resume, via: 'approve' }];
  }
  return set;
}

/* =====================================================================
   Phase 5: procurement, invoices, payments
   ===================================================================== */

export const PO_LABEL: Record<PoStatus, string> = { draft: 'Draft', issued: 'Issued', partially_received: 'Part delivered', received: 'Received', closed: 'Closed', cancelled: 'Cancelled' };
export const poTone = (s: PoStatus): Tone => (s === 'received' || s === 'closed' ? 'good' : s === 'cancelled' ? 'bad' : s === 'partially_received' ? 'warn' : s === 'draft' ? 'neutral' : 'info');
export const INVOICE_LABEL: Record<InvoiceStatus, string> = { registered: 'Registered', verified: 'Verified', disputed: 'Disputed', partially_paid: 'Part paid', paid: 'Paid', cancelled: 'Cancelled' };
export const invoiceTone = (s: InvoiceStatus): Tone => (s === 'paid' ? 'good' : s === 'disputed' ? 'bad' : s === 'cancelled' ? 'neutral' : s === 'partially_paid' ? 'warn' : s === 'verified' ? 'info' : 'neutral');
export const MATCH_LABEL: Record<MatchStatus, string> = { pending: 'Not matched', matched: 'Matched', discrepancy: 'Difference found', resolved: 'Difference accepted' };
export const matchTone = (s: MatchStatus): Tone => (s === 'matched' || s === 'resolved' ? 'good' : s === 'discrepancy' ? 'bad' : 'warn');
export const VOUCHER_LABEL: Record<VoucherStatus, string> = { draft: 'Draft', pending_approval: 'Awaiting CEO', approved: 'Approved, to pay', rejected: 'Rejected', executed: 'Paid', failed: 'Failed', cancelled: 'Cancelled' };
export const voucherTone = (s: VoucherStatus): Tone => (s === 'executed' ? 'good' : s === 'rejected' || s === 'failed' ? 'bad' : s === 'cancelled' ? 'neutral' : s === 'approved' ? 'info' : 'warn');
export const METHOD_LABEL: Record<PayMethod, string> = { cash: 'Cash', bank: 'Bank transfer', mtn_momo: 'MTN Mobile Money', airtel_money: 'Airtel Money', card: 'Card', other: 'Other' };
/** Which kind of account each method may be paid from (the database enforces the same table). */
export const ACCOUNT_KIND_FOR: Record<PayMethod, ('bank' | 'cash' | 'mobile_money')[]> = {
  cash: ['cash'], bank: ['bank'], card: ['bank'], mtn_momo: ['mobile_money'], airtel_money: ['mobile_money'], other: ['bank', 'cash', 'mobile_money'],
};
export const overdueText = (days: number) => (days > 0 ? `${days} day${days === 1 ? '' : 's'} overdue` : '');

/* ---------- purchase orders ---------- */
export const remainingQty = (i: Pick<ProcItem, 'quantity' | 'ordered'>) => Math.max(0, Math.round((i.quantity - i.ordered) * 1000) / 1000);
export interface PoLine { id: string; description: string; remaining: number; quantity: string; unit_price: string }
export const defaultPoLines = (items: ProcItem[]): PoLine[] =>
  items.filter((i) => remainingQty(i) > 0).map((i) => ({ id: i.id, description: i.description, remaining: remainingQty(i), quantity: String(remainingQty(i)), unit_price: String(i.unit_price) }));
export function validatePoLines(lines: PoLine[]): { errors: string[]; items: { requisition_item_id: string; quantity: number; unit_price: number }[]; subtotal: number } {
  const errors: string[] = []; const items: { requisition_item_id: string; quantity: number; unit_price: number }[] = [];
  for (const l of lines) {
    if (!l.quantity.trim() && !l.unit_price.trim()) continue;                              // line left out of this order
    const q = parseAmount(l.quantity); const p = parseAmount(l.unit_price);
    if (q === null || q <= 0) errors.push(`${l.description}: enter a quantity.`);
    else if (q > l.remaining) errors.push(`${l.description}: only ${l.remaining} left to order.`);
    else if (p === null) errors.push(`${l.description}: enter the price.`);
    else items.push({ requisition_item_id: l.id, quantity: q, unit_price: p });
  }
  if (items.length === 0 && errors.length === 0) errors.push('Add at least one item to the order.');
  return { errors, items, subtotal: itemsTotal(items) };
}
export const estimateVat = (subtotal: number, vatRegistered: boolean, ratePct: number) => (vatRegistered ? round2((subtotal * ratePct) / 100) : 0);

/* ---------- goods received ---------- */
export interface ReceiptLine { id: string; description: string; ordered: number; received: number; qty_received: string; qty_rejected: string }
export function validateReceipt(lines: ReceiptLine[]): { errors: string[]; items: { po_item_id: string; qty_received: number; qty_rejected: number }[] } {
  const errors: string[] = []; const items: { po_item_id: string; qty_received: number; qty_rejected: number }[] = [];
  for (const l of lines) {
    const q = l.qty_received.trim() === '' ? 0 : parseAmount(l.qty_received); const r = l.qty_rejected.trim() === '' ? 0 : parseAmount(l.qty_rejected);
    if (q === null || r === null) { errors.push(`${l.description}: enter numbers only.`); continue; }
    if (q === 0 && r === 0) continue;
    if (l.received + q > l.ordered) { errors.push(`${l.description}: only ${Math.max(0, l.ordered - l.received)} still due.`); continue; }
    items.push({ po_item_id: l.id, qty_received: q, qty_rejected: r });
  }
  if (items.length === 0 && errors.length === 0) errors.push('Enter at least one delivered or rejected quantity.');
  return { errors, items };
}

/* ---------- supplier invoice form ---------- */
export interface InvoiceForm { supplier_id: number | null; invoice_number: string; invoice_date: string; due_date: string; subtotal: string; vat_amount: string; location_id: number | null }
export function validateInvoice(f: InvoiceForm): { errors: string[]; subtotal: number; vat: number; total: number } {
  const errors: string[] = [];
  const sub = parseAmount(f.subtotal); const vat = f.vat_amount.trim() === '' ? 0 : parseAmount(f.vat_amount);
  if (!f.supplier_id) errors.push('Choose the supplier.');
  if (!f.location_id) errors.push('Choose the branch.');
  if (!f.invoice_number.trim()) errors.push('Enter the supplier’s invoice number.');
  if (!isIsoDate(f.invoice_date.trim())) errors.push('Write the invoice date as YYYY-MM-DD.');
  if (f.due_date.trim() && !isIsoDate(f.due_date.trim())) errors.push('Write the due date as YYYY-MM-DD.');
  else if (f.due_date.trim() && isIsoDate(f.invoice_date.trim()) && f.due_date.trim() < f.invoice_date.trim()) errors.push('The due date cannot be before the invoice date.');
  if (sub === null || sub <= 0) errors.push('Enter the invoice amount before VAT.');
  if (vat === null) errors.push('Enter VAT as a number (or leave it empty).');
  const s = sub ?? 0; const v = vat ?? 0;
  return { errors, subtotal: s, vat: v, total: round2(s + v) };
}
export function validateVoucher(f: { amount: string; method: PayMethod | null; bank_account_id: string | null }, available: number): { errors: string[]; amount: number } {
  const errors: string[] = []; const a = parseAmount(f.amount);
  if (a === null || a <= 0) errors.push('Enter the amount to pay.');
  else if (a > available) errors.push(`The most that can be paid now is UGX ${available.toLocaleString('en-US')}.`);
  if (!f.method) errors.push('Choose how it will be paid.');
  if (!f.bank_account_id) errors.push('Choose the account the money leaves from.');
  return { errors, amount: a ?? 0 };
}

/* ---------- who can do what (the database re-checks all of it) ---------- */
const isAcc = (me: FinanceMe) => me.role === 'accountant';
const atBranch = (me: FinanceMe, loc: number) => me.is_ceo || me.branches.includes(loc);
export const isOfficer = (me: FinanceMe, loc: number) => me.grants.includes('procurement_officer') && atBranch(me, loc);
export const isOperator = (me: FinanceMe, loc: number) => me.grants.includes('payment_operator') && atBranch(me, loc);

export function poActions(po: { status: PoStatus; location_id: number; deliveries: unknown[]; invoices: unknown[] }, me: FinanceMe) {
  const officer = isOfficer(me, po.location_id);
  return {
    issue: officer && po.status === 'draft',
    receive: officer && (po.status === 'issued' || po.status === 'partially_received'),
    cancel: (officer || me.is_ceo) && (po.status === 'draft' || po.status === 'issued') && po.deliveries.length === 0 && po.invoices.length === 0,
    close: (officer || (isAcc(me) && atBranch(me, po.location_id))) && po.status === 'partially_received',
    attach: officer || (isAcc(me) && atBranch(me, po.location_id)),
  };
}
export function invoiceActions(inv: { status: InvoiceStatus; match_status: MatchStatus; balance: number; location_id: number }, me: FinanceMe) {
  const acc = isAcc(me) && atBranch(me, inv.location_id);
  const open = inv.status === 'registered' || inv.status === 'disputed' || inv.status === 'verified';
  return {
    verify: acc && inv.status === 'registered' && (inv.match_status === 'matched' || inv.match_status === 'resolved'),
    resolve: acc && (inv.status === 'registered' || inv.status === 'disputed') && (inv.match_status === 'discrepancy' || inv.match_status === 'pending' || inv.status === 'disputed'),
    dispute: acc && open && inv.status !== 'disputed',
    voucher: acc && (inv.status === 'verified' || inv.status === 'partially_paid') && inv.balance > 0,
    attach: acc || me.is_ceo,
  };
}
export function voucherActions(v: { status: VoucherStatus; location_id: number; prepared_by: string; approved_by: string | null }, me: FinanceMe, userId: string) {
  const acc = isAcc(me) && atBranch(me, v.location_id);
  return {
    decide: me.is_ceo && v.status === 'pending_approval' && v.prepared_by !== userId,
    cancel: acc && (v.status === 'pending_approval' || v.status === 'approved'),
    record: isOperator(me, v.location_id) && v.status === 'approved' && userId !== v.prepared_by && userId !== v.approved_by,
    attach: (acc || isOperator(me, v.location_id)) && (v.status === 'pending_approval' || v.status === 'approved'),
    blockedReason: isOperator(me, v.location_id) && v.status === 'approved' && (userId === v.prepared_by || userId === v.approved_by)
      ? 'You prepared or approved this payment, so someone else must execute it.' : null,
  };
}

/* ---------- attached files ---------- */
export const ALLOWED_DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const MAX_DOC_BYTES = 10 * 1024 * 1024;
export function checkDoc(mime: string, size: number): string | null {
  if (!ALLOWED_DOC_TYPES.includes(mime)) return 'Only PDF, JPG, PNG or WebP files can be attached.';
  if (size > MAX_DOC_BYTES) return 'That file is larger than 10 MB.';
  return null;
}
export const safeFileName = (name: string) => {
  const cleaned = name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-').replace(/\.{2,}/g, '.').replace(/^\.+/, '');
  return (cleaned || 'file').slice(-80);
};
/** {branch id}/{record type}/{unique}-{name}: the branch folder is what the storage rules check. */
export const buildDocPath = (loc: number, entity: DocEntity, unique: string, name: string) => `${loc}/${entity}/${unique}-${safeFileName(name)}`;
export const guessMime = (name: string) => {
  const n = name.toLowerCase();
  return n.endsWith('.pdf') ? 'application/pdf' : n.endsWith('.png') ? 'image/png' : n.endsWith('.webp') ? 'image/webp' : n.endsWith('.jpg') || n.endsWith('.jpeg') ? 'image/jpeg' : '';
};

/* =====================================================================
   Phase 6: ledger
   ===================================================================== */
import type { AccountType, JournalStatus, JournalType } from './financeTypes';

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  asset: 'Assets', liability: 'Liabilities', equity: 'Equity', revenue: 'Revenue', cost_of_sales: 'Cost of sales', operating_expense: 'Operating expenses',
};
export const ACCOUNT_TYPES: AccountType[] = ['asset', 'liability', 'equity', 'revenue', 'cost_of_sales', 'operating_expense'];
export const JOURNAL_TYPE_LABEL: Record<JournalType, string> = {
  manual: 'Manual', purchase: 'Purchase', sales: 'Sales', cash_receipt: 'Cash receipt', cash_payment: 'Cash payment', bank: 'Bank', depreciation: 'Depreciation',
  adjustment: 'Adjustment', reversal: 'Reversal', opening: 'Opening balance',
};
/** Types a person can create by hand (reversals are made with the Reverse button). */
export const MANUAL_JOURNAL_TYPES: JournalType[] = ['manual', 'adjustment', 'depreciation', 'opening', 'cash_receipt', 'cash_payment', 'bank', 'purchase', 'sales'];
export const JOURNAL_STATUS_LABEL: Record<JournalStatus, string> = { draft: 'Draft', posted: 'Posted', reversed: 'Reversed' };
export const journalTone = (s: JournalStatus): Tone => (s === 'posted' ? 'good' : s === 'reversed' ? 'warn' : 'neutral');

/** A balance shown on the side the account normally carries (assets and expenses: debit; the rest: credit). */
export const onNormalSide = (balance: number, normal: 'debit' | 'credit') => round2(normal === 'debit' ? balance : -balance);

export interface JLine { account_id: string | null; debit: string; credit: string; description: string }
export interface JournalForm { location_id: number | null; entry_date: string; journal_type: JournalType; reference: string; description: string; lines: JLine[] }
export function journalTotals(lines: Pick<JLine, 'debit' | 'credit'>[]) {
  const debit = round2(lines.reduce((s, l) => s + (parseAmount(l.debit) ?? 0), 0));
  const credit = round2(lines.reduce((s, l) => s + (parseAmount(l.credit) ?? 0), 0));
  return { debit, credit, difference: round2(debit - credit), balanced: debit === credit && debit > 0 };
}
export function validateJournal(f: JournalForm): { errors: string[]; lines: { account_id: string; debit: number; credit: number; description: string; cost_centre: string }[]; totals: ReturnType<typeof journalTotals> } {
  const errors: string[] = []; const out: { account_id: string; debit: number; credit: number; description: string; cost_centre: string }[] = [];
  if (!f.location_id) errors.push('Choose the branch.');
  if (!isIsoDate(f.entry_date.trim())) errors.push('Write the transaction date as YYYY-MM-DD.');
  f.lines.forEach((l, i) => {
    const blank = !l.account_id && !l.debit.trim() && !l.credit.trim();
    if (blank) return;
    const d = l.debit.trim() ? parseAmount(l.debit) : 0; const c = l.credit.trim() ? parseAmount(l.credit) : 0;
    if (!l.account_id) errors.push(`Line ${i + 1}: choose an account.`);
    else if (d === null || c === null) errors.push(`Line ${i + 1}: amounts must be numbers.`);
    else if ((d > 0) === (c > 0)) errors.push(`Line ${i + 1}: enter either a debit or a credit, not both and not neither.`);
    else out.push({ account_id: l.account_id, debit: d, credit: c, description: l.description.trim(), cost_centre: '' });
  });
  if (out.length < 2 && !errors.some((e) => e.startsWith('Line'))) errors.push('A journal needs at least two lines.');
  const totals = journalTotals(out.map((l) => ({ debit: String(l.debit), credit: String(l.credit) })));
  if (out.length >= 2 && !totals.balanced) errors.push(`The journal does not balance: debits ${totals.debit.toLocaleString('en-US')} and credits ${totals.credit.toLocaleString('en-US')} differ by ${Math.abs(totals.difference).toLocaleString('en-US')}.`);
  return { errors, lines: out, totals };
}

export function journalActions(j: { status: JournalStatus; journal_type: JournalType; location_id: number }, me: FinanceMe) {
  const acc = isAcc(me) && atBranch(me, j.location_id);
  return {
    edit: acc && j.status === 'draft', post: acc && j.status === 'draft', discard: acc && j.status === 'draft',
    reverse: acc && j.status === 'posted' && j.journal_type !== 'reversal',
  };
}
export function periodActions(p: { status: 'open' | 'closed'; end_date: string }, me: FinanceMe, todayIso: string) {
  return { close: (isAcc(me) || me.is_ceo) && p.status === 'open' && p.end_date < todayIso, reopen: me.is_ceo && p.status === 'closed' };
}

/* ---------- bank statement lines pasted from a spreadsheet or SMS export ---------- */
export function parseStatementLines(text: string): { rows: { txn_date: string; description: string; reference: string; amount: number }[]; errors: string[] } {
  const rows: { txn_date: string; description: string; reference: string; amount: number }[] = []; const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim(); if (!line) return;
    const parts = line.includes('\t') ? line.split('\t') : line.split(',');
    const t = parts.map((x) => x.trim());
    // a comma-separated amount such as 1,250,000 arrives as 1 | 250 | 000: join the thousands groups back together
    while (!line.includes('\t') && t.length >= 3 && /^\d{3}(\.\d+)?$/.test(t[t.length - 1]) && /^[(-]?\d{1,3}$/.test(t[t.length - 2])) { const last = t.pop() as string; t[t.length - 1] += last; }
    const date = t[0]; const amtText = t[t.length - 1].replace(/[\s,]/g, '');
    const neg = /^\(.*\)$/.test(amtText) || amtText.startsWith('-'); const num = Number(amtText.replace(/[()\-]/g, ''));
    if (!isIsoDate(date) || t.length < 2 || !Number.isFinite(num) || num === 0 || amtText === '') { errors.push(`Line ${i + 1}: use  date, description, reference, amount  (date as YYYY-MM-DD).`); return; }
    const mid = t.slice(1, -1);
    rows.push({ txn_date: date, description: mid[0] ?? '', reference: mid.slice(1).join(' '), amount: neg ? -num : num });
  });
  return { rows, errors };
}
/** Statement balance + items in the books but not yet on the statement should equal the book balance. */
export const reconcileDiff = (statementBalance: number, outstanding: number, book: number) => round2(statementBalance + outstanding - book);

/* ---------- Phase 7: audit viewer ---------- */
export const AUDIT_ENTITY_LABEL: Record<string, string> = {
  requisitions: 'Requisition', requisition_items: 'Requisition item', approvals: 'Decision', supplier_quotations: 'Quotation', purchase_orders: 'Purchase order', purchase_order_items: 'Order item',
  goods_received: 'Delivery', goods_received_items: 'Delivery item', supplier_invoices: 'Supplier invoice', payment_vouchers: 'Payment voucher', payments: 'Payment', payment_allocations: 'Payment allocation',
  journal_entries: 'Journal', journal_lines: 'Journal line', accounting_periods: 'Accounting period', chart_of_accounts: 'Account', budgets: 'Budget', budget_lines: 'Budget line',
  bank_accounts: 'Payment account', bank_transactions: 'Statement line', bank_reconciliations: 'Reconciliation', suppliers: 'Supplier', user_roles: 'Finance permission',
  user_branch_access: 'Branch access', settings: 'Policy setting', documents: 'Attached file', departments: 'Department', expense_categories: 'Expense category',
};
export const AUDIT_FILTERS: { key: string; label: string; entities: string[] | null }[] = [
  { key: 'all', label: 'Everything', entities: null },
  { key: 'req', label: 'Requisitions', entities: ['requisitions', 'requisition_items', 'approvals'] },
  { key: 'proc', label: 'Procurement', entities: ['supplier_quotations', 'purchase_orders', 'purchase_order_items', 'goods_received', 'goods_received_items', 'suppliers'] },
  { key: 'pay', label: 'Invoices and payments', entities: ['supplier_invoices', 'payment_vouchers', 'payments', 'payment_allocations', 'documents', 'bank_accounts'] },
  { key: 'ledger', label: 'Ledger', entities: ['journal_entries', 'journal_lines', 'accounting_periods', 'chart_of_accounts', 'bank_transactions', 'bank_reconciliations'] },
  { key: 'budget', label: 'Budgets', entities: ['budgets', 'budget_lines'] },
  { key: 'access', label: 'Permissions and policy', entities: ['user_roles', 'user_branch_access', 'settings'] },
];
const short = (v: unknown): string => { const t = v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '—'); return t.length > 60 ? `${t.slice(0, 57)}...` : t; };
/** What changed, in plain lines: "status: draft → submitted" for edits, the key fields for new or removed records. */
export function auditLines(row: { action: string; changed: string[]; old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null }, max = 12): string[] {
  const o = row.old_values ?? {}; const n = row.new_values ?? {};
  if (row.action === 'update') return row.changed.slice(0, max).map((k) => `${k}: ${short(o[k])} → ${short(n[k])}`);
  const src = row.action === 'delete' ? o : n;
  return Object.keys(src).filter((k) => !['id', 'created_at', 'updated_at'].includes(k) && src[k] !== '' && src[k] !== null).slice(0, max).map((k) => `${k}: ${short(src[k])}`);
}

/** VAT rate typed by the owner: 0 to 99.99 with at most two decimals (the same rule the database enforces). Returns the cleaned text, or null. */
export function parseVatRate(text: string): string | null {
  const t = text.trim().replace(/%$/, '').trim();
  if (!/^[0-9]{1,2}(\.[0-9]{1,2})?$/.test(t)) return null;
  return String(Number(t));      // "18.0" -> "18", "07" -> "7"
}
