-- Breen Cafe · business logic. Every money-moving action runs here, inside one transaction,
-- after checking the caller's role. The app calls these with supabase.rpc(...).

/* ---------- helpers ---------- */
create function public._calc_discount(p_subtotal bigint, p_type text, p_value bigint) returns bigint
language plpgsql immutable as $$
begin
  if p_type is null or coalesce(p_value, 0) <= 0 then return 0; end if;
  if p_type = 'percent' then
    if p_value > 100 then raise exception 'Discount cannot exceed 100%%'; end if;
    return round(p_subtotal * p_value / 100.0)::bigint;
  elsif p_type = 'amount' then
    return least(p_value, p_subtotal);
  end if;
  raise exception 'Discount type must be percent or amount';
end $$;

create function public._check_discount(p_role text, p_subtotal bigint, p_amount bigint) returns void
language plpgsql immutable as $$
begin
  if p_amount = 0 then return; end if;
  if p_role in ('owner','manager') then return; end if;
  if p_role = 'cashier' and p_amount <= p_subtotal * 0.10 then return; end if;
  if p_role = 'cashier' then raise exception 'Discounts above 10%% need a manager or owner'; end if;
  raise exception 'Only managers, owners and cashiers can apply discounts';
end $$;

create function public._insert_payments(p_order bigint, p_payments jsonb, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_total bigint; v_paid bigint; v_due bigint; v_sum bigint := 0;
  v_p jsonb; v_amount bigint; v_method text;
begin
  if p_role not in ('owner','manager','cashier') then
    raise exception 'Only cashiers, managers and owners can take payments';
  end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then
    raise exception 'Add at least one payment';
  end if;
  select total into v_total from orders where id = p_order;
  select coalesce(sum(amount), 0) into v_paid from payments where order_id = p_order;
  v_due := v_total - v_paid;
  for v_p in select value from jsonb_array_elements(p_payments) loop
    v_method := v_p->>'method';
    if v_method is null or v_method not in ('cash','mtn_momo','airtel_money','card','bank','other') then
      raise exception 'Unknown payment method: %', coalesce(v_method, '');
    end if;
    v_amount := (v_p->>'amount')::bigint;
    if v_amount is null or v_amount < 1 then raise exception 'Payment amount must be at least 1'; end if;
    if v_method in ('mtn_momo','airtel_money') and coalesce(trim(v_p->>'reference'), '') = '' then
      raise exception 'Enter the mobile money transaction ID';
    end if;
    v_sum := v_sum + v_amount;
    insert into payments (order_id, method, amount, reference, created_by)
    values (p_order, v_method, v_amount, left(coalesce(trim(v_p->>'reference'), ''), 60), auth.uid());
  end loop;
  if v_sum > v_due then
    raise exception 'Payments (%) exceed the amount due (%). Record cash net of change.', v_sum, v_due;
  end if;
end $$;

/* ---------- menu (hides cost from non-managers) ---------- */
create function public.get_menu() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_role text := public.require_role('owner','manager','cashier','waiter','kitchen');
begin
  return coalesce((
    select jsonb_agg(
      case when v_role in ('owner','manager') then to_jsonb(m) else to_jsonb(m) - 'cost' end
      order by m.category, m.name)
    from menu_items m), '[]'::jsonb);
end $$;

create function public.delete_menu_item(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('owner','manager');
  if exists (select 1 from order_items where menu_item_id = p_id) then
    update menu_items set available = false where id = p_id;   -- keep history, just hide it
    return jsonb_build_object('ok', true, 'archived', true);
  end if;
  delete from menu_items where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

/* ---------- orders ---------- */
create function public.create_order(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner','manager','cashier','waiter');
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
  v_today text := to_char(now() at time zone 'Africa/Kampala', 'YYMMDD');
begin
  if v_type is null or v_type not in ('dine_in','takeaway','delivery') then
    raise exception 'order_type must be dine_in, takeaway or delivery';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then raise exception 'Add at least one item'; end if;
  if jsonb_array_length(v_items) > 60 then raise exception 'Too many lines'; end if;
  if v_type = 'delivery' then
    if v_phone = '' or v_addr = '' then raise exception 'Delivery orders need a phone number and an address'; end if;
    v_fee := coalesce((p->>'delivery_fee')::bigint, 0);
    if v_fee < 0 then raise exception 'Delivery fee cannot be negative'; end if;
  end if;

  perform pg_advisory_xact_lock(7001);   -- one order number at a time

  for v_item in select value from jsonb_array_elements(v_items) loop
    v_qty := (v_item->>'quantity')::int;
    if v_qty is null or v_qty < 1 or v_qty > 99 then raise exception 'Quantity must be between 1 and 99'; end if;
    select * into v_m from menu_items where id = (v_item->>'menu_item_id')::bigint for update;
    if not found or not v_m.available then
      raise exception '% is not available', coalesce(v_m.name, 'An item');
    end if;
    if v_m.track_stock then
      if v_m.stock < v_qty then raise exception 'Only % % left', v_m.stock, v_m.name; end if;
      update menu_items set stock = stock - v_qty where id = v_m.id;
    end if;
    v_subtotal := v_subtotal + v_m.price * v_qty;
  end loop;

  v_damt := public._calc_discount(v_subtotal, v_dtype, v_dval);
  perform public._check_discount(v_role, v_subtotal, v_damt);
  if v_damt = 0 then v_dtype := null; v_dval := 0; end if;
  v_total := v_subtotal - v_damt + v_fee;

  if nullif(p->>'waiter_id', '') is not null then
    select id into v_w from profiles
      where id = (p->>'waiter_id')::uuid and active and role in ('waiter','cashier','manager','owner');
    if found then v_waiter := v_w; end if;
  end if;

  select count(*) + 1 into v_n from orders
    where (created_at at time zone 'Africa/Kampala')::date = (now() at time zone 'Africa/Kampala')::date;
  v_num := 'BC-' || v_today || '-' || lpad(v_n::text, 3, '0');

  insert into orders (number, order_type, table_number, customer_name, customer_phone, delivery_address, delivery_fee,
                      note, subtotal, discount_type, discount_value, discount_amount, discount_reason, total, created_by, waiter_id)
  values (v_num, v_type,
          case when v_type = 'dine_in' then left(coalesce(trim(p->>'table_number'), ''), 20) else '' end,
          left(coalesce(trim(p->>'customer_name'), ''), 80), v_phone, v_addr, v_fee,
          left(coalesce(trim(p->>'note'), ''), 300), v_subtotal, v_dtype, v_dval, v_damt,
          left(coalesce(trim(p->'discount'->>'reason'), ''), 120), v_total, v_uid, v_waiter)
  returning id into v_id;

  insert into order_items (order_id, menu_item_id, name, quantity, unit_price, unit_cost, note)
  select v_id, m.id, m.name, (e.value->>'quantity')::int, m.price, m.cost, left(coalesce(e.value->>'note', ''), 120)
  from jsonb_array_elements(v_items) e join menu_items m on m.id = (e.value->>'menu_item_id')::bigint;

  if jsonb_typeof(p->'payments') = 'array' and jsonb_array_length(p->'payments') > 0 then
    perform public._insert_payments(v_id, p->'payments', v_role);
  end if;
  return v_id;
end $$;

create function public.add_payments(p_order bigint, p_payments jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_role text := public.require_role('owner','manager','cashier'); v_status text;
begin
  select status into v_status from orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if v_status = 'cancelled' then raise exception 'This order is cancelled'; end if;
  perform public._insert_payments(p_order, p_payments, v_role);
end $$;

create function public.apply_discount(p_order bigint, p_type text, p_value bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_role text := public.require_role('owner','manager','cashier'); o orders%rowtype; v_paid bigint; v_amt bigint; v_type text;
begin
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if o.status in ('cancelled','completed') then raise exception 'This order is closed'; end if;
  select coalesce(sum(amount), 0) into v_paid from payments where order_id = p_order;
  if v_paid > 0 then raise exception 'Discounts cannot be changed after payment. Use a refund instead.'; end if;
  v_type := nullif(p_type, '');
  v_amt := public._calc_discount(o.subtotal, v_type, p_value);
  perform public._check_discount(v_role, o.subtotal, v_amt);
  if v_amt = 0 then v_type := null; end if;
  update orders set discount_type = v_type, discount_value = case when v_amt = 0 then 0 else p_value end,
         discount_amount = v_amt, discount_reason = left(coalesce(trim(p_reason), ''), 120),
         total = o.subtotal - v_amt + o.delivery_fee
   where id = p_order;
end $$;

create function public.refund_order(p_order bigint, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner','manager');
  o orders%rowtype; l order_items%rowtype; it jsonb;
  v_paid bigint; v_refunded bigint; v_refundable bigint; v_amount bigint; v_value bigint := 0; v_qty int; v_left int;
  v_reason text := trim(coalesce(p->>'reason', ''));
  v_method text := coalesce(p->>'method', 'cash');
  v_restock boolean := coalesce((p->>'restock')::boolean, false);
  v_lines jsonb := '[]'::jsonb;
begin
  if length(v_reason) = 0 then raise exception 'Reason is required'; end if;
  if v_method not in ('cash','mtn_momo','airtel_money','card','bank','other') then v_method := 'cash'; end if;
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  select coalesce(sum(amount), 0) into v_paid from payments where order_id = p_order;
  select coalesce(sum(amount), 0) into v_refunded from refunds where order_id = p_order;
  v_refundable := v_paid - v_refunded;
  if v_refundable <= 0 then raise exception 'Nothing left to refund on this order'; end if;

  if coalesce((p->>'full')::boolean, false) then
    v_amount := v_refundable;
    for l in select * from order_items where order_id = p_order and quantity - refunded_qty > 0 loop
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'order_item_id', l.id, 'name', l.name, 'quantity', l.quantity - l.refunded_qty, 'restock', v_restock));
    end loop;
  elsif jsonb_typeof(p->'items') = 'array' and jsonb_array_length(p->'items') > 0 then
    for it in select value from jsonb_array_elements(p->'items') loop
      select * into l from order_items where id = (it->>'order_item_id')::bigint and order_id = p_order;
      if not found then raise exception 'Unknown order line'; end if;
      v_qty := (it->>'quantity')::int;
      if v_qty is null or v_qty < 1 or v_qty > l.quantity - l.refunded_qty then
        raise exception 'Cannot refund % x %', v_qty, l.name;
      end if;
      v_value := v_value + l.unit_price * v_qty;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'order_item_id', l.id, 'name', l.name, 'quantity', v_qty,
        'restock', coalesce((it->>'restock')::boolean, false)));
    end loop;
    -- spread any order-level discount across the refunded lines
    v_amount := case when o.subtotal > 0
      then round(v_value * (o.subtotal - o.discount_amount)::numeric / o.subtotal)::bigint else v_value end;
  elsif p->>'amount' is not null then
    v_amount := (p->>'amount')::bigint;
  else
    raise exception 'Choose items, a full refund, or an amount';
  end if;

  if v_amount is null or v_amount <= 0 then raise exception 'Refund amount must be above zero'; end if;
  if v_amount > v_refundable then raise exception 'Refund exceeds what was paid (max %)', v_refundable; end if;

  for it in select value from jsonb_array_elements(v_lines) loop
    update order_items set refunded_qty = refunded_qty + (it->>'quantity')::int where id = (it->>'order_item_id')::bigint;
    if (it->>'restock')::boolean then
      update menu_items m set stock = m.stock + (it->>'quantity')::int
        from order_items oi
       where oi.id = (it->>'order_item_id')::bigint and m.id = oi.menu_item_id and m.track_stock;
    end if;
  end loop;

  insert into refunds (order_id, amount, method, reason, items, created_by)
  values (p_order, v_amount, v_method, left(v_reason, 200), v_lines, auth.uid());

  -- a fully refunded order that hasn't been served shouldn't be cooked
  select coalesce(sum(quantity - refunded_qty), 0) into v_left from order_items where order_id = p_order;
  if v_left = 0 and o.status in ('pending','preparing','ready') then
    update orders set status = 'cancelled' where id = p_order;
  end if;
end $$;

create function public.set_order_status(p_order bigint, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner','manager','cashier','waiter','kitchen');
  o orders%rowtype; l order_items%rowtype; v_paid bigint; v_allowed text[];
  v_kitchen text[] := array['owner','manager','kitchen'];
  v_front text[] := array['owner','manager','cashier','waiter'];
begin
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  v_allowed := case
    when o.status = 'pending'          and p_status = 'preparing'        then v_kitchen
    when o.status = 'pending'          and p_status = 'cancelled'        then v_front
    when o.status = 'preparing'        and p_status = 'ready'            then v_kitchen
    when o.status = 'preparing'        and p_status = 'pending'          then v_kitchen
    when o.status = 'preparing'        and p_status = 'cancelled'        then v_front
    when o.status = 'ready'            and p_status in ('completed','out_for_delivery','cancelled') then v_front
    when o.status = 'ready'            and p_status = 'preparing'        then v_kitchen
    when o.status = 'out_for_delivery' and p_status = 'completed'        then v_front
    else null end;
  if v_allowed is null then
    raise exception 'An order that is % cannot be set to %', replace(o.status, '_', ' '), replace(p_status, '_', ' ');
  end if;
  if not (v_role = any(v_allowed)) then raise exception 'You do not have permission to do that'; end if;
  if p_status = 'out_for_delivery' and o.order_type <> 'delivery' then
    raise exception 'Only delivery orders can go out for delivery';
  end if;
  select coalesce(sum(amount), 0) into v_paid from payments where order_id = p_order;
  if p_status = 'completed' and v_paid < o.total then raise exception 'Collect payment before closing this order'; end if;
  if p_status = 'cancelled' then
    if v_paid > 0 then raise exception 'This order has payments. Refund it instead of cancelling.'; end if;
    for l in select * from order_items where order_id = p_order loop
      if l.quantity - l.refunded_qty > 0 and l.menu_item_id is not null then
        update menu_items set stock = stock + (l.quantity - l.refunded_qty) where id = l.menu_item_id and track_stock;
      end if;
    end loop;
  end if;

  if p_status = 'preparing' then
    update orders set status = p_status, started_at = coalesce(started_at, now()), ready_at = null, ready_ack = 0 where id = p_order;
  elsif p_status = 'pending' then
    update orders set status = p_status, started_at = null where id = p_order;
  elsif p_status = 'ready' then
    update orders set status = p_status, ready_at = now(), ready_ack = 0, started_at = coalesce(started_at, now()) where id = p_order;
  elsif p_status = 'completed' then
    update orders set status = p_status, completed_at = now(), ready_ack = 1 where id = p_order;
  else
    update orders set status = p_status where id = p_order;
  end if;
end $$;

create function public.ack_order(p_order bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_role text := public.require_role('owner','manager','cashier','waiter'); v_waiter uuid;
begin
  select waiter_id into v_waiter from orders where id = p_order;
  if not found then raise exception 'Order not found'; end if;
  if v_waiter is distinct from auth.uid() and v_role not in ('owner','manager','cashier') then
    raise exception 'You do not have permission to do that';
  end if;
  update orders set ready_ack = 1 where id = p_order;
end $$;

/* ---------- suppliers & purchases ---------- */
create function public.create_purchase(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_id bigint; v_item jsonb; inv inventory%rowtype;
  v_qty numeric; v_cost bigint; v_total bigint := 0; v_paid bigint := coalesce((p->>'paid')::bigint, 0);
begin
  perform public.require_role('owner','manager');
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Add at least one item'; end if;
  if v_paid < 0 then raise exception 'Amount paid is invalid'; end if;
  insert into purchases (supplier_id, total, paid, note, created_by)
  values (nullif(p->>'supplier_id', '')::bigint, 0, 0, left(coalesce(trim(p->>'note'), ''), 200), v_uid)
  returning id into v_id;
  for v_item in select value from jsonb_array_elements(p->'items') loop
    select * into inv from inventory where id = (v_item->>'inventory_id')::bigint for update;
    if not found then raise exception 'Unknown inventory item'; end if;
    v_qty := (v_item->>'quantity')::numeric; v_cost := (v_item->>'unit_cost')::bigint;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be above zero'; end if;
    if v_cost is null or v_cost < 0 then raise exception 'Unit cost is invalid'; end if;
    v_total := v_total + round(v_qty * v_cost)::bigint;
    insert into purchase_items (purchase_id, inventory_id, name, quantity, unit_cost) values (v_id, inv.id, inv.name, v_qty, v_cost);
    update inventory set current = current + v_qty, cost_per_unit = v_cost, updated_at = now() where id = inv.id;
  end loop;
  if v_paid > v_total then raise exception 'Amount paid is more than the purchase total'; end if;
  update purchases set total = v_total, paid = v_paid where id = v_id;
  if v_paid > 0 then insert into purchase_payments (purchase_id, amount, created_by) values (v_id, v_paid, v_uid); end if;
  return v_id;
end $$;

create function public.pay_purchase(p_id bigint, p_amount bigint) returns void
language plpgsql security definer set search_path = public as $$
declare pu purchases%rowtype;
begin
  perform public.require_role('owner','manager');
  select * into pu from purchases where id = p_id for update;
  if not found then raise exception 'Purchase not found'; end if;
  if p_amount is null or p_amount < 1 then raise exception 'Amount must be at least 1'; end if;
  if p_amount > pu.total - pu.paid then raise exception 'Only % is still owed', pu.total - pu.paid; end if;
  update purchases set paid = paid + p_amount where id = p_id;
  insert into purchase_payments (purchase_id, amount, created_by) values (p_id, p_amount, auth.uid());
end $$;

/* ---------- dashboard ----------
   Sales are grouped by order date; money collected by the date the payment/refund happened.
   Net sales = order totals - refunds. Gross profit = net sales - cost of goods (menu item cost x qty sold). */
create function public.report_summary(p_from date, p_to date) returns jsonb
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
    from orders o where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to;

  select coalesce(sum(r.amount),0) into v_refunds from refunds r join orders o on o.id = r.order_id
   where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to;

  select coalesce(sum(oi.unit_cost * (oi.quantity - oi.refunded_qty)),0) into v_cogs
    from order_items oi join orders o on o.id = oi.order_id
   where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to;

  v_net := v_gross - v_refunds;
  v_profit := v_net - v_cogs;

  select coalesce(jsonb_agg(jsonb_build_object('type', t.order_type, 'orders', t.n, 'total', t.s)), '[]'::jsonb)
    into v_by_type
    from (select order_type, count(*) n, sum(total) s from orders o
           where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to
           group by order_type) t;

  select coalesce(jsonb_agg(jsonb_build_object('method', c.method, 'count', c.n, 'collected', c.s,
                                               'refunded', coalesce(r.s,0), 'net', c.s - coalesce(r.s,0))), '[]'::jsonb)
    into v_by_method
    from (select method, count(*) n, sum(amount) s from payments
           where (created_at at time zone tz)::date between p_from and p_to group by method) c
    left join (select method, sum(amount) s from refunds
                where (created_at at time zone tz)::date between p_from and p_to group by method) r on r.method = c.method;

  select coalesce(jsonb_agg(jsonb_build_object('date', d.dt, 'orders', d.n, 'net', d.gross - d.ref) order by d.dt), '[]'::jsonb)
    into v_daily
    from (select (o.created_at at time zone tz)::date dt, count(*) n, sum(o.total) gross,
                 coalesce(sum((select coalesce(sum(r.amount),0) from refunds r where r.order_id = o.id)),0) ref
            from orders o
           where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to
           group by 1) d;

  select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'qty', t.qty, 'revenue', t.rev, 'margin', t.mar) order by t.qty desc), '[]'::jsonb)
    into v_top
    from (select oi.name, sum(oi.quantity - oi.refunded_qty) qty,
                 sum(oi.unit_price * (oi.quantity - oi.refunded_qty)) rev,
                 sum((oi.unit_price - oi.unit_cost) * (oi.quantity - oi.refunded_qty)) mar
            from order_items oi join orders o on o.id = oi.order_id
           where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to
           group by oi.name having sum(oi.quantity - oi.refunded_qty) > 0
           order by qty desc limit 8) t;

  select avg(extract(epoch from (o.ready_at - o.started_at))), avg(extract(epoch from (o.started_at - o.created_at)))
    into v_prep, v_wait
    from orders o
   where o.status <> 'cancelled' and o.started_at is not null and o.ready_at is not null
     and (o.created_at at time zone tz)::date between p_from and p_to;

  select coalesce(sum(total),0), count(*) into v_pur_total, v_pur_count from purchases
   where (created_at at time zone tz)::date between p_from and p_to;
  select coalesce(sum(total - paid),0) into v_owed from purchases;
  select count(*) into v_low from inventory where current <= min_quantity;
  select count(*), coalesce(sum(o.total - pd.paid),0) into v_tabs_n, v_tabs_due
    from orders o cross join lateral (select coalesce(sum(amount),0) paid from payments where order_id = o.id) pd
   where o.status <> 'cancelled' and o.total > pd.paid;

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

/* ---------- who may call what ---------- */
revoke all on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.my_role(), public.get_menu(), public.delete_menu_item(bigint), public.create_order(jsonb),
  public.add_payments(bigint, jsonb), public.apply_discount(bigint, text, bigint, text), public.refund_order(bigint, jsonb),
  public.set_order_status(bigint, text), public.ack_order(bigint), public.create_purchase(jsonb),
  public.pay_purchase(bigint, bigint), public.report_summary(date, date)
  to authenticated;
-- helpers used inside policies/functions run as their owner (security definer), so they need no direct grant
-- except my_role(), which RLS policies call as the signed-in user:
grant execute on function public.require_role(text[]) to authenticated;