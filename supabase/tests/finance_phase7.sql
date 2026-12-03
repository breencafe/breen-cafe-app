-- Finance phase 7 checks: statements, cash flow, ageing, budgets, branch profitability, monthly expenditure, audit viewer.
-- Run on STAGING after migrations 0013-0021. Rolled back at the end. Figures are compared before and after the test postings,
-- so existing data does not matter, but the periods must cover today and the ageing dates (seeded for 2026-2027).
begin;
create function pg_temp.must_fail(p_sql text, p_label text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then return; end; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', p_label; end $$;
create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin execute 'reset role';
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; end $$;
create function pg_temp.post(p_loc bigint, p_date date, p_dr uuid, p_cr uuid, p_amt numeric, p_type text default 'manual') returns void language plpgsql as $$
begin perform public.post_journal_entry(public.finance_save_journal(jsonb_build_object('location_id', p_loc, 'entry_date', p_date, 'journal_type', p_type, 'description', 'phase 7 test',
  'lines', jsonb_build_array(jsonb_build_object('account_id', p_dr, 'debit', p_amt), jsonb_build_object('account_id', p_cr, 'credit', p_amt))))); end $$;

do $t$
declare
  v_owner uuid; v_acc uuid := gen_random_uuid(); v_plain uuid := gen_random_uuid(); v_loc bigint; v_today date := public.cafe_today(); v_from date := public.cafe_today() - 60;
  v_cash uuid; v_sales uuid; v_cogs uuid; v_rent uuid; v_eq uuid; v_ar uuid; v_sup bigint; v_budget uuid; v_line uuid; v_dept uuid;
  r0 numeric; c0 numeric; o0 numeric; n0 numeric; cf0 numeric; ar0 numeric; j jsonb; v_n int;
begin
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  select id into v_loc from public.locations order by sort, id limit 1;
  insert into auth.users (id, email) values (v_acc, 'acc7@test.local'), (v_plain, 'plain7@test.local');
  update public.profiles set role = 'accountant' where id = v_acc; update public.profiles set role = 'manager' where id = v_plain;
  select id into v_cash from finance.chart_of_accounts where system_key = 'cash'; select id into v_sales from finance.chart_of_accounts where system_key = 'sales_revenue';
  select id into v_cogs from finance.chart_of_accounts where system_key = 'cogs'; select id into v_rent from finance.chart_of_accounts where system_key = 'rent';
  select id into v_eq from finance.chart_of_accounts where system_key = 'opening_balance_equity'; select id into v_ar from finance.chart_of_accounts where system_key = 'accounts_receivable';
  select id into v_dept from finance.departments order by name limit 1;
  perform pg_temp.act_as(v_owner); perform public.finance_set_branch_access(v_acc, array[v_loc]);

  -- no finance role: reports are empty and budgets cannot be touched
  perform pg_temp.act_as(v_plain);
  assert (public.finance_income_statement(v_from, v_today)->>'revenue')::numeric = 0, 'plain manager sees no revenue';
  assert jsonb_array_length(public.finance_audit_list()->'rows') = 0, 'plain manager sees no audit trail';
  perform pg_temp.must_fail('select public.finance_save_budget(jsonb_build_object(''financial_year'', 2026, ''location_id'', ' || v_loc || ', ''name'', ''x''))', 'plain manager creates a budget');

  -- baseline, then post known journals as the accountant
  perform pg_temp.act_as(v_acc);
  j := public.finance_income_statement(v_from, v_today); r0 := (j->>'revenue')::numeric; c0 := (j->>'cost_of_sales')::numeric; o0 := (j->>'operating_expenses')::numeric; n0 := (j->>'net_profit')::numeric;
  cf0 := (public.finance_cash_flow(v_from, v_today)->>'net_change')::numeric;
  ar0 := coalesce((select sum((x->>'total')::numeric) from jsonb_array_elements(public.finance_ar_ageing(v_today)->'rows') x), 0);
  perform pg_temp.post(v_loc, v_today, v_cash, v_eq, 500000, 'opening');       -- owner puts money in
  perform pg_temp.post(v_loc, v_today, v_cash, v_sales, 1000000, 'sales');
  perform pg_temp.post(v_loc, v_today, v_cogs, v_cash, 400000, 'cash_payment');
  perform pg_temp.post(v_loc, v_today, v_rent, v_cash, 250000, 'cash_payment');

  -- income statement
  j := public.finance_income_statement(v_from, v_today);
  assert (j->>'revenue')::numeric - r0 = 1000000 and (j->>'cost_of_sales')::numeric - c0 = 400000 and (j->>'operating_expenses')::numeric - o0 = 250000, 'income statement lines';
  assert (j->>'net_profit')::numeric - n0 = 350000 and (j->>'gross_profit')::numeric = (j->>'revenue')::numeric - (j->>'cost_of_sales')::numeric, 'profit arithmetic';

  -- balance sheet balances (earnings are shown as their own line)
  j := public.finance_balance_sheet(v_today);
  assert (j->>'balanced')::boolean, 'balance sheet balances: assets = liabilities + equity + earnings';

  -- cash flow: net movement is 850,000 more, lines add up to it, owner's money is financing
  j := public.finance_cash_flow(v_from, v_today);
  assert (j->>'net_change')::numeric - cf0 = 850000 and (j->>'reconciles')::boolean, 'cash flow reconciles to the cash accounts';
  assert (j->>'opening')::numeric + (j->>'net_change')::numeric = (j->>'closing')::numeric, 'opening + change = closing';
  assert exists (select 1 from jsonb_array_elements(j->'rows') x where x->>'code' = '3900' and x->>'category' = 'financing'), 'equity is a financing flow';
  assert exists (select 1 from jsonb_array_elements(j->'rows') x where x->>'code' = '4000' and x->>'category' = 'operating'), 'sales are an operating flow';

  -- receivables ageing: credits clear the oldest debits first (100,000 old + 50,000 recent - 120,000 received = 30,000, aged 10 days)
  perform pg_temp.post(v_loc, v_today - 45, v_ar, v_sales, 100000, 'sales'); perform pg_temp.post(v_loc, v_today - 10, v_ar, v_sales, 50000, 'sales'); perform pg_temp.post(v_loc, v_today - 5, v_cash, v_ar, 120000, 'cash_receipt');
  j := public.finance_ar_ageing(v_today);
  assert (select sum((x->>'total')::numeric) from jsonb_array_elements(j->'rows') x) - ar0 = 30000, 'receivables outstanding';
  assert (select sum((x->>'d0_30')::numeric) from jsonb_array_elements(j->'rows') x) >= 30000, 'the 30,000 left is in the 0-30 day bucket';

  -- payables ageing: an invoice 40 days overdue sits in 31-60; it does not exist yet 100 days ago
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into public.suppliers (name) values ('Ageing Test Supplier') returning id into v_sup;
  insert into finance.supplier_invoices (supplier_id, location_id, invoice_number, invoice_date, due_date, subtotal, total, status, match_status) values (v_sup, v_loc, 'AGE-1', v_today - 70, v_today - 40, 100000, 100000, 'verified', 'matched');
  perform pg_temp.act_as(v_acc);
  assert (select (x->>'d31_60')::numeric from jsonb_array_elements(public.finance_ap_ageing(v_today)->'rows') x where x->>'supplier' = 'Ageing Test Supplier') = 100000, 'payables: 40 days overdue';
  assert not exists (select 1 from jsonb_array_elements(public.finance_ap_ageing(v_today - 100)->'rows') x where x->>'supplier' = 'Ageing Test Supplier'), 'payables: not on file 100 days ago';

  -- budgets
  perform pg_temp.act_as(v_owner);
  v_budget := public.finance_save_budget(jsonb_build_object('financial_year', extract(year from v_today)::int, 'location_id', v_loc, 'name', 'Phase 7 test budget'));
  perform pg_temp.must_fail('select public.finance_save_budget(jsonb_build_object(''id'', ''' || v_budget || ''', ''name'', ''x'', ''status'', ''active''))', 'activate a budget with no lines');
  perform pg_temp.must_fail('select public.finance_save_budget(jsonb_build_object(''financial_year'', ' || extract(year from v_today)::int || ', ''location_id'', ' || v_loc || ', ''name'', ''Phase 7 test budget''))', 'duplicate budget name');
  v_line := public.finance_save_budget_line(jsonb_build_object('budget_id', v_budget, 'department_id', v_dept, 'account_id', v_rent, 'amount', 1000000));
  perform pg_temp.must_fail('select public.finance_save_budget_line(jsonb_build_object(''budget_id'', ''' || v_budget || ''', ''department_id'', ''' || v_dept || ''', ''account_id'', ''' || v_rent || ''', ''amount'', 5))', 'duplicate budget line');
  perform public.finance_save_budget(jsonb_build_object('id', v_budget, 'name', 'Phase 7 test budget', 'status', 'active'));
  perform pg_temp.must_fail('select public.finance_save_budget_line(jsonb_build_object(''id'', ''' || v_line || ''', ''amount'', 1200000))', 'revise an active line without a reason');
  perform public.finance_save_budget_line(jsonb_build_object('id', v_line, 'amount', 1200000, 'note', 'Rent went up in March'));
  perform pg_temp.must_fail('select public.finance_delete_budget_line(''' || v_line || ''')', 'remove a line from an active budget');
  j := public.finance_budget_vs_actual(extract(year from v_today)::int, v_loc, v_budget);
  assert (j->0->>'revised_amount')::numeric = 1200000 and (j->0->>'original_amount')::numeric = 1000000, 'revised and original kept';
  assert (j->0->>'actual')::numeric >= 250000, 'actual comes from the ledger rent postings';
  assert (j->0->>'available')::numeric = (j->0->>'revised_amount')::numeric - (j->0->>'committed')::numeric - (j->0->>'actual')::numeric, 'available = revised - committed - actual';
  perform public.finance_save_budget(jsonb_build_object('id', v_budget, 'name', 'Phase 7 test budget', 'status', 'closed'));
  perform pg_temp.must_fail('select public.finance_save_budget_line(jsonb_build_object(''id'', ''' || v_line || ''', ''amount'', 1, ''note'', ''too late''))', 'change a closed budget');

  -- branch profitability: the accountant sees only the branches they were given
  perform pg_temp.act_as(v_acc);
  j := public.finance_branch_profitability(v_from, v_today);
  assert jsonb_array_length(j->'rows') >= 1 and not exists (select 1 from jsonb_array_elements(j->'rows') x where (x->>'location_id')::bigint <> v_loc), 'branch profitability limited to the accountant''s branch';
  -- monthly expenditure shows this month's rent
  j := public.finance_monthly_expenditure(extract(year from v_today)::int);
  assert (select (x->'months'->>(extract(month from v_today)::int - 1))::numeric from jsonb_array_elements(j->'rows') x where x->>'code' = '6100') >= 250000, 'monthly expenditure';

  -- audit viewer: budget changes are recorded with what changed; nobody can alter the trail
  perform pg_temp.act_as(v_owner);
  j := public.finance_audit_list(array['budgets']);
  assert exists (select 1 from jsonb_array_elements(j->'rows') x where x->>'action' = 'update' and (x->'changed') ? 'status'), 'budget status change is audited';
  assert exists (select 1 from jsonb_array_elements(public.finance_audit_list(array['budget_lines'])->'rows') x where x->>'action' = 'update' and (x->'changed') ? 'revised_amount'), 'budget revision is audited';
  perform pg_temp.must_fail('update finance.audit_logs set action = ''x''', 'edit the audit trail');
  raise notice 'Finance phase 7 checks: ALL PASSED';
end $t$;
rollback;
