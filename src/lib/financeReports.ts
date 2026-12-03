import type { ApAgeing, ArAgeing, BalanceSheet, BranchProfitRow, BvaRow, CashFlow, IncomeStatement, MonthlyExp, StmtRow } from './financeTypes';
import { round2 } from './financeUi';

/** One shape for every report, so the screen, the CSV file and the printable PDF all show the same numbers. */
export type RowKind = 'section' | 'line' | 'subtotal' | 'total';
export interface ReportRow { kind: RowKind; cells: string[]; raw: (string | number)[] }
export interface ReportTable { title: string; subtitle: string; columns: string[]; rows: ReportRow[]; notes: string[] }

/** 1,250,000 and (5,000) for negatives, the way statements are written. */
export function fmt(n: number): string {
  const v = round2(n); const t = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return v < 0 ? `(${t})` : t;
}
const pctText = (part: number, whole: number) => (whole === 0 ? '' : `${Math.round((part / whole) * 100)}%`);
const sec = (label: string, cols = 1): ReportRow => ({ kind: 'section', cells: [label, ...Array(cols).fill('')], raw: [label, ...Array(cols).fill('')] });
const num = (kind: RowKind, label: string, ...vals: number[]): ReportRow => ({ kind, cells: [label, ...vals.map(fmt)], raw: [label, ...vals.map(round2)] });
const accountLines = (rows: StmtRow[], type: string): ReportRow[] => rows.filter((r) => r.account_type === type).map((r) => num('line', `${r.code}  ${r.name}`, r.amount));
const scope = (branch: string) => `${branch}. All amounts in UGX.`;

export function incomeStatementTable(d: IncomeStatement, branch: string): ReportTable {
  const rows: ReportRow[] = [sec('Revenue'), ...accountLines(d.rows, 'revenue'), num('subtotal', 'Total revenue', d.revenue),
    sec('Cost of sales'), ...accountLines(d.rows, 'cost_of_sales'), num('subtotal', 'Total cost of sales', d.cost_of_sales), num('total', 'Gross profit', d.gross_profit),
    sec('Operating expenses'), ...accountLines(d.rows, 'operating_expense'), num('subtotal', 'Total operating expenses', d.operating_expenses), num('total', 'Net profit', d.net_profit)];
  const notes = ['Taken from posted journals in the general ledger.'];
  if (d.revenue !== 0) notes.push(`Gross margin ${pctText(d.gross_profit, d.revenue)}, net margin ${pctText(d.net_profit, d.revenue)}.`);
  return { title: 'Income statement', subtitle: `${d.from} to ${d.to} · ${scope(branch)}`, columns: ['', 'Amount'], rows, notes };
}

export function balanceSheetTable(d: BalanceSheet, branch: string): ReportTable {
  const rows: ReportRow[] = [sec('Assets'), ...accountLines(d.rows, 'asset'), num('total', 'Total assets', d.assets),
    sec('Liabilities'), ...accountLines(d.rows, 'liability'), num('subtotal', 'Total liabilities', d.liabilities),
    sec('Equity'), ...accountLines(d.rows, 'equity'), num('line', 'Earnings not yet closed to equity', d.current_earnings), num('subtotal', 'Total equity', d.equity + d.current_earnings),
    num('total', 'Total liabilities and equity', d.liabilities + d.equity + d.current_earnings)];
  const notes = [d.balanced ? 'The balance sheet balances: assets equal liabilities plus equity.' : `OUT OF BALANCE by ${fmt(Math.abs(d.difference))}. Check the journals before relying on this report.`];
  return { title: 'Balance sheet', subtitle: `As at ${d.as_at} · ${scope(branch)}`, columns: ['', 'Amount'], rows, notes };
}

export function cashFlowTable(d: CashFlow, branch: string): ReportTable {
  const part = (cat: 'operating' | 'investing' | 'financing', label: string): ReportRow[] => {
    const lines = d.rows.filter((r) => r.category === cat);
    return [sec(label), ...lines.map((r) => num('line', `${r.code}  ${r.name}`, r.amount)), num('subtotal', `Net cash from ${cat} activities`, lines.reduce((s, r) => s + r.amount, 0))];
  };
  const rows: ReportRow[] = [...part('operating', 'Operating activities'), ...part('investing', 'Investing activities'), ...part('financing', 'Financing activities'),
    num('total', 'Net change in cash', d.net_change), num('line', 'Cash at the start', d.opening), num('total', 'Cash at the end', d.closing)];
  return { title: 'Cash flow statement', subtitle: `${d.from} to ${d.to} · ${scope(branch)}`, columns: ['', 'Amount'], rows,
    notes: ['Direct method: each line is cash received (positive) or paid (in brackets) on cash, bank and mobile money accounts, grouped by the account on the other side.', d.reconciles ? 'The lines add up to the movement in the cash accounts.' : 'The lines do not add up to the cash movement: check the journals.'] };
}

