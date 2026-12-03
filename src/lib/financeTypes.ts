export type ReqStatus =
  | 'draft' | 'submitted' | 'operations_review' | 'accountant_verification' | 'ceo_approval' | 'approved' | 'procurement'
  | 'goods_received' | 'invoice_verified' | 'payment' | 'completed' | 'returned' | 'rejected' | 'cancelled' | 'on_hold';

export interface ReqRow {
  id: string; number: string; location_id: number; location_name: string; requester_id: string; requester_name: string | null;
  department: string | null; purpose: string; status: ReqStatus; estimated_total: number; budget_exception: boolean;
  required_by: string | null; requisition_date: string; created_at: string; revision: number;
}
export interface ReqItem { id: string; line_no: number; description: string; quantity: number; unit_price: number; line_total: number }
export interface HistoryRow { id: string; entity: string; step: string; action: string; comments: string; created_at: string; actor: string | null }
export interface ReqDetail extends ReqRow {
  justification: string; hold_from: ReqStatus | null; department_id: string | null; expense_category_id: string | null;
  budget_line_id: string | null; preferred_supplier_id: number | null; category: string | null; supplier: string | null;
  items: ReqItem[]; history: HistoryRow[];
}
export interface BudgetPos { has_line: boolean; original?: number; budget?: number; committed?: number; spent?: number }
export interface Lookups {
  departments: { id: string; name: string }[]; categories: { id: string; name: string }[];
  budget_lines: { id: string; label: string; department_id: string | null; expense_category_id: string | null }[];
  suppliers: { id: number; name: string }[];
}
export interface DashBranch {
  id: number; name: string; orders: number; revenue: number; cogs: number; gross_profit: number; expenditure: number; net_profit: number;
  pending_requisitions: number; pending_ceo: number; committed: number;
}
export interface Dashboard {
  from: string; to: string; branches: DashBranch[];
  totals: Omit<DashBranch, 'id' | 'name'>;
  banks: { id: string; name: string; kind: 'bank' | 'cash' | 'mobile_money'; location_id: number; balance: number }[];
  invoices: { count: number; outstanding: number; overdue_count: number; overdue_amount: number };
  budget: { budget: number; committed: number; spent: number };
  payments: { id: string; voucher: string; amount: number; method: string; status: string; payment_date: string; location_id: number }[];
  expenditure_basis: string;
}
export interface FinNotification { id: string; title: string; body: string; entity: string | null; entity_id: string | null; created_at: string; read_at: string | null }
export interface FinNotifications { unread: number; rows: FinNotification[] }
export interface ItemInput { description: string; quantity: number; unit_price: number }
export interface ReqPayload {
  id?: string; location_id: number; department_id: string | null; expense_category_id: string | null; budget_line_id: string | null;
  preferred_supplier_id: number | null; required_by: string | null; purpose: string; justification: string; items: ItemInput[];
}
export type Decision = 'pass' | 'return' | 'reject' | 'hold' | 'resume' | 'approve';

/* ---------- Phase 5: procurement, invoices, payments ---------- */
export type PoStatus = 'draft' | 'issued' | 'partially_received' | 'received' | 'closed' | 'cancelled';
export type InvoiceStatus = 'registered' | 'verified' | 'disputed' | 'partially_paid' | 'paid' | 'cancelled';
export type MatchStatus = 'pending' | 'matched' | 'discrepancy' | 'resolved';
export type VoucherStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'executed' | 'failed' | 'cancelled';
export type PayMethod = 'cash' | 'bank' | 'mtn_momo' | 'airtel_money' | 'card' | 'other';

