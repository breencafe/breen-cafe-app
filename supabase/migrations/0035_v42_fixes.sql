-- Breen Cafe V4.2.1 · Corrections to 0034 (safe to run whether or not 0034 was already applied).
-- Run after 0034_v42_ota_finance_pos_auditor.sql.
--
--  1. vat_tax_report read finance.supplier_invoices.tax_amount, a column that does not exist (it is vat_amount), so the
--     report raised an error whenever the table existed. Cancelled invoices are now excluded, and "today" uses the
--     cafe time zone (public.cafe_today / cafe-local date) instead of the database's UTC date.
--  2. run_due_recurring_expenses moved next_run_date forward but recorded nothing, so due expenses silently vanished.
--     It now writes every occurrence to finance.recurring_expense_runs (audit trail the accountant acts on) and
--     catches up if several periods were missed.
--  3. receive_po_to_stock allowed accountants through its own role check, but adjust_stock_safe (called inside) only
--     allows owner/manager, so accountants always got a confusing error half way. Role check aligned.

/* ---------------------------------------------------------------------
   1. VAT / TAX REPORT
   --------------------------------------------------------------------- */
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
  v_loc bigint := p_location;
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Invalid date range'; end if;

  -- managers only ever see their own branch
  if v_role = 'manager' then v_loc := public.my_location(); end if;

  select coalesce(nullif(value, '')::numeric, 18) into v_rate
  from finance.settings where key = 'vat_rate_pct';
  v_rate := coalesce(v_rate, 18);

  select coalesce(sum(total), 0) into v_sales_gross
  from public.orders
  where status <> 'cancelled'
    and (created_at at time zone 'Africa/Kampala')::date between p_from and p_to
    and (v_loc is null or location_id = v_loc);

  v_output_vat := round(v_sales_gross * v_rate / (100 + v_rate), 2);

  select coalesce(sum(vat_amount), 0) into v_input_vat
  from finance.supplier_invoices
  where status <> 'cancelled'
    and invoice_date between p_from and p_to
    and (v_loc is null or location_id = v_loc);

  return jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'vat_rate_pct', v_rate,
    'gross_sales', v_sales_gross,
    'output_vat', v_output_vat,
    'input_vat', v_input_vat,
    'net_vat_payable', round(v_output_vat - v_input_vat, 2)
  );
end $$;

revoke all on function finance.vat_tax_report(date, date, bigint) from public, anon, authenticated;
grant execute on function finance.vat_tax_report(date, date, bigint) to authenticated;

/* ---------------------------------------------------------------------
   2. RECURRING EXPENSES: record what became due
   --------------------------------------------------------------------- */
create table if not exists finance.recurring_expense_runs (
  id uuid primary key default gen_random_uuid(),
  recurring_expense_id uuid not null references finance.recurring_expenses(id) on delete cascade,
  location_id bigint not null references public.locations(id),
  title text not null,
  vendor_name text not null default '',
  category text not null default '',
  amount numeric(20,2) not null check (amount > 0),
  due_date date not null,
  run_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (recurring_expense_id, due_date)          -- running twice can never record the same occurrence twice
);

alter table finance.recurring_expense_runs enable row level security;
drop policy if exists rec_exp_runs_read on finance.recurring_expense_runs;
create policy rec_exp_runs_read on finance.recurring_expense_runs for select to authenticated
  using (public.my_role() in ('owner', 'accountant', 'manager'));

create or replace function finance.run_due_recurring_expenses() returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'accountant');
  v_rec record;
  v_next date;
  v_count int := 0;
  v_today date := (now() at time zone 'Africa/Kampala')::date;
