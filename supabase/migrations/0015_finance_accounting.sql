-- Breen Cafe · Finance 3/3 · double-entry ledger, bank reconciliation, seed chart of accounts, RLS.
-- Run after 0014.  Posted journals are immutable; corrections are reversing entries.

create table finance.accounting_periods (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  start_date date not null,
  end_date date not null,
  status text not null default 'open' check (status in ('open','closed')),
  closed_by uuid references public.profiles(id),
  closed_at timestamptz,
  check (end_date >= start_date),
  exclude using gist (daterange(start_date, end_date, '[]') with &&)
);
-- assumption: calendar-year financial year. Seeded 2026-2027; the accountant can add more.
insert into finance.accounting_periods (name, start_date, end_date)
select to_char(d, 'YYYY-MM'), d::date, ((d + interval '1 month')::date - 1)
from generate_series(timestamp '2026-01-01', timestamp '2027-12-01', interval '1 month') d;

create table finance.journal_entries (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default finance.next_number('JV'),
  entry_date date not null,
  period_id uuid references finance.accounting_periods(id),
  journal_type text not null check (journal_type in
    ('manual','purchase','sales','cash_receipt','cash_payment','bank','depreciation','adjustment','reversal','opening')),
  reference text not null default '',
  description text not null default '',
  location_id bigint not null references public.locations(id),
  status text not null default 'draft' check (status in ('draft','posted','reversed')),
  source_type text,                                   -- e.g. 'pos_order', 'refund', 'cash_session', 'purchase'
  source_id text,
  reverses_id uuid references finance.journal_entries(id),
  created_by uuid references public.profiles(id),
  posted_by uuid references public.profiles(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  check ((source_type is null) = (source_id is null))
);
-- idempotent posting: one live journal per source transaction, ever
create unique index journal_source_once on finance.journal_entries (source_type, source_id)
  where source_type is not null and reverses_id is null;
-- an entry can be reversed only once
create unique index journal_reversed_once on finance.journal_entries (reverses_id) where reverses_id is not null;
create index journal_date_idx on finance.journal_entries (entry_date, location_id);
create index journal_status_idx on finance.journal_entries (status);

create table finance.journal_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references finance.journal_entries(id) on delete cascade,
  line_no integer not null,
  account_id uuid not null references finance.chart_of_accounts(id),
  debit numeric(20,2) not null default 0 check (debit >= 0),
  credit numeric(20,2) not null default 0 check (credit >= 0),
  description text not null default '',
  location_id bigint not null references public.locations(id),
  cost_centre text not null default '',
  check (debit = 0 or credit = 0),
  check (debit + credit > 0),
  unique (entry_id, line_no)
);
create index journal_lines_entry_idx on finance.journal_lines (entry_id);
create index journal_lines_account_idx on finance.journal_lines (account_id, location_id);

create table finance.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references finance.bank_accounts(id),
  location_id bigint not null references public.locations(id),
  txn_date date not null,
  description text not null default '',
  reference text not null default '',
  amount numeric(20,2) not null check (amount <> 0),        -- + money in, - money out (as on the statement)
  journal_line_id uuid references finance.journal_lines(id),
  reconciliation_id uuid,
  reconciled boolean not null default false,
  created_at timestamptz not null default now()
);
create index bank_txn_acct_idx on finance.bank_transactions (bank_account_id, txn_date);

create table finance.bank_reconciliations (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references finance.bank_accounts(id),
  location_id bigint not null references public.locations(id),
  statement_date date not null,
  statement_balance numeric(20,2) not null,
  book_balance numeric(20,2) not null,
  status text not null default 'in_progress' check (status in ('in_progress','completed')),
  prepared_by uuid not null references public.profiles(id),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (bank_account_id, statement_date)
);
alter table finance.bank_transactions add constraint bank_txn_recon_fk foreign key (reconciliation_id) references finance.bank_reconciliations(id);

/* =====================================================================
   Ledger integrity (enforced in the database, not the app)
   ===================================================================== */
