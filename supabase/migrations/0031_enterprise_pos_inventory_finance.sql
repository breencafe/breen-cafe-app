-- Breen Cafe V4 · Enterprise POS Barcode, Inventory Audit & Server-Side Dashboard Summary
-- Run after 0030_security_rls_auth_hardening.sql.
-- Non-destructive, backward-compatible migration.

/* =====================================================================
   1. POS BARCODE / SKU SUPPORT ON menu_items
   ===================================================================== */
alter table public.menu_items add column if not exists barcode text not null default '';
create index if not exists menu_items_barcode_idx
  on public.menu_items (lower(barcode)) where barcode <> '';

/* =====================================================================
   2. TRANSACTIONAL INVENTORY ADJUSTMENT AUDIT TRAIL
   ===================================================================== */
create table if not exists public.inventory_adjustments (
  id bigint generated always as identity primary key,
  menu_item_id bigint not null references public.menu_items(id) on delete cascade,
  location_id bigint not null references public.locations(id),
  before_qty integer not null,
  delta integer not null,
  after_qty integer not null check (after_qty >= 0),
  reason text not null default 'Manual adjustment',
  batch_ref text not null default '',
  expiry_date date,
  actor_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists inventory_adjustments_item_idx
  on public.inventory_adjustments (menu_item_id, created_at desc);
create index if not exists inventory_adjustments_loc_idx
  on public.inventory_adjustments (location_id, created_at desc);

alter table public.inventory_adjustments enable row level security;

drop policy if exists inv_adj_read on public.inventory_adjustments;
create policy inv_adj_read on public.inventory_adjustments for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'accountant', 'cashier'));

create or replace function public.adjust_stock_safe(
  p_menu_item_id bigint,
  p_delta integer,
  p_reason text default 'Manual adjustment',
  p_batch_ref text default '',
  p_expiry_date date default null,
  p_location_id bigint default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'cashier');
  v_item public.menu_items%rowtype;
  v_loc bigint := coalesce(p_location_id, public.my_location(), (select id from public.locations where active order by id limit 1));
  v_after integer;
  v_adj_id bigint;
begin
  if p_delta = 0 then raise exception 'Stock delta must be non-zero'; end if;

  select * into v_item from public.menu_items where id = p_menu_item_id for update;
  if not found then raise exception 'Menu item not found'; end if;

  v_after := v_item.stock + p_delta;
  if v_after < 0 then
    raise exception 'Insufficient stock for % (current: %, requested delta: %)', v_item.name, v_item.stock, p_delta;
  end if;

  update public.menu_items
  set stock = v_after, track_stock = true
  where id = p_menu_item_id;

  insert into public.inventory_adjustments (
    menu_item_id, location_id, before_qty, delta, after_qty,
    reason, batch_ref, expiry_date, actor_id
  ) values (
    p_menu_item_id, v_loc, v_item.stock, p_delta, v_after,
    coalesce(nullif(trim(p_reason), ''), 'Manual adjustment'),
    coalesce(trim(p_batch_ref), ''), p_expiry_date, auth.uid()
  ) returning id into v_adj_id;

  return jsonb_build_object(
    'id', v_adj_id,
    'menu_item_id', p_menu_item_id,
    'location_id', v_loc,
    'before_qty', v_item.stock,
    'delta', p_delta,
    'after_qty', v_after
  );
end $$;

revoke all on function public.adjust_stock_safe(bigint, integer, text, text, date, bigint) from public, anon, authenticated;
grant execute on function public.adjust_stock_safe(bigint, integer, text, text, date, bigint) to authenticated;

/* =====================================================================
   3. SERVER-SIDE DASHBOARD SUMMARY RPC (SCALES TO 5,000+ USERS)
   ===================================================================== */
create or replace function public.dashboard_summary_v4(
  p_location bigint default null,
  p_from date default (current_date - interval '30 days')::date,
  p_to date default current_date
) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare
  v_role text := public.require_role('owner', 'manager', 'accountant', 'cashier');
  v_loc bigint := case when v_role in ('owner', 'manager', 'accountant') then p_location else public.my_location() end;
  v_from date := coalesce(p_from, (current_date - interval '30 days')::date);
  v_to date := coalesce(p_to, current_date);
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
        and created_at::date between v_from and v_to
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'orders_count', coalesce((
      select count(*) from public.orders
      where status <> 'cancelled'
        and created_at::date between v_from and v_to
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'today_sales', coalesce((
      select sum(total) from public.orders
      where status <> 'cancelled'
        and created_at::date = current_date
        and (v_loc is null or location_id = v_loc)
    ), 0),
    'low_stock_count', coalesce((
      select count(*) from public.menu_items m
      where m.track_stock and m.available and m.stock <= 5
        and (v_loc is null or not exists (
          select 1 from public.menu_branch_hidden h where h.menu_item_id = m.id and h.location_id = v_loc
        ))
    ), 0),
    'meals_served_today', coalesce((
      select count(*) from public.meal_serves
      where serve_date = current_date and status = 'completed'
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
