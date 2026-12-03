-- The audit trails cannot be edited, deleted or emptied, and every finance record table is audited.
-- Self-contained, rolled back. Safe for a STAGING project.
begin;
do $$
declare
  hit boolean; v_missing text; v_n int;
  loc bigint := (select id from public.locations order by id limit 1);
  u uuid := '00000000-0000-0000-0000-0000000000a7';
begin
  insert into auth.users(id, email) values (u, 'audit-test@example.invalid');
  -- 1. cash/operations audit log: update, delete and truncate are refused
  perform public._audit('test', 'audit_test', 'x', 'immutability check');
  hit := false; begin update public.audit_log set summary = 'tampered'; exception when others then hit := true; end;
  assert hit, 'public.audit_log must refuse UPDATE';
  hit := false; begin delete from public.audit_log; exception when others then hit := true; end;
  assert hit, 'public.audit_log must refuse DELETE';
  hit := false; begin truncate public.audit_log; exception when others then hit := true; end;
  assert hit, 'public.audit_log must refuse TRUNCATE';

  -- 2. finance audit log: same
  insert into finance.recurring_expenses(title, category, location_id, amount, frequency, next_run_date, created_by)
    values ('audit probe', 'Other', loc, 1000, 'monthly', current_date, u);
  select count(*) into v_n from finance.audit_logs where entity = 'recurring_expenses' and action = 'insert';
  assert v_n >= 1, 'creating a recurring expense must be audited';
  update finance.recurring_expenses set amount = 2000 where title = 'audit probe';
  assert exists (select 1 from finance.audit_logs where entity = 'recurring_expenses' and action = 'update'), 'changing a recurring expense must be audited';
  hit := false; begin update finance.audit_logs set action = 'tampered'; exception when others then hit := true; end;
  assert hit, 'finance.audit_logs must refuse UPDATE';
  hit := false; begin delete from finance.audit_logs; exception when others then hit := true; end;
  assert hit, 'finance.audit_logs must refuse DELETE';
  hit := false; begin truncate finance.audit_logs; exception when others then hit := true; end;
  assert hit, 'finance.audit_logs must refuse TRUNCATE';

  -- 3. coverage: every finance table either has an audit trigger or is on this short list of queues and counters
  select string_agg(c.relname, ', ' order by c.relname) into v_missing
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'finance' and c.relkind = 'r'
    and c.relname not in ('audit_logs', 'notifications', 'number_sequences', 'posting_errors', 'push_outbox')
    and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal and t.tgname like 'audit\_%');
  assert v_missing is null, format('finance tables without an audit trigger: %s (add one, or add the table to the queue list in this test)', v_missing);
  raise notice 'audit_immutable: all checks passed';
end $$;
rollback;
