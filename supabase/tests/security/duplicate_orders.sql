-- Security & Transaction Integrity Test: Duplicate Orders & Payload Hash Conflict
-- Run inside a staging transaction (ROLLBACK at end) after 0033_critical_security_transaction_integrity.sql.
begin;

do $$
declare
  v_uid uuid;
  v_item_id bigint;
  v_stock_before int;
  v_stock_after int;
  v_ref uuid := gen_random_uuid();
  v_o1 bigint;
  v_o2 bigint;
  v_cnt int;
  v_conflict boolean := false;
begin
  select id into v_uid from public.profiles where role in ('owner', 'manager', 'cashier') and active limit 1;
  select id, stock into v_item_id, v_stock_before from public.menu_items where available limit 1;

  if v_uid is null or v_item_id is null then
    raise notice 'SKIP duplicate_orders.sql: no seeded staff/menu item';
    return;
  end if;

  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  -- 1. First call creates order
  v_o1 := public.create_order_idem(
    jsonb_build_object('order_type', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('menu_item_id', v_item_id, 'quantity', 1))),
    v_ref
  );

  -- 2. Repeated identical call returns the exact same order id
  v_o2 := public.create_order_idem(
    jsonb_build_object('order_type', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('menu_item_id', v_item_id, 'quantity', 1))),
    v_ref
  );
  if v_o1 <> v_o2 then
    raise exception 'FAIL: repeated idempotency key created two orders (% vs %)', v_o1, v_o2;
  end if;

  select count(*) into v_cnt from public.orders where created_by = v_uid and client_ref = v_ref;
  if v_cnt <> 1 then
    raise exception 'FAIL: expected 1 order for client_ref, got %', v_cnt;
  end if;

  -- 3. Same idempotency key with DIFFERENT payload must raise conflict (23505)
  begin
    perform public.create_order_idem(
      jsonb_build_object('order_type', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('menu_item_id', v_item_id, 'quantity', 3))),
      v_ref
    );
  exception when unique_violation then
    v_conflict := true;
  end;

  if not v_conflict then
    raise exception 'FAIL: reused idempotency key with different payload was not rejected';
  end if;

  raise notice 'PASS: duplicate_orders.sql verified (order_id=%)', v_o1;
end $$;

rollback;
