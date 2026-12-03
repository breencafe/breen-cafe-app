-- Breen Cafe V4.1 · Critical Security, Database Integrity & Transaction Reliability Patch
-- Run after 0032_enterprise_finance_stock_features.sql.
-- Fixes:
--   1. Duplicate order creation (atomic idempotency table + advisory lock + payload hash)
--   2. Cross-branch inventory access & stock manipulation (can_access_branch + strict RLS + adjust_stock_safe)
--   3. Manager privilege escalation (blocks manager->manager/accountant/owner + security_audit_log)
-- Backward-compatible, non-destructive migration.

/* =====================================================================
   1. SECURITY AUDIT LOG (APPEND-ONLY)
   ===================================================================== */
create table if not exists public.security_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles(id),
  target_user_id uuid references public.profiles(id),
  action text not null,
  old_role text,
  new_role text,
  location_id bigint references public.locations(id),
  success boolean not null default true,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists security_audit_log_created_idx
  on public.security_audit_log (created_at desc);

alter table public.security_audit_log enable row level security;

drop policy if exists sec_audit_owner_read on public.security_audit_log;
create policy sec_audit_owner_read on public.security_audit_log for select to authenticated
  using (public.my_role() = 'owner');

/* =====================================================================
   2. ELIMINATE MANAGER PRIVILEGE ESCALATION
   ===================================================================== */
drop policy if exists profiles_manager_update on public.profiles;
create policy profiles_manager_update on public.profiles for update to authenticated
  using (
    public.my_role() = 'manager'
    and id <> auth.uid()
    and role in ('cashier', 'waiter', 'kitchen', 'client')
  )
  with check (
    public.my_role() = 'manager'
    and id <> auth.uid()
    and role in ('cashier', 'waiter', 'kitchen', 'client')
  );

create or replace function public.guard_profile_privilege_escalation() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_actor_role text;
  v_actor_loc bigint;
begin
  -- Service-role / SQL migrations (auth.uid() is null) are permitted
  if v_actor is null then
    if tg_op = 'UPDATE' then
      if new.role is distinct from old.role then
        insert into public.security_audit_log (actor_id, target_user_id, action, old_role, new_role, location_id, success, details)
        values (null, new.id, 'system_role_change', old.role, new.role, new.location_id, true, jsonb_build_object('source', 'service_role'));
      end if;
    end if;
    return new;
  end if;

  select role, location_id into v_actor_role, v_actor_loc
  from public.profiles
  where id = v_actor and active;

  if not found then
    raise exception 'Active profile required';
  end if;

  if v_actor_role is distinct from 'owner' then
    if tg_op = 'UPDATE' then
      if old.id = v_actor then
        -- Own profile: harmless edits (name, phone, home branch) are fine; role/active changes are not.
        if new.role is distinct from old.role or new.active is distinct from old.active then
          raise exception 'Users cannot modify their own role or active status';
        end if;
      elsif old.role in ('owner', 'manager', 'accountant') then
        raise exception 'Only the owner can modify owner, manager, or accountant accounts';
      end if;
      if new.role is distinct from old.role and new.role in ('owner', 'manager', 'accountant') then
        raise exception 'Only the owner can assign owner, manager, or accountant roles';
      end if;
    elsif new.role in ('owner', 'manager', 'accountant') then
      raise exception 'Only the owner can assign owner, manager, or accountant roles';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if new.role is distinct from old.role or new.active is distinct from old.active then
      insert into public.security_audit_log (actor_id, target_user_id, action, old_role, new_role, location_id, success, details)
      values (
        v_actor, new.id, 'profile_role_or_status_update', old.role, new.role, new.location_id, true,
        jsonb_build_object('old_active', old.active, 'new_active', new.active)
      );
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_profile_privilege_escalation on public.profiles;
create trigger trg_guard_profile_privilege_escalation
  before insert or update on public.profiles
  for each row execute function public.guard_profile_privilege_escalation();

/* =====================================================================
   3. ELIMINATE CROSS-BRANCH INVENTORY ACCESS & STOCK MANIPULATION
   ===================================================================== */
create or replace function public.can_access_branch(p_branch_id bigint) returns boolean
language plpgsql stable security definer set search_path = public, finance as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_home_loc bigint;
  v_has_extra boolean := false;
