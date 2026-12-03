-- Security Test: Profile Role & Privileged Account Protection
begin;

do $$
declare
  v_cashier uuid;
  v_owner uuid;
  v_accountant uuid;
  v_blocked boolean;
begin
  select id into v_cashier from public.profiles where role = 'cashier' and active limit 1;
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  select id into v_accountant from public.profiles where role = 'accountant' and active limit 1;

  if v_cashier is null or v_owner is null then
    raise notice 'SKIP profile_role_protection.sql: requires seeded cashier and owner';
    return;
  end if;

  perform set_config('request.jwt.claim.sub', v_cashier::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  -- Cashier cannot modify own role
  v_blocked := false;
  begin
    update public.profiles set role = 'owner' where id = v_cashier;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: cashier escalated own role'; end if;

  -- Cashier cannot deactivate owner
  v_blocked := false;
  begin
    update public.profiles set active = false where id = v_owner;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: cashier modified owner account'; end if;

  -- Cashier cannot modify accountant if present
  if v_accountant is not null then
    v_blocked := false;
    begin
      update public.profiles set role = 'cashier' where id = v_accountant;
    exception when others then
      v_blocked := true;
    end;
    if not v_blocked then raise exception 'FAIL: cashier modified accountant account'; end if;
  end if;

  raise notice 'PASS: profile_role_protection.sql verified';
end $$;

rollback;
