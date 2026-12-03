-- Security Test: Cross-Branch Inventory Read Isolation (can_access_branch & RLS)
begin;

do $$
declare
  v_loc1 bigint;
  v_loc2 bigint;
  v_cashier uuid;
  v_manager uuid;
  v_owner uuid;
begin
  select id into v_loc1 from public.locations where active order by id limit 1;
  select id into v_loc2 from public.locations where active and id <> v_loc1 order by id limit 1;
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  select id into v_manager from public.profiles where role = 'manager' and active and location_id = v_loc1 limit 1;
  select id into v_cashier from public.profiles where role = 'cashier' and active and location_id = v_loc1 limit 1;

  if v_loc1 is null or v_loc2 is null then
    raise notice 'SKIP branch_inventory_access.sql: requires 2 active branches';
    return;
  end if;

  if v_owner is not null then
    perform set_config('request.jwt.claim.sub', v_owner::text, true);
    if not (public.can_access_branch(v_loc1) and public.can_access_branch(v_loc2)) then
      raise exception 'FAIL: owner denied branch access';
    end if;
  end if;

  if v_cashier is not null then
    perform set_config('request.jwt.claim.sub', v_cashier::text, true);
    if not public.can_access_branch(v_loc1) then
      raise exception 'FAIL: cashier denied own branch';
    end if;
    if public.can_access_branch(v_loc2) then
      raise exception 'FAIL: cashier granted unauthorized access to branch %', v_loc2;
    end if;
  end if;

  if v_manager is not null then
    perform set_config('request.jwt.claim.sub', v_manager::text, true);
    if public.can_access_branch(v_loc2) and not exists (
      select 1 from finance.user_branch_access where user_id = v_manager and location_id = v_loc2
    ) then
      raise exception 'FAIL: manager granted unauthorized access to unassigned branch %', v_loc2;
    end if;
  end if;

  -- Null branch must fail closed
  if public.can_access_branch(null) then
    raise exception 'FAIL: null branch_id must return false';
  end if;

  raise notice 'PASS: branch_inventory_access.sql verified';
end $$;

rollback;
