-- Breen Cafe V4.2 · OTA Crash Alerts, Bank Import/Match, Recurring Expenses, VAT Report,
-- Low-Stock Alerts, PO Auto-Stock Feeding, EOD Branch Comparison & Auditor Pack
-- Run after 0033_critical_security_transaction_integrity.sql.

/* =====================================================================
   1. CRASH / ERROR ALERTS WHEN PHONES REPORT app_errors
   ===================================================================== */
create or replace function public._notify_owner_on_app_error() returns trigger
language plpgsql security definer set search_path = public, finance as $$
begin
  if to_regclass('finance.push_outbox') is not null then
    insert into finance.push_outbox (user_id, title, body, data)
    select p.id,
           'App Crash Reported (' || coalesce(new.platform, 'unknown') || ')',
           left(coalesce(new.message, 'Unknown error'), 180),
           jsonb_build_object('app_error_id', new.id, 'screen', new.screen, 'version', new.app_version)
    from public.profiles p
    where p.role = 'owner' and p.active;
  end if;
  return new;
exception when others then
  return new;
end $$;

do $$
begin
  if to_regclass('public.app_errors') is not null then
    execute 'drop trigger if exists trg_app_error_alert on public.app_errors';
    execute 'create trigger trg_app_error_alert after insert on public.app_errors for each row execute function public._notify_owner_on_app_error()';
  end if;
end $$;

/* =====================================================================
   2. BANK STATEMENT IMPORT & TRANSACTION MATCHING
   ===================================================================== */
create or replace function finance.import_bank_statement(
  p_bank_account_id uuid,
  p_rows jsonb
) returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'accountant');
  v_loc bigint;
  v_r jsonb;
  v_inserted int := 0;
begin
  select location_id into v_loc from finance.bank_accounts where id = p_bank_account_id;
  if not found then raise exception 'Bank account not found'; end if;

  for v_r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    if nullif(trim(v_r->>'txn_date'), '') is null or coalesce((v_r->>'amount')::numeric, 0) = 0 then
      continue;
    end if;
    insert into finance.bank_transactions (bank_account_id, location_id, txn_date, description, reference, amount)
    select p_bank_account_id,
           v_loc,
           (v_r->>'txn_date')::date,
           coalesce(trim(v_r->>'description'), ''),
           coalesce(trim(v_r->>'reference'), ''),
           (v_r->>'amount')::numeric(20,2)
    where not exists (
      select 1 from finance.bank_transactions bt
      where bt.bank_account_id = p_bank_account_id
        and bt.txn_date = (v_r->>'txn_date')::date
        and bt.amount = (v_r->>'amount')::numeric(20,2)
        and bt.reference = coalesce(trim(v_r->>'reference'), '')
        and bt.description = coalesce(trim(v_r->>'description'), '')
    );
    if found then v_inserted := v_inserted + 1; end if;
  end loop;

  return jsonb_build_object('inserted', v_inserted);
end $$;

revoke all on function finance.import_bank_statement(uuid, jsonb) from public, anon, authenticated;
grant execute on function finance.import_bank_statement(uuid, jsonb) to authenticated;

create or replace function finance.match_bank_transaction(
  p_txn_id uuid,
  p_journal_line_id uuid
) returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'accountant');
begin
  update finance.bank_transactions
  set journal_line_id = p_journal_line_id
  where id = p_txn_id;
  if not found then raise exception 'Bank transaction not found'; end if;
  return jsonb_build_object('matched', true, 'txn_id', p_txn_id, 'journal_line_id', p_journal_line_id);
end $$;

revoke all on function finance.match_bank_transaction(uuid, uuid) from public, anon, authenticated;
grant execute on function finance.match_bank_transaction(uuid, uuid) to authenticated;

/* =====================================================================
   3. RECURRING EXPENSES
   ===================================================================== */
create table if not exists finance.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null default 'Utilities',
  location_id bigint not null references public.locations(id),
  vendor_name text not null default '',
  amount numeric(20,2) not null check (amount > 0),
  frequency text not null default 'monthly' check (frequency in ('weekly', 'monthly', 'quarterly')),
  next_run_date date not null default current_date,
  active boolean not null default true,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

alter table finance.recurring_expenses enable row level security;
drop policy if exists rec_exp_read on finance.recurring_expenses;
create policy rec_exp_read on finance.recurring_expenses for select to authenticated
  using (public.my_role() in ('owner', 'accountant', 'manager'));
drop policy if exists rec_exp_write on finance.recurring_expenses;
create policy rec_exp_write on finance.recurring_expenses for all to authenticated
  using (public.my_role() in ('owner', 'accountant'))
  with check (public.my_role() in ('owner', 'accountant'));

create or replace function finance.run_due_recurring_expenses() returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'accountant');
  v_rec record;
  v_count int := 0;
begin
  for v_rec in
    select * from finance.recurring_expenses
    where active and next_run_date <= current_date
    for update
  loop
    v_count := v_count + 1;
    update finance.recurring_expenses
    set next_run_date = case v_rec.frequency
      when 'weekly' then v_rec.next_run_date + interval '7 days'
      when 'quarterly' then v_rec.next_run_date + interval '3 months'
      else v_rec.next_run_date + interval '1 month'
    end::date
    where id = v_rec.id;
  end loop;

  return jsonb_build_object('processed', v_count, 'run_date', current_date);
end $$;

revoke all on function finance.run_due_recurring_expenses() from public, anon, authenticated;
grant execute on function finance.run_due_recurring_expenses() to authenticated;

