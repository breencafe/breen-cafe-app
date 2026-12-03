import { ok } from './api';
import { supabase } from './supabase';
import type { AccountRow, ApAgeing, ArAgeing, AuditRow, BalanceSheet, BankAccount, BranchProfitRow, BudgetRow, BvaRow, CashFlow, BankWorkspace, BudgetPos, Dashboard, Decision, DocEntity, DocRow, FinNotifications, IncomeStatement, InvoiceDetail, InvoiceRow, ItemInput, JournalDetail, JournalPayload, JournalRow, Ledger, Lookups, MonthlyExp, Page, PeriodRow, PostResult, PostingPreview, ReconRow, PoDetail, PoRow, ProcReq, QueueRow, ReqDetail, ReqPayload, ReqRow, SupplierRow, TransferRow, TrialBalance, VoucherDetail, VoucherRow, VatReport, RecurringExpense, RecurringRun, RecurringFrequency } from './financeTypes';

export interface ListArgs { statuses?: string[] | null; location?: number | null; search?: string; mine?: boolean; limit?: number; offset?: number }

/** Every call goes to a database function that re-checks the caller, their branch and the record's status. */
export const fin = {
  dashboard: (from: string, to: string, location: number | null) =>
    ok<Dashboard>(supabase.rpc('finance_dashboard', { p_from: from, p_to: to, p_location: location })),
  list: (a: ListArgs) =>
    ok<{ total: number; rows: ReqRow[] }>(supabase.rpc('finance_requisition_list', {
      p_statuses: a.statuses ?? null, p_location: a.location ?? null, p_search: a.search?.trim() || null,
      p_mine: !!a.mine, p_limit: a.limit ?? 20, p_offset: a.offset ?? 0 })),
  get: (id: string) => ok<ReqDetail>(supabase.rpc('finance_requisition_get', { p_id: id })),
  budget: (id: string) => ok<BudgetPos>(supabase.rpc('finance_requisition_budget', { p_id: id })),
  lookups: (location: number) => ok<Lookups>(supabase.rpc('finance_form_lookups', { p_location: location })),
  save: (p: ReqPayload) => ok<string>(supabase.rpc('finance_save_requisition', { p })),
  submit: (id: string) => ok<void>(supabase.rpc('submit_requisition', { p_id: id })),
  review: (id: string, action: Decision, comments: string) => ok<void>(supabase.rpc('review_requisition', { p_id: id, p_action: action, p_comments: comments })),
  approve: (id: string, action: Decision, comments: string) => ok<void>(supabase.rpc('approve_requisition', { p_id: id, p_action: action, p_comments: comments })),
  cancel: (id: string, comments: string) => ok<void>(supabase.rpc('finance_cancel_requisition', { p_id: id, p_comments: comments })),
  revise: (id: string, reason: string, items: ItemInput[]) => ok<void>(supabase.rpc('finance_revise_requisition', { p_id: id, p_reason: reason, p_items: items })),
  notifications: (limit = 20) => ok<FinNotifications>(supabase.rpc('finance_notifications', { p_limit: limit })),
  markRead: (ids?: string[]) => ok<void>(supabase.rpc('finance_mark_read', { p_ids: ids ?? null })),
  settings: () => ok<Record<string, string>>(supabase.rpc('finance_settings')),
  setSetting: (key: string, value: string) => ok<void>(supabase.rpc('finance_set_setting', { p_key: key, p_value: value })),

  // ----- suppliers, quotations, purchase orders, deliveries
  suppliers: (a: { search?: string; active?: boolean | null; limit?: number; offset?: number } = {}) =>
    ok<Page<SupplierRow>>(supabase.rpc('finance_supplier_list', { p_search: a.search?.trim() || null, p_active: a.active ?? null, p_limit: a.limit ?? 30, p_offset: a.offset ?? 0 })),
  saveSupplier: (p: Record<string, unknown>) => ok<number>(supabase.rpc('finance_save_supplier', { p })),
  queue: (location: number | null = null, limit = 30, offset = 0) => ok<Page<QueueRow>>(supabase.rpc('finance_procurement_queue', { p_location: location, p_limit: limit, p_offset: offset })),
  procGet: (id: string) => ok<ProcReq>(supabase.rpc('finance_procurement_get', { p_req: id })),
  addQuotation: (p: Record<string, unknown>) => ok<string>(supabase.rpc('finance_add_quotation', { p })),
  recommend: (id: string, reason: string) => ok<void>(supabase.rpc('finance_recommend_quotation', { p_id: id, p_reason: reason })),
  createPo: (requisition: string, supplier: number, items: { requisition_item_id: string; quantity: number; unit_price: number }[], expected: string | null) =>
    ok<string>(supabase.rpc('create_purchase_order', { p_requisition: requisition, p_supplier: supplier, p_items: items, p_expected: expected })),
  issuePo: (id: string) => ok<void>(supabase.rpc('issue_purchase_order', { p_id: id })),
  cancelPo: (id: string, reason: string) => ok<void>(supabase.rpc('finance_cancel_purchase_order', { p_id: id, p_reason: reason })),
  closePo: (id: string, reason: string) => ok<void>(supabase.rpc('finance_close_purchase_order', { p_id: id, p_reason: reason })),
  receive: (po: string, items: { po_item_id: string; qty_received: number; qty_rejected: number }[], deliveryNote: string, note: string) =>
    ok<string>(supabase.rpc('receive_goods', { p_po: po, p_items: items, p_delivery_note: deliveryNote, p_note: note, p_date: null })),
  poList: (a: { statuses?: string[] | null; location?: number | null; search?: string; limit?: number; offset?: number } = {}) =>
    ok<Page<PoRow>>(supabase.rpc('finance_po_list', { p_statuses: a.statuses ?? null, p_location: a.location ?? null, p_search: a.search?.trim() || null, p_limit: a.limit ?? 20, p_offset: a.offset ?? 0 })),
  poGet: (id: string) => ok<PoDetail>(supabase.rpc('finance_po_get', { p_id: id })),

  // ----- supplier invoices
  registerInvoice: (p: Record<string, unknown>) => ok<string>(supabase.rpc('finance_register_invoice', { p })),
  verifyInvoice: (id: string, action: 'verify' | 'resolve' | 'dispute', comments: string) => ok<void>(supabase.rpc('verify_supplier_invoice', { p_id: id, p_action: action, p_comments: comments })),
  invoices: (a: { statuses?: string[] | null; location?: number | null; search?: string; overdue?: boolean; limit?: number; offset?: number } = {}) =>
    ok<Page<InvoiceRow>>(supabase.rpc('finance_invoice_list', { p_statuses: a.statuses ?? null, p_location: a.location ?? null, p_search: a.search?.trim() || null, p_overdue: !!a.overdue, p_limit: a.limit ?? 20, p_offset: a.offset ?? 0 })),
  invoiceGet: (id: string) => ok<InvoiceDetail>(supabase.rpc('finance_invoice_get', { p_id: id })),

  // ----- accounts, vouchers, payments
  bankAccounts: (location: number | null = null) => ok<BankAccount[]>(supabase.rpc('finance_bank_accounts', { p_location: location })),
  saveBankAccount: (p: Record<string, unknown>) => ok<string>(supabase.rpc('finance_save_bank_account', { p })),
  createVoucher: (p: Record<string, unknown>) => ok<string>(supabase.rpc('create_payment_voucher', { p })),
  cancelVoucher: (id: string, reason: string) => ok<void>(supabase.rpc('finance_cancel_voucher', { p_id: id, p_reason: reason })),
  approvePayment: (id: string, action: 'approve' | 'reject', comments: string) => ok<void>(supabase.rpc('approve_payment', { p_id: id, p_action: action, p_comments: comments })),
  recordPayment: (p: Record<string, unknown>) => ok<string>(supabase.rpc('record_payment', { p })),
  vouchers: (a: { statuses?: string[] | null; location?: number | null; search?: string; limit?: number; offset?: number } = {}) =>
    ok<Page<VoucherRow>>(supabase.rpc('finance_voucher_list', { p_statuses: a.statuses ?? null, p_location: a.location ?? null, p_search: a.search?.trim() || null, p_limit: a.limit ?? 20, p_offset: a.offset ?? 0 })),
  voucherGet: (id: string) => ok<VoucherDetail>(supabase.rpc('finance_voucher_get', { p_id: id })),

  // ----- supporting documents
  registerDoc: (entity: DocEntity, id: string, path: string, name: string, mime: string) =>
    ok<string>(supabase.rpc('finance_register_document', { p_entity: entity, p_entity_id: id, p_path: path, p_name: name, p_mime: mime })),
  documents: (entity: DocEntity, id: string) => ok<DocRow[]>(supabase.rpc('finance_documents', { p_entity: entity, p_entity_id: id })),

  // ----- ledger: accounts, journals, periods, reports, bank reconciliation
  accounts: (search = '', includeInactive = false) => ok<AccountRow[]>(supabase.rpc('finance_account_list', { p_search: search.trim() || null, p_include_inactive: includeInactive })),
  saveAccount: (p: Record<string, unknown>) => ok<string>(supabase.rpc('finance_save_account', { p })),
  saveJournal: (p: JournalPayload) => ok<string>(supabase.rpc('finance_save_journal', { p })),
  postJournal: (id: string) => ok<void>(supabase.rpc('post_journal_entry', { p_id: id })),
  discardJournal: (id: string) => ok<void>(supabase.rpc('finance_discard_journal', { p_id: id })),
  reverseJournal: (id: string, reason: string) => ok<string>(supabase.rpc('reverse_journal_entry', { p_id: id, p_reason: reason, p_date: null })),
  journals: (a: { types?: string[] | null; statuses?: string[] | null; location?: number | null; from?: string | null; to?: string | null; search?: string; limit?: number; offset?: number } = {}) =>
    ok<Page<JournalRow>>(supabase.rpc('finance_journal_list', { p_types: a.types ?? null, p_statuses: a.statuses ?? null, p_location: a.location ?? null, p_from: a.from ?? null, p_to: a.to ?? null,
      p_search: a.search?.trim() || null, p_limit: a.limit ?? 20, p_offset: a.offset ?? 0 })),
  journalGet: (id: string) => ok<JournalDetail>(supabase.rpc('finance_journal_get', { p_id: id })),
  ledger: (account: string, from: string, to: string, location: number | null = null) => ok<Ledger>(supabase.rpc('finance_ledger', { p_account: account, p_from: from, p_to: to, p_location: location })),
  trialBalance: (to: string, location: number | null = null) => ok<TrialBalance>(supabase.rpc('finance_trial_balance', { p_to: to, p_location: location })),
  periods: () => ok<PeriodRow[]>(supabase.rpc('finance_periods')),
  addPeriod: (name: string, start: string, end: string) => ok<string>(supabase.rpc('finance_add_period', { p_name: name, p_start: start, p_end: end })),
  closePeriod: (id: string) => ok<void>(supabase.rpc('close_accounting_period', { p_id: id })),
  reopenPeriod: (id: string, reason: string) => ok<void>(supabase.rpc('finance_reopen_period', { p_id: id, p_reason: reason })),
  addBankLines: (account: string, rows: { txn_date: string; description: string; reference: string; amount: number }[]) =>
    ok<{ added: number; skipped: number }>(supabase.rpc('finance_add_bank_transactions', { p_account: account, p_rows: rows })),
  bankWorkspace: (account: string, to: string | null = null) => ok<BankWorkspace>(supabase.rpc('finance_bank_workspace', { p_account: account, p_to: to })),
  matchBank: (txn: string, line: string) => ok<void>(supabase.rpc('finance_match_bank_transaction', { p_txn: txn, p_line: line })),
  unmatchBank: (txn: string) => ok<void>(supabase.rpc('finance_unmatch_bank_transaction', { p_txn: txn })),
  bankAdjust: (txn: string, contra: string, description: string) => ok<string>(supabase.rpc('finance_bank_adjust', { p_txn: txn, p_contra: contra, p_description: description })),
  completeRecon: (account: string, date: string, balance: number) => ok<string>(supabase.rpc('finance_complete_reconciliation', { p_account: account, p_date: date, p_statement_balance: balance })),
  reconciliations: (account: string) => ok<ReconRow[]>(supabase.rpc('finance_reconciliations', { p_account: account })),

  // ----- reports, budgets and the audit trail
  incomeStatement: (from: string, to: string, location: number | null = null) => ok<IncomeStatement>(supabase.rpc('finance_income_statement', { p_from: from, p_to: to, p_location: location })),
  balanceSheet: (to: string, location: number | null = null) => ok<BalanceSheet>(supabase.rpc('finance_balance_sheet', { p_to: to, p_location: location })),
  cashFlow: (from: string, to: string, location: number | null = null) => ok<CashFlow>(supabase.rpc('finance_cash_flow', { p_from: from, p_to: to, p_location: location })),
  apAgeing: (asAt: string | null = null, location: number | null = null) => ok<ApAgeing>(supabase.rpc('finance_ap_ageing', { p_as_at: asAt, p_location: location })),
  arAgeing: (asAt: string | null = null, location: number | null = null) => ok<ArAgeing>(supabase.rpc('finance_ar_ageing', { p_as_at: asAt, p_location: location })),
  branchProfit: (from: string, to: string) => ok<{ from: string; to: string; rows: BranchProfitRow[] }>(supabase.rpc('finance_branch_profitability', { p_from: from, p_to: to })),
  monthlySpend: (year: number, location: number | null = null) => ok<MonthlyExp>(supabase.rpc('finance_monthly_expenditure', { p_year: year, p_location: location })),
  budgetVsActual: (year: number, location: number | null = null, budget: string | null = null) => ok<BvaRow[]>(supabase.rpc('finance_budget_vs_actual', { p_year: year, p_location: location, p_budget: budget })),
  budgets: (year: number | null = null, location: number | null = null) => ok<BudgetRow[]>(supabase.rpc('finance_budget_list', { p_year: year, p_location: location })),
  saveBudget: (p: Record<string, unknown>) => ok<string>(supabase.rpc('finance_save_budget', { p })),
  saveBudgetLine: (p: Record<string, unknown>) => ok<string>(supabase.rpc('finance_save_budget_line', { p })),
  deleteBudgetLine: (id: string) => ok<void>(supabase.rpc('finance_delete_budget_line', { p_id: id })),
  audit: (a: { entities?: string[] | null; from?: string | null; to?: string | null; search?: string; limit?: number; offset?: number } = {}) =>
    ok<Page<AuditRow>>(supabase.rpc('finance_audit_list', { p_entities: a.entities ?? null, p_from: a.from ?? null, p_to: a.to ?? null, p_search: a.search?.trim() || null, p_limit: a.limit ?? 25, p_offset: a.offset ?? 0 })),

  // ----- posting the cafe's own transactions into the ledger
  postingPreview: (from: string, to: string, location: number | null = null) => ok<PostingPreview>(supabase.rpc('finance_posting_preview', { p_from: from, p_to: to, p_location: location })),
  postRange: (from: string, to: string, location: number | null = null) => ok<PostResult>(supabase.rpc('finance_post_range', { p_from: from, p_to: to, p_location: location })),
  retryPostings: () => ok<{ cleared: number; still_failing: number }>(supabase.rpc('finance_retry_postings')),
  transfer: (p: Record<string, unknown>) => ok<string>(supabase.rpc('finance_inter_branch_transfer', { p })),
  transfers: (limit = 20, offset = 0) => ok<Page<TransferRow>>(supabase.rpc('finance_transfer_list', { p_limit: limit, p_offset: offset })),

  // ----- v4.2: VAT and recurring expenses (migrations 0034-0036)
  vatReport: (from: string, to: string, location: number | null = null) =>
    ok<VatReport>(supabase.rpc('finance_vat_report', { p_from: from, p_to: to, p_location: location })),
  recurringList: () => ok<RecurringExpense[]>(supabase.rpc('finance_recurring_list')),
  recurringSave: (p: { id?: string | null; title: string; category: string; location: number; vendor: string; amount: number; frequency: RecurringFrequency; nextRun: string; active: boolean }) =>
    ok<string>(supabase.rpc('finance_recurring_save', {
      p_id: p.id ?? null, p_title: p.title, p_category: p.category, p_location: p.location, p_vendor: p.vendor,
      p_amount: p.amount, p_frequency: p.frequency, p_next_run: p.nextRun, p_active: p.active,
    })),
  runRecurring: () => ok<{ processed: number; run_date: string }>(supabase.rpc('finance_run_recurring')),
  recurringRuns: (limit = 50) => ok<RecurringRun[]>(supabase.rpc('finance_recurring_runs', { p_limit: limit })),
};
