-- Breen Cafe · Finance 2/3 · requisitions, procurement, invoices, payments, budgets.
-- Run after 0013.  Money = NUMERIC(20,2) UGX.  Writes happen ONLY through SECURITY DEFINER functions (Phase 3+):
-- authenticated users get SELECT (filtered by RLS) and nothing else on these tables.

create table finance.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  currency text not null default 'UGX',
  tin text not null default '',
  created_at timestamptz not null default now()
);
insert into finance.organisations (name) values ('Breen Cafe');

create table finance.settings (key text primary key, value text not null, updated_at timestamptz not null default now());
insert into finance.settings (key, value) values
  ('currency', 'UGX'),
  ('vat_rate_pct', '18'),                 -- assumption: change if the cafe is not VAT-registered
  ('ceo_approval_threshold', '0'),        -- 0 = the CEO approves every requisition
  ('payment_approval_threshold', '0'),    -- 0 = the CEO approves every payment release
  ('budget_control', 'flag');             -- flag = over-budget requisitions become exceptions needing an explicit CEO decision

create table finance.number_sequences (key text primary key, last_value bigint not null default 0);
create function finance.next_number(p_prefix text) returns text
language plpgsql security definer set search_path = finance as $$
declare v_key text := p_prefix || '-' || to_char(now(), 'YYYY'); v bigint;
begin
  insert into finance.number_sequences (key, last_value) values (v_key, 1)
  on conflict (key) do update set last_value = finance.number_sequences.last_value + 1 returning last_value into v;
  return v_key || '-' || lpad(v::text, 5, '0');
end $$;
revoke all on function finance.next_number(text) from public, anon, authenticated;

create function finance._touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create table finance.departments (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references finance.organisations(id),
  name text not null unique,
  active boolean not null default true
);
insert into finance.departments (organisation_id, name)
select (select id from finance.organisations limit 1), n from unnest(array['Kitchen','Front of House','Administration','Maintenance']) n;

/* ---------- chart of accounts (configurable; seeded in 0015) ---------- */
create table finance.chart_of_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[0-9A-Za-z.-]{2,12}$'),
  name text not null,
  account_type text not null check (account_type in ('asset','liability','equity','revenue','cost_of_sales','operating_expense')),
  category text not null default '',
  parent_id uuid references finance.chart_of_accounts(id),
  is_postable boolean not null default true,
  system_key text unique,                -- lets the posting engine find e.g. 'accounts_payable' without hardcoded codes
  normal_balance text generated always as (case when account_type in ('asset','cost_of_sales','operating_expense') then 'debit' else 'credit' end) stored,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table finance.expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  account_id uuid references finance.chart_of_accounts(id),
  active boolean not null default true
);

create table finance.payment_methods (
  code text primary key,
  label text not null,
  requires_reference boolean not null default false,
  active boolean not null default true
);
insert into finance.payment_methods values
  ('cash', 'Cash', false, true), ('bank', 'Bank transfer', true, true), ('mtn_momo', 'MTN Mobile Money', true, true),
  ('airtel_money', 'Airtel Money', true, true), ('card', 'Card', true, true), ('other', 'Other', true, true);

create table finance.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('bank','cash','mobile_money')),
  location_id bigint not null references public.locations(id),
  account_id uuid references finance.chart_of_accounts(id),
  account_number text not null default '',
  currency text not null default 'UGX',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (location_id, name)
);
create index bank_accounts_loc_idx on finance.bank_accounts (location_id);

