-- Breen Cafe V4.2.5 · lets the VAT, dashboard and end-of-day reports use the indexes on orders.
-- 0035/0037 compared (created_at at time zone 'Africa/Kampala')::date with the requested days. That is correct, but it
-- wraps the column in an expression, so PostgreSQL cannot use orders_created_idx / orders_location_idx and reads the
-- whole table. The same days are now written as a half-open range on created_at (local midnight to local midnight),
-- which returns exactly the same rows and is index-friendly. refunds had no index on created_at; one is added.
create index if not exists refunds_created_idx on public.refunds (created_at);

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
    and created_at >= p_from::timestamp at time zone 'Africa/Kampala' and created_at < (p_to + 1)::timestamp at time zone 'Africa/Kampala'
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
        and created_at >= v_from::timestamp at time zone 'Africa/Kampala' and created_at < (v_to + 1)::timestamp at time zone 'Africa/Kampala'
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'orders_count', coalesce((
      select count(*) from public.orders
      where status <> 'cancelled'
        and created_at >= v_from::timestamp at time zone 'Africa/Kampala' and created_at < (v_to + 1)::timestamp at time zone 'Africa/Kampala'
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'today_sales', coalesce((
      select sum(total) from public.orders
      where status <> 'cancelled'
        and created_at >= v_today::timestamp at time zone 'Africa/Kampala' and created_at < (v_today + 1)::timestamp at time zone 'Africa/Kampala'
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


create or replace function public.branch_eod_comparison(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'accountant');
  v_d date := coalesce(p_date, public.cafe_today());
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'location_id', l.id,
      'branch_name', l.name,
      'orders_count', coalesce((select count(*) from public.orders o
         where o.location_id = l.id and o.status <> 'cancelled' and o.created_at >= v_d::timestamp at time zone 'Africa/Kampala' and o.created_at < (v_d + 1)::timestamp at time zone 'Africa/Kampala'), 0),
      'sales_total', coalesce((select sum(o.total) from public.orders o
         where o.location_id = l.id and o.status <> 'cancelled' and o.created_at >= v_d::timestamp at time zone 'Africa/Kampala' and o.created_at < (v_d + 1)::timestamp at time zone 'Africa/Kampala'), 0),
      'cash_total', coalesce((select sum(p.amount) from public.payments p join public.orders o on o.id = p.order_id
         where o.location_id = l.id and o.status <> 'cancelled' and o.created_at >= v_d::timestamp at time zone 'Africa/Kampala' and o.created_at < (v_d + 1)::timestamp at time zone 'Africa/Kampala' and p.method = 'cash'), 0),
      'momo_total', coalesce((select sum(p.amount) from public.payments p join public.orders o on o.id = p.order_id
         where o.location_id = l.id and o.status <> 'cancelled' and o.created_at >= v_d::timestamp at time zone 'Africa/Kampala' and o.created_at < (v_d + 1)::timestamp at time zone 'Africa/Kampala'
           and p.method in ('mtn_momo', 'airtel_money')), 0),
      'refunds_total', coalesce((select sum(r.amount) from public.refunds r join public.orders o on o.id = r.order_id
         where o.location_id = l.id and r.created_at >= v_d::timestamp at time zone 'Africa/Kampala' and r.created_at < (v_d + 1)::timestamp at time zone 'Africa/Kampala'), 0),
      'meals_served', coalesce((select count(*) from public.meal_serves ms
         where ms.location_id = l.id and ms.serve_date = v_d and ms.status = 'completed'), 0)
    ) order by l.id)
    from public.locations l
    where l.active
  ), '[]'::jsonb);
end $$;

revoke all on function public.branch_eod_comparison(date) from public, anon, authenticated;
grant execute on function public.branch_eod_comparison(date) to authenticated;

