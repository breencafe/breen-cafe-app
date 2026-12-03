-- Finance phase 6 checks: chart of accounts, journals, posting, reversal, periods, idempotent posting, bank reconciliation.
-- Run on STAGING after migrations 0013-0020. Rolled back at the end. Needs accounting periods that cover today (seeded for 2026-2027)
-- and no existing postings on the branch's Bank ledger account (the reconciliation check assumes a clean account).
begin;
create function pg_temp.must_fail(p_sql text, p_label text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then return; end; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', p_label; end $$;
create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin execute 'reset role';
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; end $$;

do $t$
declare
  v_owner uuid; v_acc uuid := gen_random_uuid(); v_plain uuid := gen_random_uuid(); v_loc bigint; v_cash uuid; v_bank_acc uuid; v_equity uuid; v_charges uuid; v_sales uuid;
  v_je uuid; v_je2 uuid; v_rev uuid; v_bank uuid; v_t1 uuid; v_t2 uuid; v_s text; v_n int; v_period uuid; j jsonb; v_today date := public.cafe_today();
begin
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  select id into v_loc from public.locations order by sort, id limit 1;
  insert into auth.users (id, email) values (v_acc, 'acc6@test.local'), (v_plain, 'plain6@test.local');
  update public.profiles set role = 'accountant' where id = v_acc; update public.profiles set role = 'manager' where id = v_plain;
  select id into v_cash from finance.chart_of_accounts where system_key = 'cash'; select id into v_bank_acc from finance.chart_of_accounts where system_key = 'bank';
  select id into v_equity from finance.chart_of_accounts where system_key = 'opening_balance_equity'; select id into v_charges from finance.chart_of_accounts where system_key = 'bank_charges';
  select id into v_sales from finance.chart_of_accounts where system_key = 'sales_revenue';
  perform pg_temp.act_as(v_owner); perform public.finance_set_branch_access(v_acc, array[v_loc]);

  -- no finance role, no ledger
  perform pg_temp.act_as(v_plain);
  perform pg_temp.must_fail('select public.finance_save_account(jsonb_build_object(''code'', ''9999'', ''name'', ''x'', ''account_type'', ''asset''))', 'plain manager adds an account');
  perform pg_temp.must_fail('select public.finance_save_journal(jsonb_build_object(''location_id'', ' || v_loc || '))', 'plain manager creates a journal');
  assert jsonb_array_length(public.finance_trial_balance(v_today)->'rows') = 0, 'plain manager sees an empty trial balance';
  perform pg_temp.act_as(v_owner);
  perform pg_temp.must_fail('select public.finance_save_account(jsonb_build_object(''code'', ''9999'', ''name'', ''x'', ''account_type'', ''asset''))', 'the CEO edits the chart of accounts');

  -- chart of accounts
  perform pg_temp.act_as(v_acc);
  perform public.finance_save_account(jsonb_build_object('code', '6950', 'name', 'Gas and fuel', 'account_type', 'operating_expense', 'category', 'Premises'));
  perform pg_temp.must_fail('select public.finance_save_account(jsonb_build_object(''code'', ''6950'', ''name'', ''Dup'', ''account_type'', ''operating_expense''))', 'duplicate account code');
  perform pg_temp.must_fail('select public.finance_save_account(jsonb_build_object(''id'', ''' || v_cash || ''', ''code'', ''1000'', ''name'', ''Cash on Hand'', ''account_type'', ''revenue''))', 'change the type of an automatic account');
  perform pg_temp.must_fail('select public.finance_save_account(jsonb_build_object(''id'', ''' || v_cash || ''', ''code'', ''1000'', ''name'', ''Cash on Hand'', ''account_type'', ''asset'', ''active'', false))', 'switch off an automatic account');

  -- journals: unbalanced is refused, balanced posts, posted never edits
  perform pg_temp.must_fail('select public.finance_save_journal(jsonb_build_object(''location_id'', ' || v_loc || ', ''entry_date'', ''' || v_today || ''', ''lines'', jsonb_build_array(jsonb_build_object(''account_id'', ''' || v_cash || ''', ''debit'', 100), jsonb_build_object(''account_id'', ''' || v_sales || ''', ''credit'', 90))))', 'unbalanced journal');
  v_je := public.finance_save_journal(jsonb_build_object('location_id', v_loc, 'entry_date', v_today, 'journal_type', 'manual', 'description', 'Test sale',
    'lines', jsonb_build_array(jsonb_build_object('account_id', v_cash, 'debit', 100000), jsonb_build_object('account_id', v_sales, 'credit', 100000))));
  v_je := public.finance_save_journal(jsonb_build_object('id', v_je, 'location_id', v_loc, 'entry_date', v_today, 'journal_type', 'manual', 'description', 'Test sale (edited draft)',
    'lines', jsonb_build_array(jsonb_build_object('account_id', v_cash, 'debit', 120000), jsonb_build_object('account_id', v_sales, 'credit', 120000))));
  perform public.post_journal_entry(v_je);
  select status into v_s from finance.journal_entries where id = v_je; assert v_s = 'posted', 'posted';
  perform pg_temp.must_fail('select public.post_journal_entry(''' || v_je || ''')', 'post twice');
  perform pg_temp.must_fail('select public.finance_save_journal(jsonb_build_object(''id'', ''' || v_je || ''', ''location_id'', ' || v_loc || ', ''entry_date'', ''' || v_today || ''', ''lines'', jsonb_build_array(jsonb_build_object(''account_id'', ''' || v_cash || ''', ''debit'', 1), jsonb_build_object(''account_id'', ''' || v_sales || ''', ''credit'', 1))))', 'edit a posted journal');
  perform pg_temp.must_fail('select public.finance_discard_journal(''' || v_je || ''')', 'discard a posted journal');
  perform pg_temp.must_fail('delete from finance.journal_entries where id = ''' || v_je || '''', 'direct delete of a posted journal');

  -- trial balance and ledger agree with what was posted
  j := public.finance_trial_balance(v_today);
  assert (j->>'balanced')::boolean and (j->>'total_debit')::numeric = (j->>'total_credit')::numeric, 'trial balance balances';
  j := public.finance_ledger(v_cash, v_today - 30, v_today);
  assert (j->'rows'->-1->>'balance')::numeric >= 120000, 'ledger running balance includes the journal';

  -- reversal: mirror entry, original marked reversed, cannot be reversed twice, a reversal cannot be reversed
  perform pg_temp.must_fail('select public.reverse_journal_entry(''' || v_je || ''', '''')', 'reverse without a reason');
  v_rev := public.reverse_journal_entry(v_je, 'Entered twice by mistake');
  select status into v_s from finance.journal_entries where id = v_je; assert v_s = 'reversed', 'original marked reversed';
  assert (select sum(debit) - sum(credit) from finance.journal_lines where entry_id in (v_je, v_rev)) = 0, 'reversal nets to zero';
  perform pg_temp.must_fail('select public.reverse_journal_entry(''' || v_je || ''', ''again'')', 'reverse twice');
  perform pg_temp.must_fail('select public.reverse_journal_entry(''' || v_rev || ''', ''undo the undo'')', 'reverse a reversal');

  -- drafts can be discarded
  v_je2 := public.finance_save_journal(jsonb_build_object('location_id', v_loc, 'entry_date', v_today, 'lines', jsonb_build_array(jsonb_build_object('account_id', v_cash, 'debit', 5), jsonb_build_object('account_id', v_sales, 'credit', 5))));
  perform public.finance_discard_journal(v_je2);
  assert not exists (select 1 from finance.journal_entries where id = v_je2), 'draft discarded';

  -- periods: closing needs an ended period and the owner (or all-branch access); closed periods refuse postings; only the owner re-opens
  select id into v_period from finance.accounting_periods where name = '2026-01';
  if v_period is not null then
    perform pg_temp.must_fail('select public.close_accounting_period(''' || (select id from finance.accounting_periods where start_date <= current_date and end_date >= current_date) || ''')', 'close the current period');
    perform pg_temp.act_as(v_owner); perform public.close_accounting_period(v_period);
    perform pg_temp.act_as(v_acc);
    v_je2 := public.finance_save_journal(jsonb_build_object('location_id', v_loc, 'entry_date', '2026-01-15', 'lines', jsonb_build_array(jsonb_build_object('account_id', v_cash, 'debit', 5), jsonb_build_object('account_id', v_sales, 'credit', 5))));
    perform pg_temp.must_fail('select public.post_journal_entry(''' || v_je2 || ''')', 'post into a closed period');
    perform pg_temp.must_fail('select public.finance_reopen_period(''' || v_period || ''', ''please'')', 'accountant re-opens a period');
    perform public.finance_discard_journal(v_je2);
    perform pg_temp.act_as(v_owner);
    perform pg_temp.must_fail('select public.finance_reopen_period(''' || v_period || ''', '''')', 're-open without a reason');
    perform public.finance_reopen_period(v_period, 'Late invoice for January');
    assert (select status from finance.accounting_periods where id = v_period) = 'open', 're-opened by the owner';
  end if;

  -- idempotent posting: the same source never posts twice
  perform pg_temp.act_as(v_owner); execute 'reset role';
  v_je := finance._post_source('test_sale', 'ORDER-1', v_today, v_loc, 'sales', 'ORDER-1', 'Test order', jsonb_build_array(jsonb_build_object('key', 'cash', 'debit', 5000), jsonb_build_object('key', 'sales_revenue', 'credit', 5000)));
  v_je2 := finance._post_source('test_sale', 'ORDER-1', v_today, v_loc, 'sales', 'ORDER-1', 'Test order', jsonb_build_array(jsonb_build_object('key', 'cash', 'debit', 5000), jsonb_build_object('key', 'sales_revenue', 'credit', 5000)));
  assert v_je = v_je2, 'same source returns the same journal';
  select count(*) into v_n from finance.journal_entries where source_type = 'test_sale' and source_id = 'ORDER-1'; assert v_n = 1, 'only one journal for the source';

  -- bank reconciliation
  insert into finance.bank_accounts (name, kind, location_id, account_id) values ('Test recon bank', 'bank', v_loc, v_bank_acc) returning id into v_bank;
  perform pg_temp.act_as(v_acc);
  perform public.post_journal_entry(public.finance_save_journal(jsonb_build_object('location_id', v_loc, 'entry_date', v_today - 3, 'journal_type', 'opening', 'description', 'Opening bank balance',
    'lines', jsonb_build_array(jsonb_build_object('account_id', v_bank_acc, 'debit', 100000), jsonb_build_object('account_id', v_equity, 'credit', 100000)))));
  j := public.finance_add_bank_transactions(v_bank, jsonb_build_array(
    jsonb_build_object('txn_date', v_today - 3, 'description', 'Opening deposit', 'reference', 'R1', 'amount', 100000),
    jsonb_build_object('txn_date', v_today - 2, 'description', 'Bank charge', 'reference', '', 'amount', -5000)));
  assert (j->>'added')::int = 2, 'statement lines added';
  assert (public.finance_add_bank_transactions(v_bank, jsonb_build_array(jsonb_build_object('txn_date', v_today - 3, 'description', 'Opening deposit', 'reference', 'R1', 'amount', 100000)))->>'skipped')::int = 1, 'duplicate statement line skipped';
  j := public.finance_bank_workspace(v_bank);
  select id into v_t1 from finance.bank_transactions where bank_account_id = v_bank and amount = 100000; select id into v_t2 from finance.bank_transactions where bank_account_id = v_bank and amount = -5000;
  assert (select count(*) from jsonb_array_elements(j->'statement') s where s->'suggestion' <> 'null'::jsonb) = 1, 'the deposit is suggested a match';
  perform pg_temp.must_fail('select public.finance_complete_reconciliation(''' || v_bank || ''', current_date, 95000)', 'reconcile with unmatched lines');
  perform public.finance_match_bank_transaction(v_t1, (select (s->'suggestion'->>'line_id')::uuid from jsonb_array_elements(j->'statement') s where (s->>'id')::uuid = v_t1));
  perform public.finance_bank_adjust(v_t2, v_charges, 'Monthly bank charge');
  perform pg_temp.must_fail('select public.finance_bank_adjust(''' || v_t2 || ''', ''' || v_charges || ''', ''again'')', 'book a statement line twice');
  perform pg_temp.must_fail('select public.finance_complete_reconciliation(''' || v_bank || ''', current_date, 90000)', 'reconcile with the wrong statement balance');
  perform public.finance_complete_reconciliation(v_bank, v_today, 95000);
  assert (select count(*) from finance.bank_transactions where bank_account_id = v_bank and reconciled) = 2, 'lines locked as reconciled';
  perform pg_temp.must_fail('select public.finance_unmatch_bank_transaction(''' || v_t1 || ''')', 'unmatch a reconciled line');
  perform pg_temp.must_fail('select public.finance_complete_reconciliation(''' || v_bank || ''', current_date, 95000)', 'reconcile the same date twice');
  assert (select count(*) from finance.audit_logs where entity in ('journal_entries', 'accounting_periods', 'bank_reconciliations')) >= 3, 'ledger actions are audited';
  raise notice 'Finance phase 6 checks: ALL PASSED';
end $t$;
rollback;
