-- Security Test: Cross-Branch Inventory Modification & Role Enforcement (adjust_stock_safe)
begin;

do $$
declare
  v_loc1 bigint;
  v_loc2 bigint;
  v_item_loc2 bigint;
  v_cashier uuid;
  v_accountant uuid;
  v_manager_loc1 uuid;
  v_blocked boolean;
begin
  select id into v_loc1 from public.locations where active order by id limit 1;
  select id into v_loc2 from public.locations where active and id <> v_loc1 order by id limit 1;
  select id into v_item_loc2 from public.menu_items limit 1;
  select id into v_cashier from public.profiles where role = 'cashier' and active and location_id = v_loc1 limit 1;
  select id into v_accountant from public.profiles where role = 'accountant' and active limit 1;
  select id into v_manager_loc1 from public.profiles where role = 'manager' and active and location_id = v_loc1 limit 1;

  if v_item_loc2 is null then
    raise notice 'SKIP branch_inventory_modification.sql: no item in second branch';
    return;
  end if;

  -- 1. Cashier cannot adjust stock
  if v_cashier is not null then
    perform set_config('request.jwt.claim.sub', v_cashier::text, true);
    v_blocked := false;
    begin
      perform public.adjust_stock_safe(v_item_loc2, 5, 'Unauthorized cashier test');
    exception when others then
      v_blocked := true;
    end;
    if not v_blocked then raise exception 'FAIL: cashier allowed to call adjust_stock_safe'; end if;
  end if;

  -- 2. Accountant cannot adjust stock
  if v_accountant is not null then
    perform set_config('request.jwt.claim.sub', v_accountant::text, true);
    v_blocked := false;
    begin
      perform public.adjust_stock_safe(v_item_loc2, 5, 'Unauthorized accountant test');
    exception when others then
      v_blocked := true;
    end;
    if not v_blocked then raise exception 'FAIL: accountant allowed to call adjust_stock_safe'; end if;
  end if;

  -- 3. Manager at branch 1 cannot adjust stock at unassigned branch 2
  if v_manager_loc1 is not null and not exists (
    select 1 from finance.user_branch_access where user_id = v_manager_loc1 and location_id = v_loc2
  ) then
    perform set_config('request.jwt.claim.sub', v_manager_loc1::text, true);
    v_blocked := false;
    begin
      perform public.adjust_stock_safe(v_item_loc2, 5, 'Cross-branch IDOR test', '', null, v_loc2);
    exception when others then
      v_blocked := true;
    end;
    if not v_blocked then raise exception 'FAIL: manager modified unassigned branch stock'; end if;
  end if;

  raise notice 'PASS: branch_inventory_modification.sql verified';
end $$;

rollback;