export function apAgeingTable(d: ApAgeing, branch: string): ReportTable {
  const rows: ReportRow[] = d.rows.map((r) => num('line', r.supplier, r.not_due, r.d1_30, r.d31_60, r.d61_90, r.d90_plus, r.total));
  const t = (k: 'not_due' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus' | 'total') => d.rows.reduce((s, r) => s + r[k], 0);
  rows.push(num('total', 'Total owed', t('not_due'), t('d1_30'), t('d31_60'), t('d61_90'), t('d90_plus'), t('total')));
  return { title: 'Accounts payable ageing', subtitle: `As at ${d.as_at} · ${scope(branch)}`, columns: ['Supplier', 'Not due', '1-30 days', '31-60 days', '61-90 days', 'Over 90 days', 'Total'], rows,
    notes: ['Supplier invoices still unpaid on that date, aged by days past the due date. Payments made after the date are not counted.'] };
}

export function arAgeingTable(d: ArAgeing, branch: string): ReportTable {
  const rows: ReportRow[] = d.rows.map((r) => num('line', r.branch, r.d0_30, r.d31_60, r.d61_90, r.d90_plus, r.total));
  const t = (k: 'd0_30' | 'd31_60' | 'd61_90' | 'd90_plus' | 'total') => d.rows.reduce((s, r) => s + r[k], 0);
  rows.push(num('total', 'Total receivable', t('d0_30'), t('d31_60'), t('d61_90'), t('d90_plus'), t('total')));
  return { title: 'Accounts receivable ageing', subtitle: `As at ${d.as_at} · ${scope(branch)}`, columns: ['Branch', '0-30 days', '31-60 days', '61-90 days', 'Over 90 days', 'Total'], rows,
    notes: ['The cafe has no customer ledger, so this is read from the receivables account itself: credits are applied to the oldest debits first and the rest is aged by transaction date.'] };
}

export function bvaTable(rows: BvaRow[], year: number, branch: string): ReportTable {
  const label = (r: BvaRow) => [r.branch, r.budget_name, [r.department, r.category, r.account_name].filter(Boolean).join(' / ')].filter(Boolean).join(' · ');
  const out: ReportRow[] = rows.map((r) => ({ kind: 'line' as const, cells: [label(r), fmt(r.revised_amount), fmt(r.committed), fmt(r.actual), fmt(r.available), r.revised_amount > 0 ? `${r.pct_used}%` : ''],
    raw: [label(r), round2(r.revised_amount), round2(r.committed), round2(r.actual), round2(r.available), r.pct_used] }));
  const s = (k: 'revised_amount' | 'committed' | 'actual' | 'available') => rows.reduce((a, r) => a + r[k], 0);
  out.push({ kind: 'total', cells: ['Total', fmt(s('revised_amount')), fmt(s('committed')), fmt(s('actual')), fmt(s('available')), pctText(s('committed') + s('actual'), s('revised_amount'))],
    raw: ['Total', round2(s('revised_amount')), round2(s('committed')), round2(s('actual')), round2(s('available')), s('revised_amount') > 0 ? Math.round(((s('committed') + s('actual')) / s('revised_amount')) * 100) : 0] });
  return { title: 'Budget versus actual', subtitle: `Financial year ${year} · ${scope(branch)}`, columns: ['Budget line', 'Budget', 'Committed', 'Actual', 'Available', 'Used'], rows: out,
    notes: ['Budget is the revised amount. Committed is approved but not yet paid. Actual is the larger of the ledger postings and completed requisitions, so nothing is counted twice.'] };
}

export function branchProfitTable(rows: BranchProfitRow[], from: string, to: string): ReportTable {
  const calc = (r: BranchProfitRow) => { const gross = r.revenue - r.cost_of_sales; const net = gross - r.operating_expenses; return { gross, net }; };
  const out: ReportRow[] = rows.map((r) => { const { gross, net } = calc(r); return { kind: 'line' as const, cells: [r.branch, fmt(r.revenue), fmt(r.cost_of_sales), fmt(gross), fmt(r.operating_expenses), fmt(net), pctText(net, r.revenue)],
    raw: [r.branch, round2(r.revenue), round2(r.cost_of_sales), round2(gross), round2(r.operating_expenses), round2(net), r.revenue ? Math.round((net / r.revenue) * 100) : 0] }; });
  const rev = rows.reduce((s, r) => s + r.revenue, 0); const cogs = rows.reduce((s, r) => s + r.cost_of_sales, 0); const ox = rows.reduce((s, r) => s + r.operating_expenses, 0);
  out.push({ kind: 'total', cells: ['All branches', fmt(rev), fmt(cogs), fmt(rev - cogs), fmt(ox), fmt(rev - cogs - ox), pctText(rev - cogs - ox, rev)],
    raw: ['All branches', round2(rev), round2(cogs), round2(rev - cogs), round2(ox), round2(rev - cogs - ox), rev ? Math.round(((rev - cogs - ox) / rev) * 100) : 0] });
  return { title: 'Branch profitability', subtitle: `${from} to ${to} · All amounts in UGX.`, columns: ['Branch', 'Revenue', 'Cost of sales', 'Gross profit', 'Expenses', 'Net profit', 'Margin'], rows: out,
    notes: ['Every branch is measured the same way, from posted journals, so the branches can be compared.'] };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function monthlyTable(d: MonthlyExp, branch: string): ReportTable {
  const rows: ReportRow[] = d.rows.map((r) => ({ kind: 'line' as const, cells: [`${r.code}  ${r.name}`, ...r.months.map(fmt), fmt(r.months.reduce((s, v) => s + v, 0))],
    raw: [`${r.code}  ${r.name}`, ...r.months.map(round2), round2(r.months.reduce((s, v) => s + v, 0))] }));
  const col = (i: number) => d.rows.reduce((s, r) => s + (r.months[i] ?? 0), 0);
  const totals = MONTHS.map((_, i) => col(i)); const all = totals.reduce((s, v) => s + v, 0);
  rows.push({ kind: 'total', cells: ['Total', ...totals.map(fmt), fmt(all)], raw: ['Total', ...totals.map(round2), round2(all)] });
  return { title: 'Monthly expenditure', subtitle: `${d.year} · ${scope(branch)}`, columns: ['Account', ...MONTHS, 'Total'], rows, notes: ['Cost of sales and operating expense accounts, by month, from posted journals.'] };
}

/* ---------- exports ---------- */
export const reportCsvRows = (t: ReportTable): (string | number)[][] => [[t.title], [t.subtitle], [], t.columns, ...t.rows.map((r) => r.raw), [], ...t.notes.map((n) => [n])];
export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A self-contained printable page: opened in the browser's print dialog, or turned into a PDF on a phone. */
export function reportHtml(t: ReportTable, preparedBy: string, when: string): string {
  const head = t.columns.map((c, i) => `<th style="text-align:${i === 0 ? 'left' : 'right'}">${escapeHtml(c)}</th>`).join('');
  const body = t.rows.map((r) => {
    const style = r.kind === 'section' ? 'font-weight:700;background:#f5eee8' : r.kind === 'total' ? 'font-weight:700;border-top:2px solid #602e0b' : r.kind === 'subtotal' ? 'font-weight:600;border-top:1px solid #999' : '';
    return `<tr style="${style}">${r.cells.map((c, i) => `<td style="text-align:${i === 0 ? 'left' : 'right'};${r.kind === 'line' && i === 0 ? 'padding-left:14px' : ''}">${escapeHtml(c)}</td>`).join('')}</tr>`;
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(t.title)}</title><style>body{font-family:Arial,Helvetica,sans-serif;color:#2b2118;margin:28px}h1{color:#602e0b;font-size:22px;margin:0 0 4px}p{margin:2px 0;color:#6b5f55;font-size:12px}table{border-collapse:collapse;width:100%;margin-top:14px;font-size:${t.columns.length > 8 ? 9 : 12}px}th{background:#602e0b;color:#fff;padding:6px 8px}td{padding:5px 8px;border-bottom:1px solid #eee}</style></head><body><h1>${escapeHtml(t.title)}</h1><p>${escapeHtml(t.subtitle)}</p><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${t.notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}<p>Prepared by ${escapeHtml(preparedBy)} · ${escapeHtml(when)} · Breen Cafe</p></body></html>`;
}
