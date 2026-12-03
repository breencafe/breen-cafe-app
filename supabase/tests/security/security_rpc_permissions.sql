-- Security Test: RPC Privilege & Search Path Audit
do $$
declare
  v_unpinned text;
  v_anon_exec text;
begin
  -- 1. Verify no SECURITY DEFINER functions in public or finance lack a pinned search_path
  select string_agg(n.nspname || '.' || p.proname, ', ')
  into v_unpinned
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'finance')
    and p.prosecdef = true
    and (p.proconfig is null or not exists (
      select 1 from unnest(p.proconfig) c where c like 'search_path=%'
    ));

  if v_unpinned is not null then
    raise exception 'FAIL: SECURITY DEFINER functions missing search_path: %', v_unpinned;
  end if;

  -- 2. Verify anon cannot execute privileged V4.1 RPCs
  select string_agg(p.proname, ', ')
  into v_anon_exec
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('create_order_idem', 'adjust_stock_safe', 'transfer_branch_stock', 'dashboard_summary_v4')
    and has_function_privilege('anon', p.oid, 'EXECUTE');

  if v_anon_exec is not null then
    raise exception 'FAIL: anon has EXECUTE on privileged RPCs: %', v_anon_exec;
  end if;

  raise notice 'PASS: security_rpc_permissions.sql verified';
end $$;
