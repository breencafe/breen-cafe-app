import type { ApAgeing, ArAgeing, AuditRow, BalanceSheet, IncomeStatement, JournalDetail, JournalRow, Ledger, Page, TrialBalance, VatReport } from './financeTypes';
import { apAgeingTable, arAgeingTable, balanceSheetTable, incomeStatementTable, ReportTable } from './financeReports';
import type { AuditorSheetInput } from './xlsxEngine';
import { round2 } from './financeUi';

/** The calls the pack needs; `fin` satisfies this, and tests pass a fake. */
export interface PackApi {
  incomeStatement(from: string, to: string, location: number | null): Promise<IncomeStatement>;
  balanceSheet(asAt: string, location?: number | null): Promise<BalanceSheet>;
  apAgeing(asAt: string | null, location?: number | null): Promise<ApAgeing>;
  arAgeing(asAt: string | null, location?: number | null): Promise<ArAgeing>;
  trialBalance(to: string, location?: number | null): Promise<TrialBalance>;
  journals(a: { statuses?: string[] | null; location?: number | null; from?: string | null; to?: string | null; limit?: number; offset?: number }): Promise<Page<JournalRow>>;
  journalGet(id: string): Promise<JournalDetail>;
  ledger(account: string, from: string, to: string, location?: number | null): Promise<Ledger>;
  vatReport(from: string, to: string, location?: number | null): Promise<VatReport>;
  audit(a: { from?: string | null; to?: string | null; limit?: number; offset?: number }): Promise<Page<AuditRow>>;
}

export interface PackOptions { from: string; to: string; location: number | null; branchLabel: string; preparedBy: string; generatedAt: string }

export const PACK_LIMITS = { journals: 1500, accounts: 250, audit: 2000, parallel: 6, page: 100 } as const;

/** Runs `fn` over `items` with at most `n` in flight, keeping the original order. */
export async function mapLimit<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  return out;
}

type Cell = string | number | boolean | null | undefined;
const tableSheet = (name: string, t: ReportTable): AuditorSheetInput => ({
  name, columns: t.columns.map((c, i) => c || (i === 0 ? 'Account / line' : 'Amount')),
  rows: t.rows.map((r) => r.raw as Cell[]),
});

export function trialBalanceSheet(tb: TrialBalance): AuditorSheetInput {
  const rows: Cell[][] = tb.rows.map((r) => [r.code, r.name, r.account_type.replace(/_/g, ' '), round2(r.debit), round2(r.credit)]);
  rows.push(['', 'TOTAL', '', round2(tb.total_debit), round2(tb.total_credit)]);
  rows.push(['', tb.balanced ? 'Trial balance agrees' : 'TRIAL BALANCE DOES NOT AGREE', '', '', '']);
  return { name: 'Trial Balance', columns: ['Code', 'Account', 'Type', 'Debit', 'Credit'], rows };
}

export function ledgerSheet(ledgers: Ledger[]): AuditorSheetInput {
  const rows: Cell[][] = [];
  for (const l of ledgers) {
    const a = l.account;
    rows.push([a.code, a.name, '', 'Opening balance', '', '', '', '', round2(l.opening)]);
    for (const r of l.rows) rows.push([a.code, a.name, r.date, r.number, r.reference, r.description, round2(r.debit), round2(r.credit), round2(r.balance)]);
  }
  return { name: 'General Ledger', columns: ['Code', 'Account', 'Date', 'Journal', 'Reference', 'Description', 'Debit', 'Credit', 'Balance'], rows };
}

export function journalsSheet(journals: JournalDetail[]): AuditorSheetInput {
  const rows: Cell[][] = [];
  for (const j of journals) {
    for (const l of j.lines) {
      rows.push([j.number, j.entry_date, j.journal_type.replace(/_/g, ' '), j.status, j.location_name, j.reference, j.description,
        l.code, l.name, round2(l.debit), round2(l.credit), l.description, j.created_by_name ?? '', j.posted_by_name ?? '', j.reverses_number ?? '']);
    }
  }
  return { name: 'Journals', columns: ['Journal', 'Date', 'Type', 'Status', 'Branch', 'Reference', 'Narration', 'Code', 'Account', 'Debit', 'Credit', 'Line note', 'Prepared by', 'Posted by', 'Reverses'], rows };
}

export function vatSheet(v: VatReport): AuditorSheetInput {
  return {
    name: 'VAT', columns: ['Item', 'Amount (UGX)'],
    rows: [['Period', `${v.from} to ${v.to}`], ['VAT rate %', v.vat_rate_pct], ['Gross sales (VAT included)', round2(v.gross_sales)], ['Output VAT', round2(v.output_vat)],
      ['Input VAT', round2(v.input_vat)], [v.net_vat_payable >= 0 ? 'VAT payable' : 'VAT refundable', round2(Math.abs(v.net_vat_payable))]],
  };
}

