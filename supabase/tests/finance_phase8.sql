-- Finance phase 8 checks: posting the cafe's own transactions. Run on STAGING after migrations 0013-0022. Rolled back at the end.
-- Assumes the first branch has no till activity today and no postings dated today (it compares against a baseline where it can).
begin;
create function pg_temp.must_fail(p_sql text, p_label text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then return; end; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', p_label; end $$;
create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin execute 'reset role';
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; end $$;
-- net amount (debit positive) per account key carried by the posted journals for one source type and id prefix
create function pg_temp.carried(p_type text, p_prefix text) returns jsonb language sql as $$
  select coalesce(jsonb_object_agg(k, amt), '{}'::jsonb) from (
    select a.system_key as k, sum(l.debit - l.credit) as amt from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status = 'posted'
      join finance.chart_of_accounts a on a.id = l.account_id where e.source_type = p_type and e.source_id like p_prefix || '%' group by a.system_key having sum(l.debit - l.credit) <> 0) x $$;

do $t$
declare
  v_owner uuid; v_acc uuid := gen_random_uuid(); v_plain uuid := gen_random_uuid(); v_loc bigint; v_loc2 bigint; v_today date := public.cafe_today();
  v_noon timestamptz := (public.cafe_today()::timestamp + interval '12 hours') at time zone 'Africa/Kampala';
  v_before jsonb; v_after jsonb; v_o1 bigint; v_o2 bigint; v_o3 bigint; v_oi1 bigint; v_oi2 bigint; v_j jsonb; v_n int; v_sess bigint; v_pu bigint; v_sup bigint; v_inv uuid; v_inv2 uuid;
  v_bank uuid; v_bank_acc uuid; v_v uuid; v_p uuid; v_pre text := null; v_err int; v_jan bigint;
begin
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  select id into v_loc from public.locations order by sort, id limit 1; select id into v_loc2 from public.locations order by sort, id offset 1 limit 1;
  insert into auth.users (id, email) values (v_acc, 'acc8@test.local'), (v_plain, 'plain8@test.local');
  update public.profiles set role = 'accountant', location_id = v_loc where id = v_acc; update public.profiles set role = 'manager' where id = v_plain;
  select id into v_bank_acc from finance.chart_of_accounts where system_key = 'bank';
  perform pg_temp.act_as(v_owner); perform public.finance_set_branch_access(v_acc, array_remove(array[v_loc, v_loc2], null));

  -- the till is untouched: the only trigger on a non-finance table that calls finance code is the supplier audit
  assert (select coalesce(array_agg(distinct t.tgname::text), '{}') from pg_trigger t join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace join pg_class c on c.oid = t.tgrelid
           where n.nspname = 'finance' and c.relnamespace = 'public'::regnamespace and not t.tgisinternal) = array['audit_suppliers'], 'no finance trigger on the till, cash, stock or purchase tables';

  -- nobody posts without a go-live date, and only the Accountant posts
  perform pg_temp.act_as(v_plain);
  perform pg_temp.must_fail('select public.finance_posting_preview(current_date - 1, current_date)', 'plain manager previews');
  perform pg_temp.must_fail('select public.finance_post_range(current_date - 1, current_date)', 'plain manager posts');
  perform pg_temp.act_as(v_acc);
  perform pg_temp.must_fail('select public.finance_post_range(current_date - 1, current_date)', 'post before a go-live date exists');
  perform pg_temp.must_fail('select finance._post_one(''pos_day'', ''1:2026-01-01'')', 'call an internal poster directly');
  perform pg_temp.must_fail('select public.finance_set_setting(''ledger_go_live'', ''2026-01-01'')', 'accountant sets the go-live date');
  perform pg_temp.act_as(v_owner); perform pg_temp.must_fail('select public.finance_post_range(current_date - 1, current_date)', 'the CEO posts');
  perform public.finance_set_setting('ledger_go_live', (v_today - 3)::text);
  perform pg_temp.must_fail('select public.finance_set_setting(''ledger_go_live'', ''not a date'')', 'invalid go-live date');

  -- till data: delivery order (mobile money), dine-in order part paid in cash, a cancelled order, and a restocked cash refund
  perform pg_temp.act_as(v_owner); execute 'reset role';
  v_before := (finance._pos_day(v_loc, v_today))->'accounts';
  insert into public.orders (number, order_type, status, subtotal, delivery_fee, total, created_by, location_id, created_at, completed_at) values ('T8-1', 'delivery', 'completed', 20000, 3000, 23000, v_owner, v_loc, v_noon, v_noon) returning id into v_o1;
  insert into public.orders (number, order_type, status, subtotal, total, created_by, location_id, created_at, completed_at) values ('T8-2', 'dine_in', 'completed', 10000, 10000, v_owner, v_loc, v_noon, v_noon) returning id into v_o2;
  insert into public.orders (number, order_type, status, subtotal, total, created_by, location_id, created_at) values ('T8-3', 'takeaway', 'cancelled', 5000, 5000, v_owner, v_loc, v_noon) returning id into v_o3;
  insert into public.order_items (order_id, name, quantity, unit_price, unit_cost) values (v_o1, 'Latte', 2, 10000, 4000) returning id into v_oi1;
  insert into public.order_items (order_id, name, quantity, unit_price, unit_cost) values (v_o2, 'Sandwich', 1, 10000, 3000) returning id into v_oi2;
  insert into public.payments (order_id, method, amount, created_by, created_at) values (v_o1, 'mtn_momo', 23000, v_owner, v_noon), (v_o2, 'cash', 6000, v_owner, v_noon);
  insert into public.refunds (order_id, amount, method, reason, items, created_by, created_at) values (v_o2, 2000, 'cash', 'test', jsonb_build_array(jsonb_build_object('order_item_id', v_oi2, 'quantity', 1, 'restock', true)), v_owner, v_noon);
  v_after := (finance._pos_day(v_loc, v_today))->'accounts';
  -- what the day should now carry: sales 30,000, delivery 3,000, receivable 4,000, MoMo 23,000, cash 6,000-2,000, refunds 2,000, cost 11,000 less 3,000 restocked
  assert (v_after->>'sales_revenue')::numeric - coalesce((v_before->>'sales_revenue')::numeric, 0) = -30000, 'sales revenue';
  assert (v_after->>'delivery_revenue')::numeric - coalesce((v_before->>'delivery_revenue')::numeric, 0) = -3000, 'delivery revenue';
  assert (v_after->>'accounts_receivable')::numeric - coalesce((v_before->>'accounts_receivable')::numeric, 0) = 4000, 'unpaid balance is a receivable';
  assert (v_after->>'mtn_clearing')::numeric - coalesce((v_before->>'mtn_clearing')::numeric, 0) = 23000, 'MoMo goes to its clearing account';
  assert (v_after->>'cash')::numeric - coalesce((v_before->>'cash')::numeric, 0) = 4000, 'cash received less cash refunded';
  assert (v_after->>'sales_refunds')::numeric - coalesce((v_before->>'sales_refunds')::numeric, 0) = 2000, 'refunds';
  assert (v_after->>'cogs')::numeric - coalesce((v_before->>'cogs')::numeric, 0) = 8000, 'cost of goods net of the restocked item';
  assert (select sum(value::numeric) from jsonb_each_text(v_after)) = 0, 'the day balances';

  -- preview (read only) shows the day waiting; posting makes the ledger carry exactly the target; running again posts nothing
  perform pg_temp.act_as(v_acc);
  v_j := public.finance_posting_preview(v_today - 1, v_today);
  assert exists (select 1 from jsonb_array_elements(v_j->'days') d where (d->>'date')::date = v_today and (d->>'pending')::boolean), 'today waits to be posted';
  v_j := public.finance_post_range(v_today - 1, v_today);
  assert (v_j->>'pos_days')::int >= 1 and (v_j->>'errors')::int = 0, 'posted';
  assert pg_temp.carried('pos_day', v_loc || ':' || v_today || ':') = (select coalesce(jsonb_object_agg(key, value::numeric), '{}'::jsonb) from jsonb_each_text((finance._pos_day(v_loc, v_today))->'accounts') where value::numeric <> 0), 'ledger carries the target';
  select count(*) into v_n from finance.journal_entries where source_type = 'pos_day' and source_id like v_loc || ':' || v_today || ':%';
  v_j := public.finance_post_range(v_today - 1, v_today);
  assert (v_j->>'pos_days')::int = 0, 'second run posts nothing';
  assert (select count(*) from finance.journal_entries where source_type = 'pos_day' and source_id like v_loc || ':' || v_today || ':%') = v_n, 'no duplicate journal';
  assert (public.finance_posting_preview(v_today - 1, v_today)->'ledger'->>'sales')::numeric = (public.finance_posting_preview(v_today - 1, v_today)->'source'->>'sales')::numeric, 'till and ledger agree';

  -- the day changes afterwards: a late payment, then a cancelled order. Only the difference is posted.
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into public.payments (order_id, method, amount, created_by, created_at) values (v_o2, 'cash', 4000, v_owner, v_noon);
  perform pg_temp.act_as(v_acc);
  assert (public.finance_post_range(v_today - 1, v_today)->>'pos_days')::int = 1, 'late payment posts a difference';
  assert (select count(*) from finance.journal_entries where source_type = 'pos_day' and source_id like v_loc || ':' || v_today || ':%') = v_n + 1, 'one extra journal, nothing edited';
  perform pg_temp.act_as(v_owner); execute 'reset role';
  update public.orders set status = 'cancelled' where id = v_o1;
  perform pg_temp.act_as(v_acc);
  assert (public.finance_post_range(v_today - 1, v_today)->>'pos_days')::int = 1, 'a cancelled order is unwound';
  assert pg_temp.carried('pos_day', v_loc || ':' || v_today || ':') = (select coalesce(jsonb_object_agg(key, value::numeric), '{}'::jsonb) from jsonb_each_text((finance._pos_day(v_loc, v_today))->'accounts') where value::numeric <> 0), 'ledger still equals the till';

  -- nothing before the go-live date is posted
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into public.orders (number, order_type, status, subtotal, total, created_by, location_id, created_at, completed_at) values ('T8-OLD', 'dine_in', 'completed', 7000, 7000, v_owner, v_loc, v_noon - interval '10 days', v_noon - interval '10 days');
  perform pg_temp.act_as(v_acc); perform public.finance_post_range(v_today - 12, v_today);
  assert not exists (select 1 from finance.journal_entries where source_type = 'pos_day' and source_id like v_loc || ':' || (v_today - 10) || ':%'), 'history before go-live is not posted';

  -- cash drawer: a short close and a pay-out / pay-in
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into public.cash_sessions (status, opened_by, opened_at, opening_float, closed_by, closed_at, expected_cash, counted_cash, variance, location_id) values ('closed', v_owner, v_noon - interval '6 hours', 10000, v_owner, v_noon, 50000, 48500, -1500, v_loc) returning id into v_sess;
  insert into public.cash_movements (session_id, kind, amount, reason, created_by, created_at) values (v_sess, 'pay_out', 2000, 'Gas', v_owner, v_noon), (v_sess, 'pay_in', 1000, 'Float top-up', v_owner, v_noon);
  perform pg_temp.act_as(v_acc); v_j := public.finance_post_range(v_today - 1, v_today); assert (v_j->>'cash')::int = 3, 'drawer difference and both movements posted';
  assert (pg_temp.carried('cash_session', v_sess::text)->>'cash_over_short')::numeric = 1500 and (pg_temp.carried('cash_session', v_sess::text)->>'cash')::numeric = -1500, 'short close: expense up, cash down';
  assert (public.finance_post_range(v_today - 1, v_today)->>'cash')::int = 0, 'drawer items post once';

  -- stock purchase and its payment
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into public.suppliers (name) values ('Phase 8 Supplier') returning id into v_sup;
  insert into public.purchases (supplier_id, total, paid, created_by, created_at) values (v_sup, 50000, 20000, v_acc, v_noon) returning id into v_pu;
  insert into public.purchase_payments (purchase_id, amount, created_by, created_at) values (v_pu, 20000, v_acc, v_noon);
  perform pg_temp.act_as(v_acc); v_j := public.finance_post_range(v_today - 1, v_today); assert (v_j->>'purchases')::int = 2, 'purchase and payment posted';
  assert (pg_temp.carried('purchase', v_pu::text)->>'inventory')::numeric = 50000 and (pg_temp.carried('purchase', v_pu::text)->>'accounts_payable')::numeric = -50000, 'stock bought on credit';

  -- supplier invoice and payment through the finance module: posted by the range, and as they happen
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into finance.supplier_invoices (supplier_id, location_id, invoice_number, invoice_date, due_date, subtotal, vat_amount, total, status, match_status) values (v_sup, v_loc, 'P8-1', v_today, v_today + 30, 10000, 1800, 11800, 'verified', 'matched') returning id into v_inv;
  insert into finance.supplier_invoices (supplier_id, location_id, invoice_number, invoice_date, due_date, subtotal, vat_amount, total, status, match_status) values (v_sup, v_loc, 'P8-2', v_today, v_today + 30, 20000, 0, 20000, 'registered', 'matched') returning id into v_inv2;
  update finance.supplier_invoices set status = 'verified' where id = v_inv2;            -- posts immediately, with no range run
  assert finance._posted('supplier_invoice', v_inv2::text), 'verifying an invoice posts it straight away';
  perform pg_temp.act_as(v_acc); v_j := public.finance_post_range(v_today - 1, v_today); assert (v_j->>'invoices')::int = 1, 'the earlier invoice is picked up by the range';
  assert (pg_temp.carried('supplier_invoice', v_inv::text)->>'vat_input')::numeric = 1800 and (pg_temp.carried('supplier_invoice', v_inv::text)->>'accounts_payable')::numeric = -11800, 'cost, input VAT and payable';
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into finance.bank_accounts (name, kind, location_id, account_id) values ('P8 bank', 'bank', v_loc, v_bank_acc) returning id into v_bank;
  insert into finance.payment_vouchers (location_id, supplier_id, supplier_invoice_id, beneficiary, amount, method, bank_account_id, status, prepared_by, approved_by) values (v_loc, v_sup, v_inv, 'Phase 8 Supplier', 11800, 'bank', v_bank, 'executed', v_acc, v_owner) returning id into v_v;
  insert into finance.payments (voucher_id, location_id, amount, method, bank_account_id, transaction_reference, status, executed_by) values (v_v, v_loc, 11800, 'bank', v_bank, 'P8REF', 'successful', v_plain) returning id into v_p;
  assert finance._posted('finance_payment', v_p::text), 'a recorded supplier payment posts straight away';
  assert (pg_temp.carried('finance_payment', v_p::text)->>'bank')::numeric = -11800 and (pg_temp.carried('finance_payment', v_p::text)->>'accounts_payable')::numeric = 11800, 'payable cleared from the bank';

  -- inter-branch transfer by value: one journal in each branch, the clearing account nets to zero
  if v_loc2 is not null then
    perform pg_temp.act_as(v_acc);
    perform pg_temp.must_fail('select public.finance_inter_branch_transfer(jsonb_build_object(''from_location_id'', ' || v_loc || ', ''to_location_id'', ' || v_loc || ', ''amount'', 100, ''description'', ''x''))', 'transfer within one branch');
    perform public.finance_inter_branch_transfer(jsonb_build_object('from_location_id', v_loc, 'to_location_id', v_loc2, 'amount', 50000, 'description', 'Flour 25kg x 10'));
    assert (select coalesce(sum(l.debit - l.credit), 0) from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id where e.source_type = 'ibt' and l.account_id = (select id from finance.chart_of_accounts where system_key = 'interbranch_clearing')) = 0, 'clearing nets to zero';
    assert (select count(distinct l.location_id) from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id where e.source_type = 'ibt') = 2, 'a journal in each branch';
    perform pg_temp.act_as(v_plain); perform pg_temp.must_fail('select public.finance_inter_branch_transfer(jsonb_build_object(''from_location_id'', ' || v_loc || ', ''to_location_id'', ' || v_loc2 || ', ''amount'', 1, ''description'', ''x''))', 'plain manager transfers stock');
  end if;

  -- a failed posting never blocks the till: it is queued, then cleared once the cause is fixed
  perform pg_temp.act_as(v_owner); perform public.finance_set_setting('ledger_go_live', '2026-01-01');
  execute 'reset role';
  insert into public.orders (number, order_type, status, subtotal, total, created_by, location_id, created_at, completed_at) values ('T8-JAN', 'dine_in', 'completed', 9000, 9000, v_owner, v_loc, '2026-01-15 09:00+03', '2026-01-15 09:00+03') returning id into v_jan;
  perform pg_temp.act_as(v_owner); perform public.close_accounting_period((select id from finance.accounting_periods where name = '2026-01'));
  perform pg_temp.act_as(v_acc); v_j := public.finance_post_range('2026-01-01', '2026-01-31');
  assert (v_j->>'errors')::int = 1, 'closed period: the posting is queued, not raised';
  assert exists (select 1 from finance.posting_errors where source_type = 'pos_day' and source_id = v_loc || ':2026-01-15' and resolved_at is null), 'the error is on the queue';
  assert (select count(*) from public.orders where id = v_jan) = 1, 'the sale itself is untouched';
  perform pg_temp.act_as(v_owner); perform public.finance_reopen_period((select id from finance.accounting_periods where name = '2026-01'), 'Late till day');
  perform pg_temp.act_as(v_acc); v_j := public.finance_retry_postings(); assert (v_j->>'cleared')::int >= 1, 'retry clears it';
  assert not exists (select 1 from finance.posting_errors where source_type = 'pos_day' and source_id = v_loc || ':2026-01-15' and resolved_at is null), 'the queue is clear';
  raise notice 'Finance phase 8 checks: ALL PASSED';
end $t$;
rollback;
