-- Finance phase 3 checks (run on STAGING after 0013-0016). Rolled back at the end.
begin;
create function pg_temp.must_fail(p_sql text, p_label text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then return; end; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', p_label; end $$;
create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin execute 'reset role';
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; end $$;
do $t$
declare v_owner uuid; v_acc uuid := gen_random_uuid(); v_mgr uuid := gen_random_uuid(); v_loc bigint; j jsonb;
begin
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  select id into v_loc from public.locations order by sort, id limit 1;
  insert into auth.users (id, email) values (v_acc, 'acc3@test.local'), (v_mgr, 'mgr3@test.local');
  update public.profiles set role = 'accountant' where id = v_acc;
  update public.profiles set role = 'manager' where id = v_mgr;

  perform pg_temp.act_as(v_mgr);
  assert (public.finance_me()->>'allowed')::boolean = false, 'manager is not allowed';
  perform pg_temp.must_fail('select public.finance_list_access()', 'manager lists access');
  perform pg_temp.must_fail('select public.finance_set_branch_access(''' || v_mgr || ''', array[' || v_loc || ']::bigint[])', 'manager assigns own branch');

  perform pg_temp.act_as(v_owner);
  perform public.finance_grant_role(v_mgr, 'requester');
  j := public.finance_list_access();
  assert jsonb_array_length(j) >= 3, 'owner lists staff';
  perform public.finance_set_branch_access(v_acc, array[v_loc]);

  perform pg_temp.act_as(v_acc);
  assert (public.finance_me()->>'allowed')::boolean = true, 'accountant allowed';
  assert (public.finance_me()->>'is_ceo')::boolean = false, 'accountant is not the CEO';
  perform pg_temp.must_fail('select public.finance_list_access()', 'accountant lists access');
  perform pg_temp.must_fail('select public.finance_grant_role(''' || v_acc || ''', ''payment_operator'')', 'accountant self-grants');

  perform pg_temp.act_as(v_owner);
  perform public.finance_revoke_role(v_mgr, 'requester');
  perform pg_temp.act_as(v_mgr);
  assert jsonb_array_length(public.finance_me()->'grants') = 0, 'revoked grant is gone at once';
  raise notice 'Finance phase 3 checks: ALL PASSED';
end $t$;
rollback;