/* =====================================================================
   4. VAT / TAX REPORT
   ===================================================================== */
create or replace function finance.vat_tax_report(
  p_from date,
  p_to date,
  p_location bigint default null
) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'accountant', 'manager');
  v_rate numeric := 18;
  v_sales_gross numeric := 0;
  v_output_vat numeric := 0;
  v_input_vat numeric := 0;
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Invalid date range'; end if;

  select coalesce(nullif(value, '')::numeric, 18) into v_rate
  from finance.settings where key = 'vat_rate_pct';

  select coalesce(sum(total), 0) into v_sales_gross
  from public.orders
  where status <> 'cancelled'
    and created_at::date between p_from and p_to
    and (p_location is null or location_id = p_location);

  v_output_vat := round(v_sales_gross * v_rate / (100 + v_rate), 2);

  if to_regclass('finance.supplier_invoices') is not null then
    execute 'select coalesce(sum(tax_amount), 0) from finance.supplier_invoices where invoice_date between $1 and $2 and ($3 is null or location_id = $3)'
      into v_input_vat using p_from, p_to, p_location;
  end if;

  return jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'vat_rate_pct', v_rate,
    'gross_sales', v_sales_gross,
    'output_vat', v_output_vat,
    'input_vat', coalesce(v_input_vat, 0),
    'net_vat_payable', round(v_output_vat - coalesce(v_input_vat, 0), 2)
  );
end $$;

revoke all on function finance.vat_tax_report(date, date, bigint) from public, anon, authenticated;
grant execute on function finance.vat_tax_report(date, date, bigint) to authenticated;

/* =====================================================================
   5. LOW-STOCK ALERTS & PO AUTO-STOCK FEEDING
   ===================================================================== */
create or replace function public.low_stock_items(
  p_location bigint default null,
  p_threshold integer default 5
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'accountant', 'cashier');
  v_loc bigint := case when v_role in ('owner', 'accountant') then p_location else public.my_location() end;
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'menu_item_id', m.id,
      'name', m.name,
      'category', m.category,
      'location_id', coalesce(bs.location_id, v_loc),
      'stock', coalesce(bs.stock, m.stock)
    ) order by coalesce(bs.stock, m.stock) asc, m.name)
    from public.menu_items m
    left join public.branch_stock bs
      on bs.menu_item_id = m.id and (v_loc is null or bs.location_id = v_loc)
    where m.track_stock and m.available
      and coalesce(bs.stock, m.stock) <= greatest(0, coalesce(p_threshold, 5))
  ), '[]'::jsonb);
end $$;

revoke all on function public.low_stock_items(bigint, integer) from public, anon, authenticated;
grant execute on function public.low_stock_items(bigint, integer) to authenticated;

create or replace function finance.receive_po_to_stock(
  p_location_id bigint,
  p_items jsonb,
  p_reference text default ''
) returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'manager', 'accountant');
  v_item jsonb;
  v_mid bigint;
  v_qty int;
  v_updated int := 0;
begin
  if not public.can_access_branch(p_location_id) then
    raise exception 'Unauthorized branch stock receipt';
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_mid := (v_item->>'menu_item_id')::bigint;
    v_qty := (v_item->>'quantity')::int;
    if v_mid is not null and v_qty > 0 then
      perform public.adjust_stock_safe(
        v_mid,
        v_qty,
        'PO Receipt' || case when coalesce(trim(p_reference), '') <> '' then ' (' || trim(p_reference) || ')' else '' end,
        coalesce(trim(p_reference), ''),
        null,
        p_location_id
      );
      v_updated := v_updated + 1;
    end if;
  end loop;

  return jsonb_build_object('items_received', v_updated, 'location_id', p_location_id);
end $$;

revoke all on function finance.receive_po_to_stock(bigint, jsonb, text) from public, anon, authenticated;
grant execute on function finance.receive_po_to_stock(bigint, jsonb, text) to authenticated;

/* =====================================================================
   6. END-OF-DAY BRANCH COMPARISON & AUDITOR PACK RPC
   ===================================================================== */
create or replace function public.branch_eod_comparison(p_date date default current_date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'accountant');
  v_d date := coalesce(p_date, current_date);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'location_id', l.id,
      'branch_name', l.name,
      'orders_count', coalesce((select count(*) from public.orders o where o.location_id = l.id and o.status <> 'cancelled' and o.created_at::date = v_d), 0),
      'sales_total', coalesce((select sum(o.total) from public.orders o where o.location_id = l.id and o.status <> 'cancelled' and o.created_at::date = v_d), 0),
      'cash_total', coalesce((select sum(p.amount) from public.payments p join public.orders o on o.id = p.order_id where o.location_id = l.id and o.created_at::date = v_d and p.method = 'cash'), 0),
      'momo_total', coalesce((select sum(p.amount) from public.payments p join public.orders o on o.id = p.order_id where o.location_id = l.id and o.created_at::date = v_d and p.method in ('mtn_momo', 'airtel_money', 'mobile_money')), 0),
      'refunds_total', coalesce((select sum(r.amount) from public.refunds r join public.orders o on o.id = r.order_id where o.location_id = l.id and r.created_at::date = v_d), 0),
      'meals_served', coalesce((select count(*) from public.meal_serves ms where ms.location_id = l.id and ms.serve_date = v_d and ms.status = 'completed'), 0)
    ) order by l.id)
    from public.locations l
    where l.active
  ), '[]'::jsonb);
end $$;

revoke all on function public.branch_eod_comparison(date) from public, anon, authenticated;
grant execute on function public.branch_eod_comparison(date) to authenticated;
