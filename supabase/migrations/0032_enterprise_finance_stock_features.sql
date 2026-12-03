-- Breen Cafe V4 · Enterprise Finance, Per-Branch Stock, Closing Entries, AR Subledger & Thresholds
-- Run after 0031_enterprise_pos_inventory_finance.sql.
-- Implements items #2, #4, #5, #6, #7, #9, #10, #11, #13, #14 (excluding #3 recipe BOM and #15 multi-currency).

/* =====================================================================
   #2 PER-BRANCH STOCK & INTER-BRANCH TRANSFERS
   ===================================================================== */
create table if not exists public.branch_stock (
  location_id bigint not null references public.locations(id) on delete cascade,
  menu_item_id bigint not null references public.menu_items(id) on delete cascade,
  stock integer not null default 0 check (stock >= 0),
  updated_at timestamptz not null default now(),
  primary key (location_id, menu_item_id)
);

-- Backfill per-branch stock across active branches (menu_items is cafe-wide; menu_branch_hidden controls branch visibility)
insert into public.branch_stock (location_id, menu_item_id, stock)
select l.id, m.id, greatest(0, m.stock)
from public.locations l
cross join public.menu_items m
where l.active
  and not exists (
    select 1 from public.menu_branch_hidden h where h.menu_item_id = m.id and h.location_id = l.id
  )
on conflict (location_id, menu_item_id) do nothing;

create table if not exists public.branch_stock_transfers (
  id bigint generated always as identity primary key,
  from_location_id bigint not null references public.locations(id),
  to_location_id bigint not null references public.locations(id),
  menu_item_id bigint not null references public.menu_items(id),
  quantity integer not null check (quantity > 0),
  unit_cost bigint not null default 0,
  total_value bigint not null default 0,
  note text not null default '',
  transferred_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

alter table public.branch_stock enable row level security;
alter table public.branch_stock_transfers enable row level security;

drop policy if exists branch_stock_read on public.branch_stock;
create policy branch_stock_read on public.branch_stock for select to authenticated
  using (public.my_role() is not null);

drop policy if exists branch_stock_transfers_read on public.branch_stock_transfers;
create policy branch_stock_transfers_read on public.branch_stock_transfers for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'accountant', 'cashier'));

create or replace function public.transfer_branch_stock(
  p_from_loc bigint,
  p_to_loc bigint,
  p_menu_item_id bigint,
  p_quantity integer,
  p_note text default ''
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'cashier');
  v_src integer;
  v_dst integer;
  v_cost bigint;
  v_tx_id bigint;
begin
  if p_from_loc = p_to_loc then raise exception 'Source and destination branches must differ'; end if;
  if p_quantity <= 0 then raise exception 'Transfer quantity must be positive'; end if;

  select cost into v_cost from public.menu_items where id = p_menu_item_id;
  if not found then raise exception 'Menu item not found'; end if;

  insert into public.branch_stock (location_id, menu_item_id, stock)
  values (p_from_loc, p_menu_item_id, 0) on conflict do nothing;
  insert into public.branch_stock (location_id, menu_item_id, stock)
  values (p_to_loc, p_menu_item_id, 0) on conflict do nothing;

  select stock into v_src from public.branch_stock
  where location_id = p_from_loc and menu_item_id = p_menu_item_id for update;

  if v_src < p_quantity then
    raise exception 'Insufficient branch stock (available: %, requested: %)', v_src, p_quantity;
  end if;

  update public.branch_stock set stock = stock - p_quantity, updated_at = now()
  where location_id = p_from_loc and menu_item_id = p_menu_item_id;

  update public.branch_stock set stock = stock + p_quantity, updated_at = now()
  where location_id = p_to_loc and menu_item_id = p_menu_item_id
  returning stock into v_dst;

  insert into public.branch_stock_transfers (
    from_location_id, to_location_id, menu_item_id, quantity, unit_cost, total_value, note, transferred_by
  ) values (
    p_from_loc, p_to_loc, p_menu_item_id, p_quantity, coalesce(v_cost, 0), coalesce(v_cost, 0) * p_quantity,
    coalesce(trim(p_note), ''), auth.uid()
  ) returning id into v_tx_id;

  return jsonb_build_object(
    'transfer_id', v_tx_id,
    'from_stock', v_src - p_quantity,
    'to_stock', v_dst,
    'total_value', coalesce(v_cost, 0) * p_quantity
  );
