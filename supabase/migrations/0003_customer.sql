-- Breen Cafe · customer self-signup and client role

-- 1. Allow 'client' in the role check
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('owner','manager','cashier','waiter','kitchen','client'));

-- 2. Orders can belong to a customer (null for staff-created orders)
alter table public.orders
  add column if not exists customer_id uuid references auth.users(id) on delete set null;
create index if not exists orders_customer_idx on public.orders (customer_id);

-- 3. New signups become customers; the very first account is still the owner.
--    create-staff still works because it updates the role right after creation.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name, email, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(coalesce(new.email, 'user'), '@', 1)),
    coalesce(new.email, ''),
    case
      when exists (select 1 from public.profiles) then 'client'
      else 'owner'
    end
  );
  return new;
end $$;

-- 4. Tighten profiles_read: customers see only themselves
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or public.my_role() in ('owner','manager','cashier','waiter','kitchen')
  );

-- 5. Orders: staff see all, customers see only their own
drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select to authenticated
  using (
    public.my_role() in ('owner','manager','cashier','waiter','kitchen')
    or customer_id = auth.uid()
  );

drop policy if exists order_items_read on public.order_items;
create policy order_items_read on public.order_items for select to authenticated
  using (
    public.my_role() in ('owner','manager','cashier','waiter','kitchen')
    or exists (select 1 from public.orders o where o.id = order_items.order_id and o.customer_id = auth.uid())
  );

drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments for select to authenticated
  using (
    public.my_role() in ('owner','manager','cashier','waiter','kitchen')
    or exists (select 1 from public.orders o where o.id = payments.order_id and o.customer_id = auth.uid())
  );

drop policy if exists refunds_read on public.refunds;
create policy refunds_read on public.refunds for select to authenticated
  using (
    public.my_role() in ('owner','manager','cashier','waiter','kitchen')
    or exists (select 1 from public.orders o where o.id = refunds.order_id and o.customer_id = auth.uid())
  );

-- 6. Menu is visible to customers too (cost still hidden)
create or replace function public.get_menu() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_role text := public.require_role('owner','manager','cashier','waiter','kitchen','client');
begin
  return coalesce((
    select jsonb_agg(
      case when v_role in ('owner','manager') then to_jsonb(m) else to_jsonb(m) - 'cost' end
      order by m.category, m.name)
    from menu_items m), '[]'::jsonb);
end $$;

