-- Breen Cafe · dashboard figures for ONE branch, and menu items that can be hidden at particular branches.
-- Run after 0011.

/* =====================================================================
   1. DASHBOARD BY BRANCH
   report_summary now takes an optional branch. With no branch it behaves exactly as before (all branches).
   With a branch, sales, refunds, payments, top sellers, speed and unpaid tabs cover only that branch.
   Purchases, supplier balances and low-stock counts stay for the whole business (stock and suppliers are shared).
   ===================================================================== */
drop function if exists public.report_summary(date, date);

create function public.report_summary(p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  tz constant text := 'Africa/Kampala';
  v_orders bigint; v_subtotal numeric; v_disc numeric; v_fees numeric; v_gross numeric;
  v_refunds numeric; v_cogs numeric; v_net numeric; v_profit numeric;
  v_by_type jsonb; v_by_method jsonb; v_daily jsonb; v_top jsonb;
  v_prep numeric; v_wait numeric; v_pur_total numeric; v_pur_count bigint; v_owed numeric; v_low bigint;
  v_tabs_n bigint; v_tabs_due numeric;
begin
  perform public.require_role('owner','manager');

  select count(*), coalesce(sum(subtotal),0), coalesce(sum(discount_amount),0), coalesce(sum(delivery_fee),0), coalesce(sum(total),0)
    into v_orders, v_subtotal, v_disc, v_fees, v_gross
    from orders o where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location);

  select coalesce(sum(r.amount),0) into v_refunds from refunds r join orders o on o.id = r.order_id
   where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location);

  select coalesce(sum(oi.unit_cost * (oi.quantity - oi.refunded_qty)),0) into v_cogs
    from order_items oi join orders o on o.id = oi.order_id
   where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location);

  v_net := v_gross - v_refunds;
  v_profit := v_net - v_cogs;

  select coalesce(jsonb_agg(jsonb_build_object('type', t.order_type, 'orders', t.n, 'total', t.s)), '[]'::jsonb)
    into v_by_type
    from (select order_type, count(*) n, sum(total) s from orders o
           where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location)
           group by order_type) t;

  select coalesce(jsonb_agg(jsonb_build_object('method', c.method, 'count', c.n, 'collected', c.s,
                                               'refunded', coalesce(r.s,0), 'net', c.s - coalesce(r.s,0))), '[]'::jsonb)
    into v_by_method
    from (select p.method, count(*) n, sum(p.amount) s from payments p join orders o on o.id = p.order_id
           where (p.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location) group by p.method) c
    left join (select r.method, sum(r.amount) s from refunds r join orders o on o.id = r.order_id
                where (r.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location) group by r.method) r on r.method = c.method;

  select coalesce(jsonb_agg(jsonb_build_object('date', d.dt, 'orders', d.n, 'net', d.gross - d.ref) order by d.dt), '[]'::jsonb)
    into v_daily
    from (select (o.created_at at time zone tz)::date dt, count(*) n, sum(o.total) gross,
                 coalesce(sum((select coalesce(sum(r.amount),0) from refunds r where r.order_id = o.id)),0) ref
            from orders o
           where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location)
           group by 1) d;

  select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'qty', t.qty, 'revenue', t.rev, 'margin', t.mar) order by t.qty desc), '[]'::jsonb)
    into v_top
    from (select oi.name, sum(oi.quantity - oi.refunded_qty) qty,
                 sum(oi.unit_price * (oi.quantity - oi.refunded_qty)) rev,
                 sum((oi.unit_price - oi.unit_cost) * (oi.quantity - oi.refunded_qty)) mar
            from order_items oi join orders o on o.id = oi.order_id
           where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location)
           group by oi.name having sum(oi.quantity - oi.refunded_qty) > 0
           order by qty desc limit 8) t;

  select avg(extract(epoch from (o.ready_at - o.started_at))), avg(extract(epoch from (o.started_at - o.created_at)))
    into v_prep, v_wait
    from orders o
   where o.status <> 'cancelled' and o.started_at is not null and o.ready_at is not null
     and (o.created_at at time zone tz)::date between p_from and p_to and (p_location is null or o.location_id = p_location);

  select coalesce(sum(total),0), count(*) into v_pur_total, v_pur_count from purchases
   where (created_at at time zone tz)::date between p_from and p_to;
  select coalesce(sum(total - paid),0) into v_owed from purchases;
  select count(*) into v_low from inventory where current <= min_quantity;
  select count(*), coalesce(sum(o.total - pd.paid),0) into v_tabs_n, v_tabs_due
    from orders o cross join lateral (select coalesce(sum(amount),0) paid from payments where order_id = o.id) pd
   where o.status <> 'cancelled' and o.total > pd.paid and (p_location is null or o.location_id = p_location);

  return jsonb_build_object(
    'from', p_from, 'to', p_to, 'orders', v_orders,
    'gross_sales', v_gross, 'subtotal', v_subtotal, 'discounts', v_disc, 'delivery_fees', v_fees,
    'refunds', v_refunds, 'net_sales', v_net, 'cogs', v_cogs, 'gross_profit', v_profit,
    'margin_pct', case when v_net > 0 then round(v_profit / v_net * 100, 1) else 0 end,
    'avg_order', case when v_orders > 0 then round(v_net / v_orders) else 0 end,
    'by_type', v_by_type, 'by_method', v_by_method, 'daily', v_daily, 'top_items', v_top,
    'avg_prep_seconds', round(v_prep), 'avg_wait_seconds', round(v_wait),
    'purchases_total', v_pur_total, 'purchases_count', v_pur_count, 'supplier_owed', v_owed, 'low_stock_count', v_low,
    'open_tabs', jsonb_build_object('count', v_tabs_n, 'due', v_tabs_due));