-- Entries are created as drafts; the ONLY way to "posted" is an UPDATE that passes every check below.
create function finance._journal_entry_guard() returns trigger
language plpgsql security definer set search_path = public, finance as $$
declare v_n integer; v_dr numeric; v_cr numeric; v_period finance.accounting_periods%rowtype; v_bad integer;
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Posted journals cannot be deleted. Reverse them instead.'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'Journals are created as drafts and then posted'; end if;
    return new;
  end if;
  -- UPDATE
  if old.status = 'reversed' then raise exception 'A reversed journal cannot be changed'; end if;
  if old.status = 'posted' then
    if new.status = 'reversed' and (to_jsonb(new) - 'status') = (to_jsonb(old) - 'status') then return new; end if;   -- the only allowed change
    raise exception 'Posted journals cannot be edited. Reverse them instead.';
  end if;
  if new.status = 'posted' then
    select count(*), coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_n, v_dr, v_cr from finance.journal_lines where entry_id = new.id;
    if v_n < 2 then raise exception 'A journal needs at least two lines'; end if;
    if v_dr <> v_cr then raise exception 'Unbalanced journal: debits % do not equal credits %', v_dr, v_cr; end if;
    select * into v_period from finance.accounting_periods where new.entry_date between start_date and end_date;
    if not found then raise exception 'No accounting period covers %', new.entry_date; end if;
    if v_period.status <> 'open' then raise exception 'Accounting period % is closed', v_period.name; end if;
    select count(*) into v_bad from finance.journal_lines l join finance.chart_of_accounts a on a.id = l.account_id
      where l.entry_id = new.id and (not a.active or not a.is_postable);
    if v_bad > 0 then raise exception 'A line uses an inactive or non-postable account'; end if;
    select count(*) into v_bad from finance.journal_lines where entry_id = new.id and location_id <> new.location_id;
    if v_bad > 0 then raise exception 'Every line must belong to the journal''s branch'; end if;
    new.period_id := v_period.id; new.posted_by := auth.uid(); new.posted_at := now();
  end if;
  return new;
end $$;
create trigger journal_entries_guard before insert or update or delete on finance.journal_entries for each row execute function finance._journal_entry_guard();

create function finance._journal_line_guard() returns trigger
language plpgsql security definer set search_path = public, finance as $$
declare v_status text;
begin
  select status into v_status from finance.journal_entries where id = coalesce(new.entry_id, old.entry_id);
  if v_status is null and tg_op = 'DELETE' then return old; end if;   -- parent draft being deleted (cascade)
  if v_status is distinct from 'draft' then raise exception 'Lines of a posted journal cannot be changed'; end if;
  return coalesce(new, old);
end $$;
create trigger journal_lines_guard before insert or update or delete on finance.journal_lines for each row execute function finance._journal_line_guard();

-- Closed periods stay closed unless re-opened by an explicit owner function (Phase 6).
create function finance._period_guard() returns trigger language plpgsql as $$
begin
  if old.status = 'closed' and new.status = 'open' and current_setting('finance.allow_reopen', true) is distinct from 'on' then
    raise exception 'A closed period can only be re-opened by the owner through the controlled function'; end if;
  return new;
end $$;
create trigger periods_guard before update on finance.accounting_periods for each row execute function finance._period_guard();

/* ---------- seed chart of accounts (starter template; fully editable by the accountant) ---------- */
insert into finance.chart_of_accounts (code, name, account_type, category, system_key) values
  ('1000','Cash on Hand','asset','Cash','cash'),
  ('1010','Bank Accounts','asset','Bank','bank'),
  ('1020','MTN MoMo Clearing','asset','Clearing','mtn_clearing'),
  ('1030','Airtel Money Clearing','asset','Clearing','airtel_clearing'),
  ('1040','Card Clearing','asset','Clearing','card_clearing'),
  ('1100','Accounts Receivable','asset','Receivables','accounts_receivable'),
  ('1200','Inventory','asset','Inventory','inventory'),
  ('1300','VAT Input (Recoverable)','asset','Tax','vat_input'),
  ('1500','Equipment & Furniture','asset','Fixed assets','fixed_assets'),
  ('1590','Accumulated Depreciation','asset','Fixed assets','accumulated_depreciation'),
  ('2000','Accounts Payable','liability','Payables','accounts_payable'),
  ('2100','VAT Output Payable','liability','Tax','vat_output'),
  ('2200','Accrued Expenses','liability','Accruals','accruals'),
  ('3000','Owner''s Equity','equity','Equity','owner_equity'),
  ('3100','Retained Earnings','equity','Equity','retained_earnings'),
  ('3900','Opening Balance Equity','equity','Equity','opening_balance_equity'),
  ('4000','Food & Beverage Sales','revenue','Sales','sales_revenue'),
  ('4100','Delivery Fees','revenue','Sales','delivery_revenue'),
  ('4200','School Meals Income','revenue','Sales','school_meals_revenue'),
  ('4900','Sales Refunds & Discounts','revenue','Contra revenue','sales_refunds'),
  ('5000','Cost of Goods Sold','cost_of_sales','Cost of sales','cogs'),
  ('5100','Stock Wastage & Adjustments','cost_of_sales','Cost of sales','stock_adjustments'),
  ('6000','Salaries & Wages','operating_expense','Staff','salaries'),
  ('6100','Rent','operating_expense','Premises','rent'),
  ('6200','Utilities','operating_expense','Premises','utilities'),
  ('6300','Repairs & Maintenance','operating_expense','Premises','repairs'),
  ('6400','Marketing','operating_expense','Admin','marketing'),
  ('6500','Transport & Delivery','operating_expense','Admin','transport'),
  ('6600','Bank & Mobile Money Charges','operating_expense','Finance','bank_charges'),
  ('6700','Depreciation Expense','operating_expense','Finance','depreciation_expense'),
  ('6900','General & Administrative','operating_expense','Admin','general_admin');
