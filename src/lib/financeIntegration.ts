import { addDays, ymd } from './time';
import type { PostResult, PostingPreview } from './financeTypes';
import { isIsoDate, parseAmount, round2 } from './financeUi';

export const SOURCE_LABEL: Record<string, string> = {
  pos_day: 'Till summary', cash_session: 'Cash drawer close', cash_move: 'Cash in or out', purchase: 'Stock purchase', purchase_pay: 'Stock purchase payment',
  supplier_invoice: 'Supplier invoice', finance_payment: 'Supplier payment',
};

/** A sensible first range: the last seven days, but never before the go-live date. */
export function defaultPostingRange(today: Date, goLive: string | null): { from: string; to: string } {
  const to = ymd(today); const week = ymd(addDays(today, -6));
  return { from: goLive && goLive > week ? goLive : week, to };
}

export interface ReconRow { label: string; source: number; ledger: number; difference: number }
/** Till totals for the range against what the posted summary journals carry. All zero differences and no days waiting means the ledger agrees with the till. */
export function reconciliation(p: PostingPreview): { rows: ReconRow[]; upToDate: boolean; pendingDays: number } {
  const row = (label: string, s: number, l: number): ReconRow => ({ label, source: round2(s), ledger: round2(l), difference: round2(s - l) });
  const rows = [row('Sales (before delivery fees)', p.source.sales, p.ledger.sales), row('Delivery fees', p.source.delivery, p.ledger.delivery),
    row('Refunds', p.source.refunds, p.ledger.refunds), row('Cost of goods sold', p.source.cogs, p.ledger.cogs)];
  const pendingDays = p.days.filter((d) => d.pending).length;
  return { rows, upToDate: pendingDays === 0 && rows.every((r) => r.difference === 0), pendingDays };
}
export const unpostedTotal = (u: PostingPreview['unposted']) => u.cash_sessions + u.cash_movements + u.purchases + u.purchase_payments + u.invoices + u.payments;

export function describeResult(r: PostResult): string[] {
  if (r.note) return [r.note];
  const parts: string[] = [];
  if (r.pos_days) parts.push(`${r.pos_days} till day${r.pos_days === 1 ? '' : 's'}`);
  if (r.cash) parts.push(`${r.cash} cash drawer item${r.cash === 1 ? '' : 's'}`);
  if (r.purchases) parts.push(`${r.purchases} stock purchase item${r.purchases === 1 ? '' : 's'}`);
  if (r.invoices) parts.push(`${r.invoices} supplier invoice${r.invoices === 1 ? '' : 's'}`);
  if (r.payments) parts.push(`${r.payments} supplier payment${r.payments === 1 ? '' : 's'}`);
  const out = [parts.length ? `Posted: ${parts.join(', ')}.` : 'Nothing new to post: the ledger was already up to date.'];
  if (r.errors) out.push(`${r.errors} item${r.errors === 1 ? '' : 's'} could not be posted and ${r.errors === 1 ? 'is' : 'are'} waiting below. Fix the cause (for example a closed period), then retry.`);
  return out;
}

export function validateGoLive(text: string, todayIso: string): { ok: boolean; value: string; warning: string | null; error: string | null } {
  const t = text.trim();
  if (t === '') return { ok: true, value: '', warning: 'Posting will be switched off.', error: null };
  if (!isIsoDate(t)) return { ok: false, value: t, warning: null, error: 'Write the date as YYYY-MM-DD.' };
  const days = Math.round((Date.parse(todayIso) - Date.parse(t)) / 86400000);
  return { ok: true, value: t, error: null, warning: days > 62 ? 'That is more than two months ago. Till days from then to today become postable, and your opening balances must be dated just before it.' : null };
}

export function validateTransfer(f: { from: number | null; to: number | null; amount: string; description: string }): string[] {
  const errors: string[] = [];
  if (!f.from || !f.to) errors.push('Choose both branches.'); else if (f.from === f.to) errors.push('The two branches must be different.');
  const a = parseAmount(f.amount); if (a === null || a <= 0) errors.push('Enter the value of the stock moved.');
  if (!f.description.trim()) errors.push('Say what was moved.');
  return errors;
}