-- 7. create_order accepts clients. Clients: pickup/delivery only, no discounts,
--    no payments (paid on pickup/delivery), and the order is tied to their user id.
create or replace function public.create_order(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner','manager','cashier','waiter','client');
  v_uid uuid := auth.uid();
  v_type text := p->>'order_type';
  v_items jsonb := coalesce(p->'items', '[]'::jsonb);
  v_item jsonb; v_m menu_items%rowtype; v_qty int;
  v_subtotal bigint := 0; v_fee bigint := 0;
  v_phone text := left(coalesce(trim(p->>'customer_phone'), ''), 25);
  v_addr text := left(coalesce(trim(p->>'delivery_address'), ''), 200);
  v_dtype text := nullif(p->'discount'->>'type', '');
  v_dval bigint := coalesce((p->'discount'->>'value')::bigint, 0);
  v_damt bigint := 0; v_total bigint; v_id bigint; v_waiter uuid := v_uid; v_w uuid; v_n int; v_num text;
  v_cust uuid := null;
  v_today text := to_char(now() at time zone 'Africa/Kampala', 'YYMMDD');
begin
  if v_role = 'client' then
    if v_type not in ('takeaway','delivery') then raise exception 'Choose pickup or delivery'; end if;
    v_cust := v_uid;
    v_waiter := null;
    v_dtype := null; v_dval := 0; v_damt := 0;
    if p->'payments' is not null and jsonb_typeof(p->'payments') = 'array' and jsonb_array_length(p->'payments') > 0 then
      raise exception 'Payment is taken when you pick up or receive your order';
    end if;
  else
    if v_type is null or v_type not in ('dine_in','takeaway','delivery') then
      raise exception 'order_type must be dine_in, takeaway or delivery';
    end if;
  end if;

  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then raise exception 'Add at least one item'; end if;
  if jsonb_array_length(v_items) > 60 then raise exception 'Too many lines'; end if;
  if v_type = 'delivery' then
    if v_phone = '' or v_addr = '' then raise exception 'Delivery needs a phone number and an address'; end if;
    v_fee := coalesce((p->>'delivery_fee')::bigint, 0);
    if v_fee < 0 then raise exception 'Delivery fee cannot be negative'; end if;
  end if;

  perform pg_advisory_xact_lock(7001);

  for v_item in select value from jsonb_array_elements(v_items) loop
    v_qty := (v_item->>'quantity')::int;
    if v_qty is null or v_qty < 1 or v_qty > 99 then raise exception 'Quantity must be between 1 and 99'; end if;
    select * into v_m from menu_items where id = (v_item->>'menu_item_id')::bigint for update;
    if not found or not v_m.available then raise exception '% is not available', coalesce(v_m.name, 'An item'); end if;
    if v_m.track_stock then
      if v_m.stock < v_qty then raise exception 'Only % % left', v_m.stock, v_m.name; end if;
      update menu_items set stock = stock - v_qty where id = v_m.id;
    end if;
    v_subtotal := v_subtotal + v_m.price * v_qty;
  end loop;

  v_damt := public._calc_discount(v_subtotal, v_dtype, v_dval);
  if v_role <> 'client' then perform public._check_discount(v_role, v_subtotal, v_damt); end if;
  if v_damt = 0 then v_dtype := null; v_dval := 0; end if;
  v_total := v_subtotal - v_damt + v_fee;

  if v_role <> 'client' and nullif(p->>'waiter_id', '') is not null then
    select id into v_w from profiles
      where id = (p->>'waiter_id')::uuid and active and role in ('waiter','cashier','manager','owner');
    if found then v_waiter := v_w; end if;
  end if;

  select count(*) + 1 into v_n from orders
    where (created_at at time zone 'Africa/Kampala')::date = (now() at time zone 'Africa/Kampala')::date;
  v_num := 'BC-' || v_today || '-' || lpad(v_n::text, 3, '0');

  insert into orders (number, order_type, table_number, customer_name, customer_phone, delivery_address, delivery_fee,
                      note, subtotal, discount_type, discount_value, discount_amount, discount_reason, total,
                      created_by, waiter_id, customer_id)
  values (v_num, v_type,
          case when v_type = 'dine_in' then left(coalesce(trim(p->>'table_number'), ''), 20) else '' end,
          left(coalesce(trim(p->>'customer_name'), ''), 80), v_phone, v_addr, v_fee,
          left(coalesce(trim(p->>'note'), ''), 300), v_subtotal, v_dtype, v_dval, v_damt,
          left(coalesce(trim(p->'discount'->>'reason'), ''), 120), v_total, v_uid, v_waiter, v_cust)
  returning id into v_id;

  insert into order_items (order_id, menu_item_id, name, quantity, unit_price, unit_cost, note)
  select v_id, m.id, m.name, (e.value->>'quantity')::int, m.price, m.cost, left(coalesce(e.value->>'note', ''), 120)
  from jsonb_array_elements(v_items) e join menu_items m on m.id = (e.value->>'menu_item_id')::bigint;

  if v_role <> 'client' and jsonb_typeof(p->'payments') = 'array' and jsonb_array_length(p->'payments') > 0 then
    perform public._insert_payments(v_id, p->'payments', v_role);
  end if;

  if v_role = 'client' and left(coalesce(trim(p->>'customer_name'), ''), 80) = '' then
    update orders set customer_name = (select name from profiles where id = v_uid) where id = v_id;
  end if;

  return v_id;
end $$;
