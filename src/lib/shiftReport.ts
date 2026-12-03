import type { Cell } from './csvCore';
import { eat } from './csvCore';
import { METHOD_LABEL, ugx } from './money';
import type { CashReport } from './types';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const varianceLabel = (v: number | null) =>
  v == null ? '' : v === 0 ? 'Balanced' : v > 0 ? `Over by ${ugx(v)}` : `Short by ${ugx(-v)}`;

/** Plain-text end-of-day summary, good for WhatsApp or email. */
export function shiftReportText(r: CashReport, cafe: string): string {
  const L: string[] = [];
  L.push(`${cafe} · ${r.status === 'closed' ? 'End of day report' : 'Shift so far'}`);
  L.push(`${r.location ? `${r.location} · ` : ''}Shift #${r.id}`);
  L.push(`Opened ${eat(r.opened_at)} by ${r.opened_by ?? '–'}`);
  if (r.closed_at) L.push(`Closed ${eat(r.closed_at)} by ${r.closed_by ?? '–'}`);
  L.push('', 'SALES', `Orders: ${r.orders}`, `Gross sales: ${ugx(r.gross_sales)}`, `Discounts: ${ugx(r.discounts)}`);
  L.push('', 'MONEY COLLECTED');
  if (!r.by_method.length) L.push('None');
  r.by_method.forEach((m) => L.push(`${METHOD_LABEL[m.method]} (${m.count}): ${ugx(m.collected)}`));
  if (r.refunds_by_method.length) {
    L.push('', 'REFUNDS PAID');
    r.refunds_by_method.forEach((m) => L.push(`${METHOD_LABEL[m.method]} (${m.count}): ${ugx(m.amount)}`));
  }
  L.push('', 'CASH DRAWER',
    `Opening float: ${ugx(r.opening_float)}`, `+ Cash sales: ${ugx(r.cash_sales)}`, `- Cash refunds: ${ugx(r.cash_refunds)}`,
    `+ Pay-ins: ${ugx(r.pay_ins)}`, `- Pay-outs: ${ugx(r.pay_outs)}`, `= Expected in drawer: ${ugx(r.expected_cash)}`);
  if (r.counted_cash != null) L.push(`Counted: ${ugx(r.counted_cash)}`, `Result: ${varianceLabel(r.variance)}`);
  if (r.movements.length) {
    L.push('', 'PAY-INS AND PAY-OUTS');
    r.movements.forEach((m) => L.push(`${m.kind === 'pay_in' ? '+' : '-'} ${ugx(m.amount)} · ${m.reason} (${m.by})`));
  }
  if (r.note) L.push('', `Note: ${r.note}`);
  return L.join('\n');
}

/** One shift as labelled lines, for a CSV a bookkeeper can open in Excel. */
export function shiftCsvRows(r: CashReport): Cell[][] {
  const rows: Cell[][] = [
    ['End of day report', `Shift #${r.id}`, r.location ?? ''],
    ['Opened', eat(r.opened_at), r.opened_by],
    ['Closed', eat(r.closed_at), r.closed_by],
    [],
    ['Sales', 'Value'], ['Orders', r.orders], ['Gross sales (UGX)', r.gross_sales], ['Discounts (UGX)', r.discounts],
    [],
    ['Money collected', 'Payments', 'UGX'],
    ...r.by_method.map((m): Cell[] => [METHOD_LABEL[m.method], m.count, m.collected]),
    [],
    ['Refunds paid', 'Refunds', 'UGX'],
    ...r.refunds_by_method.map((m): Cell[] => [METHOD_LABEL[m.method], m.count, m.amount]),
    [],
    ['Cash drawer', 'UGX'],
    ['Opening float', r.opening_float], ['Cash sales', r.cash_sales], ['Cash refunds', -r.cash_refunds],
    ['Pay-ins', r.pay_ins], ['Pay-outs', -r.pay_outs], ['Expected in drawer', r.expected_cash],
    ['Counted', r.counted_cash], ['Variance', r.variance], ['Result', varianceLabel(r.variance)], ['Note', r.note],
    [],
    ['Pay-ins and pay-outs', 'UGX', 'Reason', 'By', 'Time'],
    ...r.movements.map((m): Cell[] => [m.kind === 'pay_in' ? 'Pay-in' : 'Pay-out', m.kind === 'pay_in' ? m.amount : -m.amount, m.reason, m.by, eat(m.at)]),
  ];
  return rows;
}

