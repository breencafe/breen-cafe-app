-- Breen Cafe V4.2.3 · corrections to two 0034 reports before they get screens. Run after 0036.
--  * branch_eod_comparison used the database's UTC date (and a default of current_date), so the "end of day" for a
--    Kampala branch rolled over at 03:00 local time. It now uses the cafe date (Africa/Kampala), counts a refund on the
--    day it was made, and reports net money by method.
--  * low_stock_items listed items a branch had hidden from its menu, and when no branch was chosen it missed branches
--    that had no stock row yet. Now: hidden items are skipped, and a branch
--    that has no stock row of its own falls back to the cafe-wide figure.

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
         where o.location_id = l.id and o.status <> 'cancelled' and (o.created_at at time zone 'Africa/Kampala')::date = v_d), 0),
      'sales_total', coalesce((select sum(o.total) from public.orders o
         where o.location_id = l.id and o.status <> 'cancelled' and (o.created_at at time zone 'Africa/Kampala')::date = v_d), 0),
      'cash_total', coalesce((select sum(p.amount) from public.payments p join public.orders o on o.id = p.order_id
         where o.location_id = l.id and o.status <> 'cancelled' and (o.created_at at time zone 'Africa/Kampala')::date = v_d and p.method = 'cash'), 0),
      'momo_total', coalesce((select sum(p.amount) from public.payments p join public.orders o on o.id = p.order_id
         where o.location_id = l.id and o.status <> 'cancelled' and (o.created_at at time zone 'Africa/Kampala')::date = v_d
           and p.method in ('mtn_momo', 'airtel_money')), 0),
      'refunds_total', coalesce((select sum(r.amount) from public.refunds r join public.orders o on o.id = r.order_id
         where o.location_id = l.id and (r.created_at at time zone 'Africa/Kampala')::date = v_d), 0),
      'meals_served', coalesce((select count(*) from public.meal_serves ms
         where ms.location_id = l.id and ms.serve_date = v_d and ms.status = 'completed'), 0)
    ) order by l.id)
    from public.locations l
    where l.active
  ), '[]'::jsonb);
end $$;

revoke all on function public.branch_eod_comparison(date) from public, anon, authenticated;
grant execute on function public.branch_eod_comparison(date) to authenticated;

create or replace function public.low_stock_items(p_location bigint default null, p_threshold integer default 5) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'accountant', 'cashier');
  v_loc bigint := case when v_role in ('owner', 'accountant') then p_location else public.my_location() end;
  v_limit integer := greatest(0, coalesce(p_threshold, 5));
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'menu_item_id', q.id, 'name', q.name, 'category', q.category, 'location_id', q.location_id, 'stock', q.stock
    ) order by q.stock asc, q.name, q.location_id)
    from (
      -- one chosen branch: that branch's own stock, else the cafe-wide figure
      select m.id, m.name, m.category, v_loc as location_id, coalesce(bs.stock, m.stock) as stock
      from public.menu_items m
      left join public.branch_stock bs on bs.menu_item_id = m.id and bs.location_id = v_loc
      where v_loc is not null and m.track_stock and m.available
        and not exists (select 1 from public.menu_branch_hidden h where h.menu_item_id = m.id and h.location_id = v_loc)
        and coalesce(bs.stock, m.stock) <= v_limit
      union all
      -- all branches: every active branch where the item is low (a branch without its own stock row uses the cafe-wide figure)
      select m.id, m.name, m.category, l.id, coalesce(bs.stock, m.stock)
      from public.menu_items m
      cross join public.locations l
      left join public.branch_stock bs on bs.menu_item_id = m.id and bs.location_id = l.id
      where v_loc is null and l.active and m.track_stock and m.available
        and not exists (select 1 from public.menu_branch_hidden h where h.menu_item_id = m.id and h.location_id = l.id)
        and coalesce(bs.stock, m.stock) <= v_limit
    ) q
  ), '[]'::jsonb);
end $$;

revoke all on function public.low_stock_items(bigint, integer) from public, anon, authenticated;
grant execute on function public.low_stock_items(bigint, integer) to authenticated;