/* ---------- budgets ---------- */
create table finance.budgets (
  id uuid primary key default gen_random_uuid(),
  financial_year integer not null check (financial_year between 2000 and 2100),
  location_id bigint not null references public.locations(id),
  name text not null,
  status text not null default 'draft' check (status in ('draft','active','closed')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (financial_year, location_id, name)
);
create table finance.budget_lines (
  id uuid primary key default gen_random_uuid(),
  budget_id uuid not null references finance.budgets(id) on delete cascade,
  department_id uuid references finance.departments(id),
  expense_category_id uuid references finance.expense_categories(id),
  account_id uuid references finance.chart_of_accounts(id),
  original_amount numeric(20,2) not null check (original_amount >= 0),
  revised_amount numeric(20,2) not null check (revised_amount >= 0),
  note text not null default '',
  updated_at timestamptz not null default now()
);
create unique index budget_lines_unique on finance.budget_lines
  (budget_id, coalesce(department_id, '00000000-0000-0000-0000-000000000000'),
   coalesce(expense_category_id, '00000000-0000-0000-0000-000000000000'), coalesce(account_id, '00000000-0000-0000-0000-000000000000'));
create index budget_lines_budget_idx on finance.budget_lines (budget_id);

/* ---------- requisitions ---------- */
create table finance.requisitions (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default finance.next_number('REQ'),
  location_id bigint not null references public.locations(id),
  department_id uuid references finance.departments(id),
  requester_id uuid not null references public.profiles(id),
  requisition_date date not null default current_date,
  required_by date,
  purpose text not null check (length(trim(purpose)) > 0),
  justification text not null default '',
  expense_category_id uuid references finance.expense_categories(id),
  budget_line_id uuid references finance.budget_lines(id),
  preferred_supplier_id bigint references public.suppliers(id),
  status text not null default 'draft' check (status in (
    'draft','submitted','operations_review','accountant_verification','ceo_approval','approved','procurement',
    'goods_received','invoice_verified','payment','completed','returned','rejected','cancelled','on_hold')),
  estimated_total numeric(20,2) not null default 0 check (estimated_total >= 0),
  budget_exception boolean not null default false,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (required_by is null or required_by >= requisition_date)
);
create index requisitions_loc_status_idx on finance.requisitions (location_id, status);
create index requisitions_requester_idx on finance.requisitions (requester_id);
create index requisitions_created_idx on finance.requisitions (created_at desc);

create table finance.requisition_items (
  id uuid primary key default gen_random_uuid(),
  requisition_id uuid not null references finance.requisitions(id) on delete cascade,
  line_no integer not null,
  description text not null check (length(trim(description)) > 0),
  quantity numeric(20,3) not null check (quantity > 0),
  unit_price numeric(20,2) not null check (unit_price >= 0),
  line_total numeric(20,2) generated always as (round(quantity * unit_price, 2)) stored,
  unique (requisition_id, line_no)
);

create table finance.documents (                 -- supporting files; the file itself lives in Storage
  id uuid primary key default gen_random_uuid(),
  entity text not null,                          -- 'requisition', 'supplier_invoice', 'payment', ...
  entity_id uuid not null,
  location_id bigint references public.locations(id),
  file_name text not null,
  storage_path text not null,
  mime_type text not null default '',
  uploaded_by uuid references public.profiles(id),
  uploaded_at timestamptz not null default now()
);
create index documents_entity_idx on finance.documents (entity, entity_id);

create table finance.approvals (                 -- every decision: who, when, what, why. Append-only.
  id uuid primary key default gen_random_uuid(),
  entity text not null check (entity in ('requisition','payment_voucher','budget_exception')),
  entity_id uuid not null,
  location_id bigint references public.locations(id),
  step text not null,
  action text not null check (action in ('submit','review','verify','approve','reject','return','hold','cancel','release')),
  actor_id uuid not null references public.profiles(id),
  comments text not null default '',
  created_at timestamptz not null default now()
);
create index approvals_entity_idx on finance.approvals (entity, entity_id, created_at);

/* ---------- procurement ---------- */
create table finance.supplier_quotations (
  id uuid primary key default gen_random_uuid(),
  requisition_id uuid not null references finance.requisitions(id),
  supplier_id bigint not null references public.suppliers(id),
  location_id bigint not null references public.locations(id),
  quote_number text not null default '',
  amount numeric(20,2) not null check (amount >= 0),
  valid_until date,
  recommended boolean not null default false,
  note text not null default '',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index quotations_req_idx on finance.supplier_quotations (requisition_id);

create table finance.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default finance.next_number('PO'),
  requisition_id uuid not null references finance.requisitions(id),
  supplier_id bigint not null references public.suppliers(id),
  location_id bigint not null references public.locations(id),
  order_date date not null default current_date,
  expected_date date,
  status text not null default 'draft' check (status in ('draft','issued','partially_received','received','closed','cancelled')),
  subtotal numeric(20,2) not null default 0 check (subtotal >= 0),
  vat_amount numeric(20,2) not null default 0 check (vat_amount >= 0),
  total numeric(20,2) not null default 0 check (total >= 0),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index po_loc_status_idx on finance.purchase_orders (location_id, status);
create index po_req_idx on finance.purchase_orders (requisition_id);
create index po_supplier_idx on finance.purchase_orders (supplier_id);

create table finance.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references finance.purchase_orders(id) on delete cascade,
  requisition_item_id uuid references finance.requisition_items(id),
  inventory_id bigint references public.inventory(id),
  description text not null,
  quantity numeric(20,3) not null check (quantity > 0),
  unit_price numeric(20,2) not null check (unit_price >= 0),
  line_total numeric(20,2) generated always as (round(quantity * unit_price, 2)) stored,
  received_qty numeric(20,3) not null default 0 check (received_qty >= 0)
);
create index poi_po_idx on finance.purchase_order_items (purchase_order_id);

create table finance.goods_received (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default finance.next_number('GRN'),
  purchase_order_id uuid not null references finance.purchase_orders(id),
  location_id bigint not null references public.locations(id),
  received_date date not null default current_date,
  delivery_note text not null default '',
  note text not null default '',
  received_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create index grn_po_idx on finance.goods_received (purchase_order_id);
create table finance.goods_received_items (
  id uuid primary key default gen_random_uuid(),
  goods_received_id uuid not null references finance.goods_received(id) on delete cascade,
  purchase_order_item_id uuid not null references finance.purchase_order_items(id),
  qty_received numeric(20,3) not null check (qty_received >= 0),
  qty_rejected numeric(20,3) not null default 0 check (qty_rejected >= 0),
  check (qty_received + qty_rejected > 0)
);
create index grni_grn_idx on finance.goods_received_items (goods_received_id);

/* ---------- supplier invoices ---------- */
create table finance.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id bigint not null references public.suppliers(id),
  purchase_order_id uuid references finance.purchase_orders(id),
  location_id bigint not null references public.locations(id),
  invoice_number text not null check (length(trim(invoice_number)) > 0),
  invoice_date date not null,
  due_date date not null,
  subtotal numeric(20,2) not null check (subtotal >= 0),
  vat_amount numeric(20,2) not null default 0 check (vat_amount >= 0),
  total numeric(20,2) not null check (total > 0),
  paid_amount numeric(20,2) not null default 0 check (paid_amount >= 0),
  status text not null default 'registered' check (status in ('registered','verified','disputed','partially_paid','paid','cancelled')),
  match_status text not null default 'pending' check (match_status in ('pending','matched','discrepancy','resolved')),
  discrepancy_notes text not null default '',
  registered_by uuid references public.profiles(id),
  verified_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (due_date >= invoice_date),
  check (paid_amount <= total),
  check (total = subtotal + vat_amount)
);
-- duplicate detection: same supplier cannot register the same invoice number twice (case/space-insensitive)
create unique index supplier_invoices_dup on finance.supplier_invoices (supplier_id, lower(trim(invoice_number)));
create index supplier_invoices_loc_idx on finance.supplier_invoices (location_id, status);
create index supplier_invoices_due_idx on finance.supplier_invoices (due_date) where status not in ('paid','cancelled');
create index supplier_invoices_po_idx on finance.supplier_invoices (purchase_order_id);

/* ---------- payment vouchers and payments ---------- */
create table finance.payment_vouchers (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default finance.next_number('PV'),
  location_id bigint not null references public.locations(id),
  supplier_id bigint references public.suppliers(id),
  supplier_invoice_id uuid references finance.supplier_invoices(id),
  beneficiary text not null check (length(trim(beneficiary)) > 0),
  amount numeric(20,2) not null check (amount > 0),
  method text not null references finance.payment_methods(code),
  bank_account_id uuid references finance.bank_accounts(id),
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','rejected','executed','failed','cancelled')),
  prepared_by uuid not null references public.profiles(id),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (approved_by is null or approved_by <> prepared_by),             -- maker-checker
  check (status not in ('approved','executed') or approved_by is not null)
);
create index vouchers_loc_status_idx on finance.payment_vouchers (location_id, status);
create index vouchers_invoice_idx on finance.payment_vouchers (supplier_invoice_id);

create table finance.payments (
  id uuid primary key default gen_random_uuid(),
  voucher_id uuid not null references finance.payment_vouchers(id),
  location_id bigint not null references public.locations(id),
  amount numeric(20,2) not null check (amount > 0),
  payment_date date not null default current_date,
  method text not null references finance.payment_methods(code),
  bank_account_id uuid references finance.bank_accounts(id),
  transaction_reference text not null default '',
  status text not null default 'pending' check (status in ('pending','successful','failed','reversed')),
  executed_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (status <> 'successful' or executed_by is not null),
  check (status <> 'successful' or method = 'cash' or length(trim(transaction_reference)) > 0)   -- never "successful" without a reference
);
create index payments_voucher_idx on finance.payments (voucher_id);
create index payments_loc_date_idx on finance.payments (location_id, payment_date desc);

create table finance.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references finance.payments(id) on delete cascade,
  supplier_invoice_id uuid not null references finance.supplier_invoices(id),
  amount numeric(20,2) not null check (amount > 0),
  unique (payment_id, supplier_invoice_id)
);
create index alloc_invoice_idx on finance.payment_allocations (supplier_invoice_id);