begin
  for v_rec in
    select * from finance.recurring_expenses
    where active and next_run_date <= v_today
    order by next_run_date
    for update
  loop
    v_next := v_rec.next_run_date;
    -- catch up every missed period, but never loop more than 366 times for one expense
    for i in 1..366 loop
      exit when v_next > v_today;
      insert into finance.recurring_expense_runs
        (recurring_expense_id, location_id, title, vendor_name, category, amount, due_date, run_by)
      values
        (v_rec.id, v_rec.location_id, v_rec.title, v_rec.vendor_name, v_rec.category, v_rec.amount, v_next, auth.uid())
      on conflict (recurring_expense_id, due_date) do nothing;
      if found then v_count := v_count + 1; end if;

      v_next := (case v_rec.frequency
        when 'weekly' then v_next + interval '7 days'
        when 'quarterly' then v_next + interval '3 months'
        else v_next + interval '1 month'
      end)::date;
    end loop;

    update finance.recurring_expenses set next_run_date = v_next where id = v_rec.id;
  end loop;

  return jsonb_build_object('processed', v_count, 'run_date', v_today);
end $$;

revoke all on function finance.run_due_recurring_expenses() from public, anon, authenticated;
grant execute on function finance.run_due_recurring_expenses() to authenticated;

/* ---------------------------------------------------------------------
   3. PO -> STOCK: role check must match adjust_stock_safe (owner, manager)
   --------------------------------------------------------------------- */
create or replace function finance.receive_po_to_stock(
  p_location_id bigint,
  p_items jsonb,
  p_reference text default ''
) returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'manager');
  v_item jsonb;
  v_mid bigint;
  v_qty int;
  v_updated int := 0;
begin
  if not public.can_access_branch(p_location_id) then
    raise exception 'Unauthorized branch stock receipt';
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_mid := nullif(v_item->>'menu_item_id', '')::bigint;
    v_qty := coalesce(nullif(v_item->>'quantity', '')::int, 0);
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

/* ---------------------------------------------------------------------
   4. DASHBOARD SUMMARY: cafe-local dates and per-branch stock
   The 0031 version compared created_at::date / current_date in the database's UTC time zone, so between midnight and
   03:00 in Uganda "today" still showed yesterday's figures, and low-stock used the cafe-wide stock column even when a
   branch was selected (branch_stock is the per-branch truth, as in public.low_stock_items).
   --------------------------------------------------------------------- */
create or replace function public.dashboard_summary_v4(
  p_location bigint default null,
  p_from date default null,
  p_to date default null
) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'manager', 'accountant', 'cashier');
  v_loc bigint := case when v_role in ('owner', 'manager', 'accountant') then p_location else public.my_location() end;
  v_today date := public.cafe_today();
  v_from date := coalesce(p_from, v_today - 30);
  v_to date := coalesce(p_to, v_today);
begin
  if v_to < v_from then
    raise exception 'Invalid date range';
  end if;

  return jsonb_build_object(
    'from', v_from,
    'to', v_to,
    'location_id', v_loc,
    'sales_total', coalesce((
      select sum(total) from public.orders
      where status <> 'cancelled'
        and (created_at at time zone 'Africa/Kampala')::date between v_from and v_to
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'orders_count', coalesce((
      select count(*) from public.orders
      where status <> 'cancelled'
        and (created_at at time zone 'Africa/Kampala')::date between v_from and v_to
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'today_sales', coalesce((
      select sum(total) from public.orders
      where status <> 'cancelled'
        and (created_at at time zone 'Africa/Kampala')::date = v_today
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'low_stock_count', coalesce((
      select count(*) from public.menu_items m
      left join public.branch_stock bs on v_loc is not null and bs.menu_item_id = m.id and bs.location_id = v_loc
      where m.track_stock and m.available
        and coalesce(bs.stock, m.stock) <= 5
        and (v_loc is null or not exists (
          select 1 from public.menu_branch_hidden h where h.menu_item_id = m.id and h.location_id = v_loc
        ))
    ), 0),
    'meals_served_today', coalesce((
      select count(*) from public.meal_serves
      where serve_date = v_today and status = 'completed'
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'active_meal_members', coalesce((
      select count(*) from public.meal_members
      where status = 'active'
        and (v_loc is null or location_id = v_loc)
    ), 0)
  );
end $$;

revoke all on function public.dashboard_summary_v4(bigint, date, date) from public, anon, authenticated;
grant execute on function public.dashboard_summary_v4(bigint, date, date) to authenticated;