export interface SupplierRow {
  id: number; name: string; phone: string; email: string; address: string; tin: string; bank_name: string; bank_account: string;
  payment_terms_days: number; vat_registered: boolean; active: boolean; notes: string; balance: number | null; open_invoices: number | null;
}
export interface QueueRow { id: string; number: string; location_id: number; location_name: string; purpose: string; status: ReqStatus; estimated_total: number; required_by: string | null; ordered_value: number; items_left: number }
export interface ProcItem { id: string; description: string; quantity: number; unit_price: number; ordered: number }
export interface Quotation { id: string; supplier_id: number; supplier: string; quote_number: string; amount: number; valid_until: string | null; recommended: boolean; note: string }
export interface ProcReq {
  id: string; number: string; purpose: string; status: ReqStatus; location_id: number; location_name: string; estimated_total: number; preferred_supplier_id: number | null;
  items: ProcItem[]; quotations: Quotation[]; orders: { id: string; number: string; supplier: string; status: PoStatus; total: number }[];
}
export interface PoRow {
  id: string; number: string; status: PoStatus; order_date: string; expected_date: string | null; total: number; location_id: number; location_name: string;
  supplier: string; requisition_number: string; received_pct: number; late: boolean;
}
export interface PoItem { id: string; requisition_item_id: string | null; description: string; quantity: number; unit_price: number; line_total: number; received_qty: number }
export interface Delivery { id: string; number: string; received_date: string; delivery_note: string; note: string; received_by: string | null; items: { po_item_id: string; qty_received: number; qty_rejected: number }[] }
export interface PoDetail extends Omit<PoRow, 'received_pct' | 'late' | 'requisition_number'> {
  requisition_id: string; supplier_id: number; subtotal: number; vat_amount: number; requisition_number: string; requisition_purpose: string;
  items: PoItem[]; deliveries: Delivery[]; invoices: { id: string; invoice_number: string; total: number; status: InvoiceStatus; match_status: MatchStatus }[];
}
export interface InvoiceRow {
  id: string; invoice_number: string; supplier_id: number; supplier: string; po_number: string | null; location_id: number; location_name: string; invoice_date: string; due_date: string;
  total: number; paid_amount: number; balance: number; status: InvoiceStatus; match_status: MatchStatus; overdue_days: number;
}
export interface InvoiceDetail extends InvoiceRow {
  purchase_order_id: string | null; subtotal: number; vat_amount: number; discrepancy_notes: string;
  vouchers: { id: string; number: string; amount: number; status: VoucherStatus; method: PayMethod }[]; history: HistoryRow[];
}
export interface VoucherRow { id: string; number: string; status: VoucherStatus; amount: number; method: PayMethod; beneficiary: string; location_id: number; location_name: string; supplier: string | null; invoice_number: string | null; created_at: string; prepared_by_name: string | null }
export interface VoucherDetail extends Omit<VoucherRow, 'invoice_number'> {
  supplier_invoice_id: string | null; prepared_by: string; approved_by: string | null; approved_by_name: string | null; method_label: string;
  account: { id: string; name: string; kind: string } | null;
  invoice: { id: string; invoice_number: string; total: number; paid_amount: number; due_date: string; status: InvoiceStatus } | null;
  payments: { id: string; amount: number; status: string; payment_date: string; transaction_reference: string; executed_by: string | null }[]; history: HistoryRow[];
}
export interface BankAccount { id: string; name: string; kind: 'bank' | 'cash' | 'mobile_money'; location_id: number; location_name: string; account_number: string; active: boolean }
export interface DocRow { id: string; file_name: string; storage_path: string; mime_type: string; uploaded_at: string; uploaded_by: string | null }
export type DocEntity = 'requisition' | 'supplier_invoice' | 'payment_voucher' | 'goods_received';
export interface Page<T> { total: number; rows: T[] }

/* ---------- Phase 6: ledger ---------- */
export type JournalType = 'manual' | 'purchase' | 'sales' | 'cash_receipt' | 'cash_payment' | 'bank' | 'depreciation' | 'adjustment' | 'reversal' | 'opening';
export type JournalStatus = 'draft' | 'posted' | 'reversed';
export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'cost_of_sales' | 'operating_expense';
export interface AccountRow {
  id: string; code: string; name: string; account_type: AccountType; category: string; parent_id: string | null;
  is_postable: boolean; active: boolean; system: boolean; normal_balance: 'debit' | 'credit'; has_postings: boolean;
}
export interface JournalRow {
  id: string; number: string; entry_date: string; journal_type: JournalType; reference: string; description: string; location_id: number; location_name: string;
  status: JournalStatus; source_type: string | null; reverses_id: string | null; amount: number; created_by_name: string | null;
}
export interface JournalLine { id: string; line_no: number; account_id: string; code: string; name: string; debit: number; credit: number; description: string; cost_centre: string }
export interface JournalDetail {
  id: string; number: string; entry_date: string; journal_type: JournalType; reference: string; description: string; location_id: number; location_name: string; status: JournalStatus;
  source_type: string | null; created_by_name: string | null; posted_by_name: string | null; posted_at: string | null; reverses_id: string | null; reverses_number: string | null;
  reversed_by: { id: string; number: string } | null; lines: JournalLine[];
}
export interface LedgerRow { entry_id: string; date: string; number: string; reference: string; description: string; location_id: number; debit: number; credit: number; balance: number }
export interface Ledger { account: { id: string; code: string; name: string; normal_balance: 'debit' | 'credit' }; opening: number; rows: LedgerRow[] }
export interface TrialRow { account_id: string; code: string; name: string; account_type: AccountType; debit: number; credit: number }
export interface TrialBalance { as_at: string; rows: TrialRow[]; total_debit: number; total_credit: number; balanced: boolean }
export interface PeriodRow { id: string; name: string; start_date: string; end_date: string; status: 'open' | 'closed'; closed_at: string | null; drafts: number; posted: number }
export interface BankLine { id: string; txn_date: string; description: string; reference: string; amount: number; matched: boolean; suggestion: { line_id: string; number: string; date: string; description: string } | null }
export interface LedgerLine { id: string; number: string; date: string; reference: string; description: string; amount: number }
export interface BankWorkspace { account: { id: string; name: string; kind: string; location_id: number }; as_at: string; book_balance: number; statement: BankLine[]; ledger: LedgerLine[]; last_reconciled: string | null }
export interface ReconRow { id: string; statement_date: string; statement_balance: number; book_balance: number; status: string; prepared_by: string | null; completed_at: string | null; lines: number }
export interface JournalPayload {
  id?: string; location_id: number; entry_date: string; journal_type: JournalType; reference: string; description: string;
  lines: { account_id: string; debit: number; credit: number; description: string; cost_centre: string }[];
}

