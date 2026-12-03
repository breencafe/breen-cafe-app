import type { Discount, OrderType, PayMethod, PaymentInput } from './types';

/** UGX has no minor unit, so every amount in the app is a whole number of shillings. */
export function ugx(n: number | null | undefined): string {
  const v = Math.round(Number(n) || 0);
  const s = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${v < 0 ? '-' : ''}UGX ${s}`;
}
export function compactUgx(n: number): string {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${(n / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 1)}M`;
  if (a >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(Math.round(n));
}

export function discountAmount(subtotal: number, d: Discount | null): number {
  if (!d || !d.value) return 0;
  const raw = d.type === 'percent' ? Math.round((subtotal * Math.min(d.value, 100)) / 100) : d.value;
  return Math.max(0, Math.min(raw, subtotal));
}
export function orderTotals(subtotal: number, d: Discount | null, deliveryFee: number, type: OrderType) {
  const discount = discountAmount(subtotal, d);
  const fee = type === 'delivery' ? Math.max(0, deliveryFee) : 0;
  return { subtotal, discount, fee, total: subtotal - discount + fee };
}

export const METHOD_LABEL: Record<PayMethod, string> = {
  cash: 'Cash', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', card: 'Card', bank: 'Bank', other: 'Other',
};
export const METHODS: PayMethod[] = ['cash', 'mtn_momo', 'airtel_money', 'card', 'bank', 'other'];
export const needsReference = (m: PayMethod) => m === 'mtn_momo' || m === 'airtel_money';

export interface PayRow { id: string; method: PayMethod; amount: string; reference: string }

/**
 * Turn the rows a cashier typed into payments to record.
 * If the customer hands over more cash than is due, the surplus is treated as change and the
 * recorded cash amount is reduced, so the till always balances to the order total.
 */
export function resolvePayments(rows: PayRow[], due: number) {
  const entered = rows.map((r) => ({ ...r, n: /^\s*-/.test(r.amount) ? 0 : Math.max(0, Math.floor(Number(r.amount.replace(/[^0-9]/g, '')) || 0)) }));
  const tendered = entered.reduce((s, r) => s + r.n, 0);
  const nonCash = entered.filter((r) => r.method !== 'cash').reduce((s, r) => s + r.n, 0);
  const cash = entered.filter((r) => r.method === 'cash').reduce((s, r) => s + r.n, 0);
  const surplus = Math.max(0, tendered - due);
  const change = Math.min(surplus, cash);               // only cash can be handed back as change
  const remaining = Math.max(0, due - (tendered - change));
  const overpaidNonCash = surplus - change > 0;          // e.g. MoMo more than the bill
  let cashLeftToCut = change;
  const payments: PaymentInput[] = [];
  for (const r of entered) {
    if (r.n <= 0) continue;
    let amount = r.n;
    if (r.method === 'cash' && cashLeftToCut > 0) { const cut = Math.min(cashLeftToCut, amount); amount -= cut; cashLeftToCut -= cut; }
    if (amount > 0) payments.push({ method: r.method, amount, reference: r.reference.trim() || undefined });
  }
  const missingRef = entered.some((r) => r.n > 0 && needsReference(r.method) && !r.reference.trim());
  return { payments, tendered, change, remaining, overpaidNonCash, missingRef, nonCash };
}