insert into finance.expense_categories (name, account_id)
select v.n, a.id from (values ('Stock & Ingredients','1200'),('Salaries','6000'),('Rent','6100'),('Utilities','6200'),
  ('Repairs & Maintenance','6300'),('Marketing','6400'),('Transport','6500'),('Equipment','1500'),('General & Admin','6900')) v(n, code)
join finance.chart_of_accounts a on a.code = v.code;

do $$ declare t text; begin
  foreach t in array array['accounting_periods','journal_entries','journal_lines','bank_transactions','bank_reconciliations'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on finance.%1$s for each row execute function finance._audit_row()', t);
  end loop;
end $$;

/* =====================================================================
   ROW LEVEL SECURITY — every finance table.  Default = no access.
   Read policies only: there are deliberately NO insert/update/delete policies and no write grants,
   so all changes go through the SECURITY DEFINER functions.
   ===================================================================== */
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'finance' loop
    execute format('alter table finance.%I enable row level security', t);
  end loop;
end $$;

-- branch-scoped tables (they carry location_id)
do $$ declare t text; begin
  foreach t in array array['bank_accounts','budgets','requisitions','documents','approvals','supplier_quotations','purchase_orders',
    'goods_received','supplier_invoices','payment_vouchers','payments','journal_entries','journal_lines','bank_transactions','bank_reconciliations'] loop
    execute format('create policy fin_read on finance.%I for select to authenticated using (finance.can_read(location_id))', t);
  end loop;
end $$;

-- organisation-wide reference data
do $$ declare t text; begin
  foreach t in array array['organisations','settings','departments','chart_of_accounts','expense_categories','payment_methods','accounting_periods'] loop
    execute format('create policy fin_read on finance.%I for select to authenticated using (finance.is_finance_user())', t);
  end loop;
end $$;

-- child tables: visible only when their parent is visible (the parent's own policy applies inside the subquery)
create policy fin_read on finance.requisition_items for select to authenticated
  using (finance.is_finance_user() and exists (select 1 from finance.requisitions r where r.id = requisition_id));
create policy fin_read on finance.budget_lines for select to authenticated
  using (finance.is_finance_user() and exists (select 1 from finance.budgets b where b.id = budget_id));
create policy fin_read on finance.purchase_order_items for select to authenticated
  using (finance.is_finance_user() and exists (select 1 from finance.purchase_orders p where p.id = purchase_order_id));
create policy fin_read on finance.goods_received_items for select to authenticated
  using (finance.is_finance_user() and exists (select 1 from finance.goods_received g where g.id = goods_received_id));
create policy fin_read on finance.payment_allocations for select to authenticated
  using (finance.is_finance_user() and exists (select 1 from finance.payments p where p.id = payment_id));

-- audit trail: finance users read within their branches; branch-less entries (permission changes) are owner-only
create policy fin_read on finance.audit_logs for select to authenticated
  using ((location_id is null and finance.is_owner()) or (location_id is not null and finance.can_read(location_id)));

-- permission tables: owner sees all, everyone else only their own rows
create policy own_or_owner on finance.user_roles for select to authenticated using (user_id = auth.uid() or finance.is_owner());
create policy own_or_owner on finance.user_branch_access for select to authenticated using (user_id = auth.uid() or finance.is_owner());

-- separately-granted, narrow access for non-finance staff
create policy requester_own on finance.requisitions for select to authenticated
  using (requester_id = auth.uid() and finance.has_grant('requester') and finance.can_access_branch(location_id));
create policy requester_own_items on finance.requisition_items for select to authenticated
  using (finance.has_grant('requester') and exists (select 1 from finance.requisitions r where r.id = requisition_id and r.requester_id = auth.uid()));
create policy procurement_read on finance.purchase_orders for select to authenticated
  using (finance.has_grant('procurement_officer') and finance.can_access_branch(location_id));
create policy procurement_read on finance.goods_received for select to authenticated
  using (finance.has_grant('procurement_officer') and finance.can_access_branch(location_id));
create policy procurement_read on finance.supplier_quotations for select to authenticated
  using (finance.has_grant('procurement_officer') and finance.can_access_branch(location_id));

-- table privileges: read only, RLS decides the rows. No writes, no truncate, for anyone through the API.
revoke all on all tables in schema finance from public, anon, authenticated;
grant select on all tables in schema finance to authenticated;
revoke all on all sequences in schema finance from public, anon, authenticated;

-- default privileges give EXECUTE to everyone on new functions: tighten to signed-in users, and hide the number generator
revoke execute on all functions in schema finance from public, anon;
grant execute on all functions in schema finance to authenticated;
revoke execute on function finance.next_number(text) from authenticated;