/* =====================================================================
   Database-level business rules (cannot be bypassed by a buggy client)
   ===================================================================== */

-- 1. Requisition status can only move along the approved workflow.
create function finance._req_transition_ok(o text, n text) returns boolean
language sql immutable as $$
  select o = n or (o, n) in (values
    ('draft','submitted'),('draft','cancelled'),
    ('submitted','operations_review'),('operations_review','accountant_verification'),('accountant_verification','ceo_approval'),
    ('ceo_approval','approved'),('approved','procurement'),('procurement','goods_received'),
    ('goods_received','invoice_verified'),('invoice_verified','payment'),('payment','completed'),
    ('submitted','returned'),('operations_review','returned'),('accountant_verification','returned'),('ceo_approval','returned'),
    ('submitted','rejected'),('operations_review','rejected'),('accountant_verification','rejected'),('ceo_approval','rejected'),
    ('returned','draft'),('returned','cancelled'),
    ('submitted','on_hold'),('operations_review','on_hold'),('accountant_verification','on_hold'),('ceo_approval','on_hold'),('approved','on_hold'),
    ('on_hold','operations_review'),('on_hold','accountant_verification'),('on_hold','ceo_approval'),('on_hold','approved'),('on_hold','cancelled'),
    ('approved','cancelled'),('approved','ceo_approval'),('procurement','ceo_approval'))   -- last two = re-approval after a material change