begin
  if v_uid is null or p_branch_id is null then
    return false;
  end if;

  select role, location_id into v_role, v_home_loc
  from public.profiles
  where id = v_uid and active;

  if not found or v_role is null then
    return false;
  end if;

  if v_role = 'owner' then
    return exists (select 1 from public.locations l where l.id = p_branch_id and l.active);
  end if;

  if v_home_loc = p_branch_id then
    return true;
  end if;

  -- Check explicit multi-branch grant if finance.user_branch_access exists
  if to_regclass('finance.user_branch_access') is not null then
    execute 'select exists (select 1 from finance.user_branch_access where user_id = $1 and location_id = $2)'
      into v_has_extra using v_uid, p_branch_id;
    if v_has_extra then
      return true;
    end if;
  end if;

  return false;
end $$;

revoke all on function public.can_access_branch(bigint) from public;
grant execute on function public.can_access_branch(bigint) to authenticated;

-- Branch-isolated RLS on inventory_adjustments, branch_stock, branch_stock_transfers
drop policy if exists inv_adj_read on public.inventory_adjustments;
create policy inv_adj_read on public.inventory_adjustments for select to authenticated
  using (
    public.my_role() = 'owner'
    or public.my_role() = 'accountant'
    or (public.my_role() in ('manager', 'cashier') and public.can_access_branch(location_id))
  );

drop policy if exists branch_stock_read on public.branch_stock;
create policy branch_stock_read on public.branch_stock for select to authenticated
  using (
    public.my_role() = 'owner'
    or public.my_role() = 'accountant'
    or public.can_access_branch(location_id)
  );

drop policy if exists branch_stock_transfers_read on public.branch_stock_transfers;
create policy branch_stock_transfers_read on public.branch_stock_transfers for select to authenticated
  using (
    public.my_role() = 'owner'
    or public.my_role() = 'accountant'
    or (public.my_role() in ('manager', 'cashier') and (public.can_access_branch(from_location_id) or public.can_access_branch(to_location_id)))
  );

-- Rewrite adjust_stock_safe: only owner or authorized branch manager, never cashiers/accountants
drop function if exists public.adjust_stock_safe(bigint, integer, text, text, date);
drop function if exists public.adjust_stock_safe(bigint, integer, text, text, date, bigint);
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
  v_role text := public.require_role('owner', 'manager');
  v_item public.menu_items%rowtype;
  v_loc bigint := case
    when v_role = 'owner' then coalesce(p_location_id, public.my_location(), (select id from public.locations where active order by id limit 1))
    else coalesce(p_location_id, public.my_location())
  end;
  v_branch_before integer;
  v_after integer;
  v_adj_id bigint;
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;
  if p_delta is null or p_delta = 0 then raise exception 'Stock delta must be non-zero'; end if;

  if not public.can_access_branch(v_loc) then
    raise exception 'Unauthorized cross-branch inventory adjustment for branch %', v_loc;
  end if;

  select * into v_item from public.menu_items where id = p_menu_item_id for update;
  if not found then raise exception 'Menu item not found'; end if;

  insert into public.branch_stock (location_id, menu_item_id, stock)
  values (v_loc, p_menu_item_id, greatest(0, v_item.stock))
  on conflict (location_id, menu_item_id) do nothing;

  select stock into v_branch_before
  from public.branch_stock
  where location_id = v_loc and menu_item_id = p_menu_item_id
  for update;

  v_after := v_branch_before + p_delta;
  if v_after < 0 then
    raise exception 'Insufficient stock for % at branch % (current: %, requested delta: %)', v_item.name, v_loc, v_branch_before, p_delta;
  end if;

  update public.branch_stock
  set stock = v_after, updated_at = now()
  where location_id = v_loc and menu_item_id = p_menu_item_id;

  update public.menu_items
  set stock = greatest(0, stock + p_delta), track_stock = true
  where id = p_menu_item_id;

  insert into public.inventory_adjustments (
    menu_item_id, location_id, before_qty, delta, after_qty,
    reason, batch_ref, expiry_date, actor_id
  ) values (
    p_menu_item_id, v_loc, v_branch_before, p_delta, v_after,
    coalesce(nullif(trim(p_reason), ''), 'Manual adjustment'),
    coalesce(trim(p_batch_ref), ''), p_expiry_date, auth.uid()
  ) returning id into v_adj_id;

  return jsonb_build_object(
    'id', v_adj_id,
    'menu_item_id', p_menu_item_id,
    'location_id', v_loc,
    'before_qty', v_branch_before,
    'delta', p_delta,
    'after_qty', v_after
  );
