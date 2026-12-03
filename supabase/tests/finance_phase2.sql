-- Finance phase 2 checks. Run in the Supabase SQL editor of a STAGING project, after migrations 0013-0015.
-- Everything happens inside a transaction that is rolled back at the end. Any failure raises an exception.
begin;

create function pg_temp.must_fail(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then return; end;
  raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', p_label;
end $$;

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

do $t$
declare
  v_owner uuid; v_acc uuid := gen_random_uuid(); v_mgr uuid := gen_random_uuid(); v_cash uuid := gen_random_uuid();
  v_loc bigint; v_loc2 bigint; v_sup bigint; v_req uuid; v_je uuid; v_a1 uuid; v_a2 uuid; v_n integer;
begin
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  assert v_owner is not null, 'needs an existing owner profile';
  select id into v_loc from public.locations order by sort, id limit 1;
  select id into v_loc2 from public.locations order by sort, id offset 1 limit 1;
  insert into auth.users (id, email) values (v_acc, 'acc@test.local'), (v_mgr, 'mgr@test.local'), (v_cash, 'cash@test.local');
  update public.profiles set role = 'accountant' where id = v_acc;
  update public.profiles set role = 'manager' where id = v_mgr;
  update public.profiles set role = 'cashier' where id = v_cash;
  insert into public.suppliers (name) values ('Test Supplier') returning id into v_sup;
  insert into finance.requisitions (location_id, requester_id, purpose) values (v_loc, v_mgr, 'test') returning id into v_req;
  select id into v_a1 from finance.chart_of_accounts where system_key = 'cash';
  select id into v_a2 from finance.chart_of_accounts where system_key = 'sales_revenue';

  -- ROLE ACCESS / RLS
  perform pg_temp.act_as(v_mgr);
  select count(*) into v_n from finance.requisitions; assert v_n = 0, 'manager must not see requisitions';
  select count(*) into v_n from finance.chart_of_accounts; assert v_n = 0, 'manager must not see the chart of accounts';
  select count(*) into v_n from finance.audit_logs; assert v_n = 0, 'manager must not see the audit trail';
  perform pg_temp.must_fail('insert into finance.requisitions (location_id, requester_id, purpose) values (' || v_loc || ', ''' || v_mgr || ''', ''x'')', 'manager direct insert');
  perform pg_temp.must_fail('select public.finance_grant_role(''' || v_mgr || ''', ''finance_access'')', 'manager self-grant');
  perform pg_temp.act_as(v_cash);
  select count(*) into v_n from finance.journal_entries; assert v_n = 0, 'cashier must not see journals';
  assert (select (public.finance_me()->>'allowed')::boolean) = false, 'cashier finance_me must be false';

  -- BRANCH ISOLATION: accountant with no assigned branch sees nothing, then only the assigned one
  perform pg_temp.act_as(v_acc);
  select count(*) into v_n from finance.requisitions; assert v_n = 0, 'accountant without branch access sees nothing';
  perform pg_temp.act_as(v_owner);
  perform public.finance_set_branch_access(v_acc, array[v_loc]);
  select count(*) into v_n from finance.requisitions; assert v_n >= 1, 'owner sees all';
  perform pg_temp.act_as(v_acc);
  select count(*) into v_n from finance.requisitions where location_id = v_loc; assert v_n = 1, 'accountant sees assigned branch';
  select count(*) into v_n from finance.requisitions where location_id = v_loc2; assert v_n = 0, 'accountant must not see other branch';
  perform pg_temp.must_fail('select public.finance_grant_role(''' || v_acc || ''', ''finance_access'')', 'accountant cannot grant roles');

  -- BUSINESS RULES (as table owner)
  perform pg_temp.act_as(v_owner); execute 'reset role';
  perform pg_temp.must_fail('update finance.requisitions set status = ''approved'' where id = ''' || v_req || '''', 'draft->approved jump');
  perform pg_temp.must_fail('insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id) values (''requisition'', ''' || v_req || ''', ' || v_loc || ', ''ceo'', ''approve'', ''' || v_mgr || ''')', 'self approval');
  insert into finance.supplier_invoices (supplier_id, location_id, invoice_number, invoice_date, due_date, subtotal, total) values (v_sup, v_loc, 'INV-1', '2026-11-01', '2026-12-01', 100, 100);
  perform pg_temp.must_fail('insert into finance.supplier_invoices (supplier_id, location_id, invoice_number, invoice_date, due_date, subtotal, total) values (' || v_sup || ', ' || v_loc || ', '' inv-1 '', ''2026-11-02'', ''2026-12-02'', 50, 50)', 'duplicate invoice number');
  perform pg_temp.must_fail('insert into finance.payment_vouchers (location_id, supplier_id, supplier_invoice_id, beneficiary, amount, method, status, prepared_by, approved_by) select ' || v_loc || ', ' || v_sup || ', id, ''x'', 100, ''bank'', ''approved'', ''' || v_acc || ''', ''' || v_owner || ''' from finance.supplier_invoices where invoice_number = ''INV-1''', 'payment on unmatched invoice');

  -- LEDGER
  insert into finance.journal_entries (entry_date, journal_type, location_id, source_type, source_id) values ('2026-11-10', 'manual', v_loc, 'test', 'T1') returning id into v_je;
  insert into finance.journal_lines (entry_id, line_no, account_id, debit, location_id) values (v_je, 1, v_a1, 100, v_loc);
  insert into finance.journal_lines (entry_id, line_no, account_id, credit, location_id) values (v_je, 2, v_a2, 90, v_loc);
  perform pg_temp.must_fail('update finance.journal_entries set status = ''posted'' where id = ''' || v_je || '''', 'unbalanced journal');
  update finance.journal_lines set credit = 100 where entry_id = v_je and line_no = 2;
  update finance.journal_entries set status = 'posted' where id = v_je;
  perform pg_temp.must_fail('update finance.journal_lines set credit = 5 where entry_id = ''' || v_je || ''' and line_no = 2', 'edit posted line');
  perform pg_temp.must_fail('update finance.journal_entries set description = ''x'' where id = ''' || v_je || '''', 'edit posted journal');
  perform pg_temp.must_fail('delete from finance.journal_entries where id = ''' || v_je || '''', 'delete posted journal');
  perform pg_temp.must_fail('insert into finance.journal_entries (entry_date, journal_type, location_id, source_type, source_id) values (''2026-11-10'', ''manual'', ' || v_loc || ', ''test'', ''T1'')', 'duplicate source posting');

  -- AUDIT TRAIL
  select count(*) into v_n from finance.audit_logs where entity = 'journal_entries'; assert v_n >= 1, 'journal changes are audited';
  perform pg_temp.must_fail('update finance.audit_logs set action = ''x''', 'audit update');
  perform pg_temp.must_fail('delete from finance.audit_logs', 'audit delete');
  perform pg_temp.must_fail('truncate finance.audit_logs', 'audit truncate');
  raise notice 'Finance phase 2 checks: ALL PASSED';
end $t$;

rollback;