/* ---------- Phase 7: reports, budgets, audit ---------- */
export interface StmtRow { account_id: string; code: string; name: string; account_type: AccountType; amount: number }
export interface IncomeStatement { from: string; to: string; rows: StmtRow[]; revenue: number; cost_of_sales: number; gross_profit: number; operating_expenses: number; net_profit: number }
export interface BalanceSheet { as_at: string; rows: StmtRow[]; assets: number; liabilities: number; equity: number; current_earnings: number; balanced: boolean; difference: number }
export interface CashFlowRow { account_id: string; code: string; name: string; category: 'operating' | 'investing' | 'financing'; amount: number }
export interface CashFlow { from: string; to: string; rows: CashFlowRow[]; opening: number; net_change: number; closing: number; reconciles: boolean }
export interface ApRow { supplier_id: number; supplier: string; not_due: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number; total: number; invoices: number }
export interface ApAgeing { as_at: string; rows: ApRow[] }
export interface ArRow { location_id: number; branch: string; d0_30: number; d31_60: number; d61_90: number; d90_plus: number; total: number }
export interface ArAgeing { as_at: string; rows: ArRow[] }
export interface BvaRow {
  id: string; budget_id: string; budget_name: string; budget_status: 'draft' | 'active' | 'closed'; location_id: number; branch: string; department: string | null; category: string | null;
  account_code: string | null; account_name: string | null; original_amount: number; revised_amount: number; note: string; committed: number; req_spent: number; ledger_actual: number;
  actual: number; available: number; pct_used: number;
}
export interface BudgetRow { id: string; name: string; financial_year: number; status: 'draft' | 'active' | 'closed'; location_id: number; branch: string; lines: number; budget: number }
export interface AuditRow {
  id: string; at: string; action: string; entity: string; record_id: string; location_id: number | null; branch: string | null; user_name: string | null;
  changed: string[]; old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null;
}
export interface BranchProfitRow { location_id: number; branch: string; revenue: number; cost_of_sales: number; operating_expenses: number }
export interface MonthlyExp { year: number; rows: { code: string; name: string; account_type: AccountType; months: number[] }[] }

/* ---------- Phase 8: posting the cafe's own transactions ---------- */
export interface PosDayRow { location_id: number; branch: string; date: string; orders: number; sales: number; delivery: number; payments: number; refunds: number; cogs: number; pending: boolean }
export interface PostingError { id: string; source_type: string; source_id: string; error: string; created_at: string }
export interface PostingPreview {
  go_live: string | null; effective_from: string | null; days: PosDayRow[];
  source: { sales: number; delivery: number; payments: number; refunds: number; cogs: number };
  ledger: { sales: number; delivery: number; refunds: number; cogs: number };
  unposted: { cash_sessions: number; cash_movements: number; purchases: number; purchase_payments: number; invoices: number; payments: number };
  errors: PostingError[];
}
export interface PostResult { pos_days: number; cash: number; purchases: number; invoices: number; payments: number; errors: number; from?: string; to?: string; note?: string }
export interface TransferRow { id: string; number: string; transfer_date: string; amount: number; description: string; from_branch: string; to_branch: string }

/* ---------- v4.2: VAT report and recurring expenses ---------- */
export interface VatReport {
  from: string; to: string; vat_rate_pct: number;
  gross_sales: number; output_vat: number; input_vat: number; net_vat_payable: number;
}
export type RecurringFrequency = 'weekly' | 'monthly' | 'quarterly';
export interface RecurringExpense {
  id: string; title: string; category: string; location_id: number; location_name: string; vendor_name: string;
  amount: number; frequency: RecurringFrequency; next_run_date: string; active: boolean;
}
export interface RecurringRun {
  id: string; title: string; vendor_name: string; category: string; amount: number; due_date: string; location_name: string;
}