end $$;

revoke all on function public.adjust_stock_safe(bigint, integer, text, text, date, bigint) from public, anon, authenticated;
grant execute on function public.adjust_stock_safe(bigint, integer, text, text, date, bigint) to authenticated;

-- Secure transfer_branch_stock: owner or manager authorized for source (and destination for non-owners)
create or replace function public.transfer_branch_stock(
  p_from_loc bigint,
  p_to_loc bigint,
  p_menu_item_id bigint,
  p_quantity integer,
  p_note text default ''
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager');
  v_src integer;
  v_dst integer;
  v_cost bigint;
  v_tx_id bigint;
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;
  if p_from_loc is null or p_to_loc is null or p_from_loc = p_to_loc then
    raise exception 'Source and destination branches must be valid and distinct';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Transfer quantity must be positive';
  end if;

  if not public.can_access_branch(p_from_loc) then
    raise exception 'Unauthorized source branch transfer';
  end if;
  if v_role <> 'owner' and not public.can_access_branch(p_to_loc) then
    raise exception 'Unauthorized destination branch transfer';
  end if;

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
   4. ELIMINATE DUPLICATE ORDER CREATION (ATOMIC IDEMPOTENCY + PAYLOAD HASH)
   ===================================================================== */
create table if not exists public.order_idempotency (
  user_id uuid not null references public.profiles(id) on delete cascade,
  location_id bigint not null default 0,
  idempotency_key uuid not null,
  payload_hash text not null,
  order_id bigint references public.orders(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, location_id, idempotency_key)
);

alter table public.order_idempotency enable row level security;
drop policy if exists order_idem_own_read on public.order_idempotency;
create policy order_idem_own_read on public.order_idempotency for select to authenticated
  using (user_id = auth.uid() or public.my_role() = 'owner');

create or replace function public.create_order_idem(p jsonb, p_client_ref uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_loc bigint;
  v_hash text;
  v_existing record;
  v_id bigint;
begin
  if v_uid is null then raise exception 'Please sign in again'; end if;
  if p_client_ref is null then
    return public.create_order(p);
  end if;

  v_loc := coalesce(public.my_location(), 0);
  v_hash := encode(sha256(convert_to(coalesce(p, '{}'::jsonb)::text, 'UTF8')), 'hex');

  -- Serialize concurrent transactions sharing the same (user, branch, idempotency_key)
  perform pg_advisory_xact_lock(hashtext(v_uid::text || ':' || v_loc::text || ':' || p_client_ref::text));

  select * into v_existing
  from public.order_idempotency
  where user_id = v_uid and location_id = v_loc and idempotency_key = p_client_ref;

  if found then
    if v_existing.payload_hash <> v_hash then
      raise exception 'Idempotency conflict: client reference % was already used with a different order payload', p_client_ref
        using errcode = '23505';
    end if;
    if v_existing.order_id is not null then
      return v_existing.order_id;
    end if;
  end if;

  -- Backward-compatible check on legacy orders.client_ref
  select id into v_id from public.orders where created_by = v_uid and client_ref = p_client_ref;
  if v_id is not null then
    insert into public.order_idempotency (user_id, location_id, idempotency_key, payload_hash, order_id)
    values (v_uid, v_loc, p_client_ref, v_hash, v_id)
    on conflict (user_id, location_id, idempotency_key) do update set order_id = excluded.order_id;
    return v_id;
  end if;

  -- Atomically create order, order_items, payments, and stock deduction (rolls back completely on any error)
  v_id := public.create_order(p);
  update public.orders set client_ref = p_client_ref where id = v_id;

  insert into public.order_idempotency (user_id, location_id, idempotency_key, payload_hash, order_id)
  values (v_uid, v_loc, p_client_ref, v_hash, v_id)
  on conflict (user_id, location_id, idempotency_key) do update set order_id = excluded.order_id;

  return v_id;
end $$;

revoke all on function public.create_order_idem(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_order_idem(jsonb, uuid) to authenticated;