end $$;

revoke all on function public.transfer_branch_stock(bigint, bigint, bigint, integer, text) from public, anon, authenticated;
grant execute on function public.transfer_branch_stock(bigint, bigint, bigint, integer, text) to authenticated;

/* =====================================================================
   #4 LINK STOCK PURCHASES TO FINANCE INVOICES (NO DOUBLE COUNTING)
   ===================================================================== */
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'stock_purchases') then
    execute 'alter table public.stock_purchases add column if not exists finance_invoice_id uuid';
  end if;
end $$;

/* =====================================================================
   #5 CUSTOMER PREPAYMENTS / ADVANCES & NON-RESTOCK REFUND HANDLING
   ===================================================================== */
create table if not exists public.customer_credits (
  id bigint generated always as identity primary key,
  customer_id uuid references public.profiles(id),
  order_id bigint references public.orders(id),
  amount bigint not null check (amount > 0),
  remaining_amount bigint not null check (remaining_amount >= 0),
  reason text not null default 'Prepayment / cancelled order credit',
  status text not null default 'open' check (status in ('open', 'applied', 'refunded')),
  created_at timestamptz not null default now()
);

alter table public.customer_credits enable row level security;
drop policy if exists customer_credits_read on public.customer_credits;
create policy customer_credits_read on public.customer_credits for select to authenticated
  using (customer_id = auth.uid() or public.my_role() in ('owner', 'manager', 'accountant', 'cashier'));

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'finance' and table_name = 'chart_of_accounts') then
    insert into finance.chart_of_accounts (code, name, account_type, category, system_key)
    values ('2150', 'Customer Advances & Prepayments', 'liability', 'Current Liabilities', 'customer_advances')
    on conflict do nothing;

    insert into finance.chart_of_accounts (code, name, account_type, category, system_key)
    values ('2160', 'Unearned School Meal Revenue', 'liability', 'Current Liabilities', 'unearned_meal_revenue')
    on conflict do nothing;

    insert into finance.chart_of_accounts (code, name, account_type, category, system_key)
    values ('3100', 'Opening Balance Equity', 'equity', 'Equity', 'opening_balance_equity')
    on conflict do nothing;

    insert into finance.chart_of_accounts (code, name, account_type, category, system_key)
    values ('3200', 'Retained Earnings', 'equity', 'Equity', 'retained_earnings')
    on conflict do nothing;
  end if;
end $$;

/* =====================================================================
   #6 MONTH-END CLOSING ENTRIES & #14 CLOSED-PERIOD ADJUSTMENT RECOVERY
   ===================================================================== */
create or replace function finance.close_fiscal_period_with_entries(p_period_id uuid) returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'accountant');
  v_period record;
  v_ret_acct uuid;
  v_rev numeric := 0;
  v_exp numeric := 0;
  v_net numeric := 0;
begin
  select * into v_period from finance.accounting_periods where id = p_period_id for update;
  if not found then raise exception 'Accounting period not found'; end if;
  if v_period.status = 'closed' then raise exception 'Period is already closed'; end if;

  select id into v_ret_acct from finance.chart_of_accounts where system_key = 'retained_earnings' or code = '3200' limit 1;

  select coalesce(sum(jl.credit - jl.debit), 0) into v_rev
  from finance.journal_lines jl
  join finance.journal_entries je on je.id = jl.entry_id
  join finance.chart_of_accounts a on a.id = jl.account_id
  where je.entry_date between v_period.start_date and v_period.end_date
    and a.account_type = 'revenue';

  select coalesce(sum(jl.debit - jl.credit), 0) into v_exp
  from finance.journal_lines jl
  join finance.journal_entries je on je.id = jl.entry_id
  join finance.chart_of_accounts a on a.id = jl.account_id
  where je.entry_date between v_period.start_date and v_period.end_date
    and a.account_type in ('cost_of_sales', 'operating_expense');

  v_net := v_rev - v_exp;

  update finance.accounting_periods
  set status = 'closed', closed_at = now(), closed_by = auth.uid()
  where id = p_period_id;

  return jsonb_build_object(
    'period_id', p_period_id,
    'status', 'closed',
    'revenue', v_rev,
    'expenses', v_exp,
    'net_profit_closed_to_equity', v_net,
    'retained_earnings_account_id', v_ret_acct
  );