$$;

create function finance._req_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' and new.status <> 'draft' then raise exception 'A requisition must start as a draft'; end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and not finance._req_transition_ok(old.status, new.status) then
    raise exception 'A requisition cannot move from % to %', old.status, new.status;
  end if;
  return new;
end $$;
create trigger requisitions_guard before insert or update on finance.requisitions for each row execute function finance._req_guard();
create trigger requisitions_touch before update on finance.requisitions for each row execute function finance._touch();

-- 2. Items are locked unless the requisition is a draft/returned one (approved ones change only through the re-approval function).
create function finance._req_items_lock() returns trigger language plpgsql as $$
declare v_status text; v_id uuid := coalesce(new.requisition_id, old.requisition_id);
begin
  if current_setting('finance.bypass_lock', true) = 'on' then return coalesce(new, old); end if;
  select status into v_status from finance.requisitions where id = v_id;
  if v_status not in ('draft','returned') then raise exception 'Items can only be changed while the requisition is a draft or returned'; end if;
  return coalesce(new, old);
end $$;
create trigger requisition_items_lock before insert or update or delete on finance.requisition_items for each row execute function finance._req_items_lock();

-- 3. Approvals are append-only, and nobody can approve their own requisition.
create function finance._approvals_guard() returns trigger language plpgsql as $$
declare v_requester uuid;
begin
  if tg_op <> 'INSERT' then raise exception 'Approval records cannot be changed'; end if;
  if new.entity = 'requisition' and new.action in ('approve','verify','review') then
    select requester_id into v_requester from finance.requisitions where id = new.entity_id;
    if v_requester = new.actor_id then raise exception 'You cannot approve your own requisition'; end if;
  end if;
  return new;
end $$;
create trigger approvals_guard before insert or update or delete on finance.approvals for each row execute function finance._approvals_guard();

-- 4. Purchase orders only exist for approved requisitions.
create function finance._po_guard() returns trigger language plpgsql as $$
declare v_status text;
begin
  if tg_op = 'INSERT' then
    select status into v_status from finance.requisitions where id = new.requisition_id;
    if v_status not in ('approved','procurement','goods_received') then raise exception 'A purchase order needs a CEO-approved requisition'; end if;
    if (select location_id from finance.requisitions where id = new.requisition_id) <> new.location_id then
      raise exception 'The purchase order branch must match the requisition branch'; end if;
  end if;
  return new;
