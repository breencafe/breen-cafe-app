-- Security Test: Manager Role Escalation & Self-Promotion Protection
begin;

do $$
declare
  v_manager uuid;
  v_cashier uuid;
  v_blocked boolean;
  v_target_role text;
begin
  select id into v_manager from public.profiles where role = 'manager' and active limit 1;
  select id into v_cashier from public.profiles where role = 'cashier' and active limit 1;

  if v_manager is null or v_cashier is null then
    raise notice 'SKIP manager_role_escalation.sql: requires seeded manager and cashier';
    return;
  end if;

  perform set_config('request.jwt.claim.sub', v_manager::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  -- 1. Manager attempting to promote self to owner
  v_blocked := false;
  begin
    update public.profiles set role = 'owner' where id = v_manager;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: manager promoted self to owner'; end if;

  -- 2. Manager attempting to promote cashier to manager, accountant, or owner
  foreach v_target_role in array array['manager', 'accountant', 'owner'] loop
    v_blocked := false;
    begin
      update public.profiles set role = v_target_role where id = v_cashier;
    exception when others then
      v_blocked := true;
    end;
    if not v_blocked then
      raise exception 'FAIL: manager promoted cashier to %', v_target_role;
    end if;
  end loop;

  raise notice 'PASS: manager_role_escalation.sql verified';
end $$;

rollback;