/** One row per shift. */
export function shiftsCsvRows(list: CashReport[]): Cell[][] {
  return [
    ['Shift', 'Opened', 'Closed', 'Opened by', 'Closed by', 'Orders', 'Gross sales', 'Discounts', 'Opening float', 'Cash sales', 'Cash refunds',
      'Pay-ins', 'Pay-outs', 'Expected cash', 'Counted cash', 'Variance', 'Note'],
    ...list.map((r): Cell[] => [r.id, eat(r.opened_at), eat(r.closed_at), r.opened_by, r.closed_by, r.orders, r.gross_sales, r.discounts,
      r.opening_float, r.cash_sales, r.cash_refunds, r.pay_ins, r.pay_outs, r.expected_cash, r.counted_cash, r.variance, r.note]),
  ];
}

export function shiftReportHtml(r: CashReport, cafe: string): string {
  const row = (k: string, v: string, bold = false) => `<tr${bold ? ' class="b"' : ''}><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`;
  return `<html><head><meta charset="utf-8"/><style>
body{font-family:-apple-system,Helvetica,Arial,sans-serif;padding:24px;color:#2a1a0e}
h1{font-size:20px;margin:0}h2{font-size:14px;margin:18px 0 6px;color:#602e0b}
table{width:100%;border-collapse:collapse}td{padding:5px 0;border-bottom:1px solid #e7ded2;font-size:13px}
.r{text-align:right}.b td{font-weight:700}.m{color:#7a6a5b;font-size:12px;margin-top:4px}
</style></head><body>
<h1>${esc(cafe)} · ${r.status === 'closed' ? 'End of day report' : 'Shift so far'}</h1>
<div class="m">${esc(r.location ?? '')}${r.location ? ' · ' : ''}Shift #${r.id} · opened ${eat(r.opened_at)} by ${esc(r.opened_by ?? '–')}${r.closed_at ? ` · closed ${eat(r.closed_at)} by ${esc(r.closed_by ?? '–')}` : ''}</div>
<h2>Sales</h2><table>${row('Orders', String(r.orders))}${row('Gross sales', ugx(r.gross_sales))}${row('Discounts', ugx(r.discounts))}</table>
<h2>Money collected</h2><table>${r.by_method.map((m) => row(`${METHOD_LABEL[m.method]} (${m.count})`, ugx(m.collected))).join('') || row('None', '–')}</table>
${r.refunds_by_method.length ? `<h2>Refunds paid</h2><table>${r.refunds_by_method.map((m) => row(`${METHOD_LABEL[m.method]} (${m.count})`, ugx(m.amount))).join('')}</table>` : ''}
<h2>Cash drawer</h2><table>
${row('Opening float', ugx(r.opening_float))}${row('+ Cash sales', ugx(r.cash_sales))}${row('- Cash refunds', ugx(r.cash_refunds))}
${row('+ Pay-ins', ugx(r.pay_ins))}${row('- Pay-outs', ugx(r.pay_outs))}${row('Expected in drawer', ugx(r.expected_cash), true)}
${r.counted_cash != null ? row('Counted', ugx(r.counted_cash), true) + row('Result', varianceLabel(r.variance), true) : ''}</table>
${r.movements.length ? `<h2>Pay-ins and pay-outs</h2><table>${r.movements.map((m) => row(`${m.kind === 'pay_in' ? '+' : '-'} ${m.reason} (${m.by})`, ugx(m.amount))).join('')}</table>` : ''}
${r.note ? `<h2>Note</h2><div>${esc(r.note)}</div>` : ''}
</body></html>`;
}