end $$;
create trigger po_guard before insert on finance.purchase_orders for each row execute function finance._po_guard();
create trigger po_touch before update on finance.purchase_orders for each row execute function finance._touch();

-- 5. Payments cannot be approved/executed while the linked invoice is unmatched or has an open discrepancy.
create function finance._voucher_guard() returns trigger language plpgsql as $$
declare v_match text; v_loc bigint; v_total numeric; v_paid numeric;
begin
  if new.supplier_invoice_id is not null then
    select match_status, location_id, total, paid_amount into v_match, v_loc, v_total, v_paid from finance.supplier_invoices where id = new.supplier_invoice_id;
    if v_loc <> new.location_id then raise exception 'The voucher branch must match the invoice branch'; end if;
    if new.status in ('approved','executed') and v_match not in ('matched','resolved') then
      raise exception 'Payment is blocked: the invoice is not matched to its order and delivery, or has an unresolved discrepancy'; end if;
    if (tg_op = 'INSERT' or new.amount is distinct from old.amount) and new.amount > v_total - v_paid then raise exception 'The voucher is more than the balance owing on the invoice'; end if;
  end if;
  return new;
end $$;
create trigger voucher_guard before insert or update on finance.payment_vouchers for each row execute function finance._voucher_guard();
create trigger voucher_touch before update on finance.payment_vouchers for each row execute function finance._touch();
create trigger invoice_touch before update on finance.supplier_invoices for each row execute function finance._touch();
create trigger budgets_touch before update on finance.budgets for each row execute function finance._touch();
create trigger budget_lines_touch before update on finance.budget_lines for each row execute function finance._touch();

-- 6. Branch consistency of children (stops a transaction being filed under another branch).
create function finance._branch_match() returns trigger language plpgsql as $$
declare v_parent bigint;
begin
  if tg_table_name = 'goods_received' then select location_id into v_parent from finance.purchase_orders where id = new.purchase_order_id;
  elsif tg_table_name = 'payments' then select location_id into v_parent from finance.payment_vouchers where id = new.voucher_id;
  elsif tg_table_name = 'supplier_invoices' and new.purchase_order_id is not null then select location_id into v_parent from finance.purchase_orders where id = new.purchase_order_id;
  elsif tg_table_name = 'supplier_quotations' then select location_id into v_parent from finance.requisitions where id = new.requisition_id;
  end if;
  if v_parent is not null and v_parent <> new.location_id then raise exception 'Branch mismatch: this record belongs to a different branch than its parent'; end if;
  return new;
end $$;
create trigger grn_branch before insert or update on finance.goods_received for each row execute function finance._branch_match();
create trigger payments_branch before insert or update on finance.payments for each row execute function finance._branch_match();
create trigger invoices_branch before insert or update on finance.supplier_invoices for each row execute function finance._branch_match();
create trigger quotations_branch before insert or update on finance.supplier_quotations for each row execute function finance._branch_match();

/* ---------- supplier master data: extend the existing table, don't duplicate it ---------- */
alter table public.suppliers
  add column if not exists email text not null default '',
  add column if not exists address text not null default '',
  add column if not exists tin text not null default '',
  add column if not exists bank_name text not null default '',
  add column if not exists bank_account text not null default '',
  add column if not exists payment_terms_days integer not null default 30 check (payment_terms_days >= 0),
  add column if not exists vat_registered boolean not null default false,
  add column if not exists active boolean not null default true;
-- the accountant (and finance-access holders) manage suppliers; owner/manager keep the access they already have
create policy suppliers_finance on public.suppliers for all to authenticated
  using (finance.is_finance_user()) with check (finance.is_finance_user());

/* ---------- audit triggers on every finance table that holds business records ---------- */
do $$ declare t text; begin
  foreach t in array array['organisations','settings','departments','chart_of_accounts','expense_categories','payment_methods','bank_accounts',
    'budgets','budget_lines','requisitions','requisition_items','documents','approvals','supplier_quotations','purchase_orders','purchase_order_items',
    'goods_received','goods_received_items','supplier_invoices','payment_vouchers','payments','payment_allocations'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on finance.%1$s for each row execute function finance._audit_row()', t);
  end loop;
end $$;