end $$;

revoke all on function public.report_summary(date, date, bigint) from public, anon, authenticated;
grant execute on function public.report_summary(date, date, bigint) to authenticated;

/* =====================================================================
   2. MENU ITEMS HIDDEN AT A BRANCH
   By default every item is sold at every branch. A row here means "not sold at this branch".
   The database refuses an order containing an item that is hidden at the order's branch, whatever the app sends.
   ===================================================================== */
create table public.menu_branch_hidden (
  menu_item_id bigint not null references public.menu_items(id) on delete cascade,
  location_id bigint not null references public.locations(id) on delete cascade,
  primary key (menu_item_id, location_id)
);
alter table public.menu_branch_hidden enable row level security;
create policy menu_branch_hidden_read on public.menu_branch_hidden for select to authenticated using (true);
create policy menu_branch_hidden_manage on public.menu_branch_hidden for all to authenticated
  using (public.my_role() in ('owner', 'manager')) with check (public.my_role() in ('owner', 'manager'));

create function public._order_item_branch_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.menu_item_id is not null and exists (
       select 1 from public.menu_branch_hidden h join public.orders o on o.location_id = h.location_id
        where o.id = new.order_id and h.menu_item_id = new.menu_item_id) then
    raise exception '% is not sold at this branch', new.name;
  end if;
  return new;
end $$;
create trigger order_item_branch_check before insert on public.order_items
  for each row execute function public._order_item_branch_check();

create function public._audit_menu_branch_hidden() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_item text; v_loc text; r public.menu_branch_hidden;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  select name into v_item from public.menu_items where id = r.menu_item_id;
  select name into v_loc from public.locations where id = r.location_id;
  perform public._audit('menu.branch', 'menu_item', r.menu_item_id::text,
    coalesce(v_item, 'An item') || case when tg_op = 'DELETE' then ' is sold at ' else ' is no longer sold at ' end || coalesce(v_loc, 'a branch'), '{}');
  return null;
end $$;
create trigger audit_menu_branch_hidden after insert or delete on public.menu_branch_hidden
  for each row execute function public._audit_menu_branch_hidden();