export function auditSheet(rows: AuditRow[]): AuditorSheetInput {
  return {
    name: 'Audit Trail', columns: ['When', 'Action', 'Record type', 'Record id', 'Branch', 'User', 'Fields changed'],
    rows: rows.map((r) => [r.at, r.action, r.entity.replace(/_/g, ' '), r.record_id, r.branch ?? '', r.user_name ?? '', r.action === 'update' ? r.changed.join(', ') : '']),
  };
}

/** Collects everything an auditor asks for into sheets: ledger, journals, trial balance, statements, ageing and VAT. */
export async function buildAuditorPack(api: PackApi, o: PackOptions): Promise<{ sheets: AuditorSheetInput[]; notes: string[] }> {
  const loc = o.location;
  const notes: string[] = [];
  const [inc, bal, ap, ar, tb, vat] = await Promise.all([
    api.incomeStatement(o.from, o.to, loc), api.balanceSheet(o.to, loc), api.apAgeing(o.to, loc), api.arAgeing(o.to, loc), api.trialBalance(o.to, loc), api.vatReport(o.from, o.to, loc),
  ]);

  // journals in the period, page by page (the server returns at most 100 a page)
  const heads: JournalRow[] = [];
  let total = 0;
  for (let offset = 0; heads.length < PACK_LIMITS.journals; offset += PACK_LIMITS.page) {
    const page = await api.journals({ statuses: ['posted', 'reversed'], location: loc, from: o.from, to: o.to, limit: PACK_LIMITS.page, offset });
    total = page.total;
    heads.push(...page.rows);
    if (page.rows.length < PACK_LIMITS.page || heads.length >= page.total) break;
  }
  const picked = heads.slice(0, PACK_LIMITS.journals);
  if (total > picked.length) notes.push(`Only the first ${picked.length} of ${total} journals are included. Narrow the period to export the rest.`);
  const journals = await mapLimit(picked, PACK_LIMITS.parallel, (h) => api.journalGet(h.id));

  // a ledger for every account that has movement or a balance at the end of the period
  const active = tb.rows.filter((r) => round2(r.debit) !== 0 || round2(r.credit) !== 0);
  const accounts = active.slice(0, PACK_LIMITS.accounts);
  if (active.length > accounts.length) notes.push(`Ledgers for ${accounts.length} of ${active.length} accounts are included.`);
  const ledgers = await mapLimit(accounts, PACK_LIMITS.parallel, (a) => api.ledger(a.account_id, o.from, o.to, loc));

  // the finance audit trail for the period, newest first (the audit trail cannot be edited, so this is evidence)
  const trail: AuditRow[] = [];
  let trailTotal = 0;
  for (let offset = 0; trail.length < PACK_LIMITS.audit; offset += PACK_LIMITS.page) {
    const page = await api.audit({ from: o.from, to: o.to, limit: PACK_LIMITS.page, offset });
    trailTotal = page.total;
    trail.push(...page.rows);
    if (page.rows.length < PACK_LIMITS.page || trail.length >= page.total) break;
  }
  if (trailTotal > PACK_LIMITS.audit) { trail.length = PACK_LIMITS.audit; notes.push(`Only the newest ${PACK_LIMITS.audit} of ${trailTotal} audit entries are included. Narrow the period to export the rest.`); }

  const about: AuditorSheetInput = {
    name: 'About', columns: ['Item', 'Value'],
    rows: [['Prepared for', 'External audit'], ['Scope', o.branchLabel], ['Period', `${o.from} to ${o.to}`], ['Balances as at', o.to],
      ['Prepared by', o.preparedBy], ['Generated', o.generatedAt], ['Currency', 'UGX'], ['Journals included', journals.length], ['Audit entries included', trail.length],
      ['Source', 'Posted journals in the general ledger (drafts excluded)'], ...notes.map((n) => ['Note', n] as Cell[])],
  };
  const sheets = [
    about,
    trialBalanceSheet(tb),
    ledgerSheet(ledgers),
    journalsSheet(journals),
    tableSheet('Income Statement', incomeStatementTable(inc, o.branchLabel)),
    tableSheet('Balance Sheet', balanceSheetTable(bal, o.branchLabel)),
    tableSheet('AP Ageing', apAgeingTable(ap, o.branchLabel)),
    tableSheet('AR Ageing', arAgeingTable(ar, o.branchLabel)),
    vatSheet(vat),
    auditSheet(trail),
  ];
  return { sheets, notes };
}