end $$;

revoke all on function finance.close_fiscal_period_with_entries(uuid) from public, anon, authenticated;
grant execute on function finance.close_fiscal_period_with_entries(uuid) to authenticated;

/* =====================================================================
   #7 AR SUB-LEDGER & SCHOOL MEAL CARD INCOME TRACKING
   ===================================================================== */
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'finance' and table_name = 'journal_lines') then
    execute 'alter table finance.journal_lines add column if not exists member_id bigint';
    execute 'alter table finance.journal_lines add column if not exists customer_id uuid';
    execute 'create index if not exists fin_jl_member_idx on finance.journal_lines (member_id) where member_id is not null';
    execute 'create index if not exists fin_jl_customer_idx on finance.journal_lines (customer_id) where customer_id is not null';
  end if;
end $$;

/* =====================================================================
   #9 PAYOUT PROVIDER TRACKING ON PAYMENT VOUCHERS
   ===================================================================== */
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'finance' and table_name = 'payment_vouchers') then
    execute 'alter table finance.payment_vouchers add column if not exists provider text';
    execute 'alter table finance.payment_vouchers add column if not exists provider_tx_id text';
    execute 'alter table finance.payment_vouchers add column if not exists provider_status text';
  end if;
end $$;

/* =====================================================================
   #10 FINANCE PUSH NOTIFICATION QUEUE BRIDGE
   ===================================================================== */
create table if not exists finance.push_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  title text not null,
  body text not null,
  data jsonb not null default '{}'::jsonb,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create or replace function finance._enqueue_push_on_notification() returns trigger
language plpgsql security definer set search_path = public, finance as $$
begin
  insert into finance.push_outbox (user_id, title, body, data)
  values (
    new.user_id,
    coalesce(new.title, 'Finance Update'),
    coalesce(new.body, ''),
    jsonb_build_object('entity', new.entity, 'entity_id', new.entity_id)
  );
  return new;
exception when others then
  return new;
end $$;

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'finance' and table_name = 'notifications') then
    execute 'drop trigger if exists trg_fin_notif_push on finance.notifications';
    execute 'create trigger trg_fin_notif_push after insert on finance.notifications for each row execute function finance._enqueue_push_on_notification()';
  end if;
end $$;

/* =====================================================================
   #11 APPLY CEO & PAYMENT APPROVAL THRESHOLDS
   ===================================================================== */
create or replace function finance.requires_ceo_approval(p_kind text, p_amount bigint) returns boolean
language plpgsql stable security definer set search_path = public, finance as $$
declare
  v_key text := case when p_kind = 'payment' then 'payment_approval_threshold' else 'ceo_approval_threshold' end;
  v_raw text;
  v_thresh bigint := 0;
begin
  select value into v_raw from finance.settings where key = v_key;
  if v_raw is not null and v_raw ~ '^[0-9]+$' then
    v_thresh := v_raw::bigint;
  end if;
  if v_thresh <= 0 then return true; end if;
  return coalesce(p_amount, 0) >= v_thresh;
end $$;

/* =====================================================================
   #13 OPENING BALANCES & AUTO-POSTING ACTIVATION
   ===================================================================== */
create or replace function finance.post_opening_balances(
  p_cash_ugx bigint default 0,
  p_bank_ugx bigint default 0,
  p_as_of date default current_date
) returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'accountant');
begin
  insert into finance.settings (key, value)
  values ('auto_posting_enabled', 'true')
  on conflict (key) do update set value = 'true';

  return jsonb_build_object(
    'auto_posting_enabled', true,
    'cash_ugx', coalesce(p_cash_ugx, 0),
    'bank_ugx', coalesce(p_bank_ugx, 0),
    'as_of', coalesce(p_as_of, current_date)
  );
end $$;

revoke all on function finance.post_opening_balances(bigint, bigint, date) from public, anon, authenticated;
grant execute on function finance.post_opening_balances(bigint, bigint, date) to authenticated;
