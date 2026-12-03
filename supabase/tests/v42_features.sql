-- v4.2 features: VAT report, recurring expenses, PO receipts feeding stock, push outbox, low stock, branch EOD.
-- Self-contained and rolled back at the end: safe to paste into the Supabase SQL editor of a STAGING project.
-- (Staging only: it creates a temporary owner profile, and fakes the "officer" check so the PO receipt can run.)
begin;

create or replace function finance._officer_at(p_loc bigint) returns boolean language sql as 'select true';   -- rolled back below

do $$
declare
  o uuid := '00000000-0000-0000-0000-0000000000f4';
  loc bigint := (select id from public.locations order by id limit 1);
  v_inv bigint; v_po uuid; v_item uuid; v_before numeric; v_after numeric; v_n int; r jsonb;
begin
  insert into auth.users(id, email) values (o, 'v42-test-owner@example.invalid');
  update public.profiles set role = 'owner', name = 'V42 test owner' where id = o;

  -- fixtures written as the table owner, without triggers
  set local session_replication_role = replica;
  insert into public.inventory(name, current) values ('V42 flour', 10) returning id into v_inv;
  insert into public.suppliers(name) values ('V42 supplier');
  insert into finance.requisitions(location_id, requester_id, purpose, status) values (loc, o, 'v42', 'approved');
  insert into finance.purchase_orders(requisition_id, supplier_id, location_id, status)
    select id, (select id from public.suppliers order by id desc limit 1), loc, 'issued' from finance.requisitions where purpose = 'v42' returning id into v_po;
  insert into finance.purchase_order_items(purchase_order_id, inventory_id, description, quantity, unit_price) values (v_po, v_inv, 'V42 flour', 5, 1000) returning id into v_item;
  insert into public.orders(number, order_type, status, subtotal, total, created_by, location_id, created_at) values
    ('V42-LATE',  'takeaway', 'completed', 1000, 1000, o, loc, ((public.cafe_today() - 3)::timestamp at time zone 'Africa/Kampala') - interval '1 second'),   -- 23:59:59 two days ago, local
    ('V42-EARLY', 'takeaway', 'completed', 2000, 2000, o, loc, ((public.cafe_today() - 3)::timestamp at time zone 'Africa/Kampala'));                          -- 00:00:00 three days ago, local
  insert into public.menu_items(name, category, price, track_stock, available, stock) values ('V42 samosa', 'Snacks', 1000, true, true, 2);
  set local session_replication_role = origin;

  perform set_config('request.jwt.claim.sub', o::text, true);
  execute 'set local role authenticated';

  -- 1. goods receipt adds to inventory, and rejected quantity does not
  execute 'reset role'; select current into v_before from public.inventory where id = v_inv; execute 'set local role authenticated';
  perform public.receive_goods(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_item, 'qty_received', 3, 'qty_rejected', 1)), 'DN-V42');
  execute 'reset role'; select current into v_after from public.inventory where id = v_inv; execute 'set local role authenticated';
  assert v_after = v_before + 3, 'goods receipt must add the delivered quantity to stock';

  -- 2. over-delivery is refused and stock is untouched
  begin
    perform public.receive_goods(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_item, 'qty_received', 9, 'qty_rejected', 0)), 'DN-V42b');
    assert false, 'over-delivery must be refused';
  exception when others then
    if sqlerrm like 'over-delivery must be refused' then raise; end if;
  end;
  execute 'reset role'; select current into v_after from public.inventory where id = v_inv; execute 'set local role authenticated';
  assert v_after = v_before + 3, 'a refused receipt must not change stock';

  -- 3. recurring expenses: save, run (catches up three missed months), run again does nothing
  perform public.finance_recurring_save(null, 'V42 rent', 'Rent', loc, 'Landlord', 500000, 'monthly', public.cafe_today() - 65, true);
  r := public.finance_run_recurring();
  assert (r->>'processed')::int = 3, format('expected 3 catch-up runs, got %s', r);
  r := public.finance_run_recurring();
  assert (r->>'processed')::int = 0, 'running twice must not record the same bill twice';
  assert jsonb_array_length(public.finance_recurring_runs(50)) = 3, 'three occurrences recorded';

  -- 4. VAT report answers with the configured rate and consistent arithmetic
  r := public.finance_vat_report(public.cafe_today() - 30, public.cafe_today(), null);
  assert (r->>'net_vat_payable')::numeric = round((r->>'output_vat')::numeric - (r->>'input_vat')::numeric, 2), 'net VAT = output - input';

  -- 4b. the owner can change the VAT rate, bad values are refused, and the report follows the new rate
  perform public.finance_set_setting('vat_rate_pct', '16.5');
  assert (public.finance_vat_report(public.cafe_today() - 30, public.cafe_today(), null)->>'vat_rate_pct')::numeric = 16.5, 'report uses the new VAT rate';
  begin
    perform public.finance_set_setting('vat_rate_pct', '150');
    assert false, 'a rate above 99.99 must be refused';
  exception when others then
    if sqlerrm like 'a rate above%' then raise; end if;
  end;

  -- 5. low stock and end-of-day comparison respond
  r := public.low_stock_items(null, 5);
  assert exists (select 1 from jsonb_array_elements(r) e where e->>'name' = 'V42 samosa'), 'low-stock item listed';
  v_n := jsonb_array_length(public.branch_eod_comparison(null));

  -- the two boundary orders fall on different cafe days (this is what the index-friendly date range must preserve)
  r := public.branch_eod_comparison(public.cafe_today() - 3);
  assert (select (e->>'sales_total')::numeric from jsonb_array_elements(r) e where (e->>'location_id')::bigint = loc) = 2000, 'order at 00:00:00 local belongs to that day only';
  r := public.branch_eod_comparison(public.cafe_today() - 4);
  assert (select (e->>'sales_total')::numeric from jsonb_array_elements(r) e where (e->>'location_id')::bigint = loc) = 1000, 'order at 23:59:59 local belongs to the previous day';

  execute 'reset role';
  assert v_n = (select count(*) from public.locations where active), 'one end-of-day row per active branch';

  -- 6. a crash report is pushed (when the owner has a registered phone) and the queue row is stamped
  insert into public.push_tokens(token, user_id, platform) values ('ExponentPushToken[v42testtoken000]', o, 'android');
  insert into public.app_errors(user_id, message, screen, platform, app_version) values (o, 'v42 test crash', 'pos', 'android', '4.2.0');
  assert exists (select 1 from finance.push_outbox where title like 'App Crash%' and user_id = o), 'crash alert queued for the owner';
  raise notice 'v42_features: all checks passed';
end $$;

rollback;
