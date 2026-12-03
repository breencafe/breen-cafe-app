-- Finance phase 5 checks: purchase orders, deliveries, three-way matching, duplicate invoices, vouchers and payments.
-- Run on STAGING after migrations 0013-0019. Rolled back at the end.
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
  v_owner uuid; v_off uuid := gen_random_uuid(); v_op uuid := gen_random_uuid(); v_acc uuid := gen_random_uuid(); v_plain uuid := gen_random_uuid();
  v_loc bigint; v_sup bigint; v_req uuid; v_item uuid; v_po uuid; v_poi uuid; v_inv uuid; v_bank uuid; v_v1 uuid; v_v2 uuid; v_n int; v_s text; v_m text;
begin
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  select id into v_loc from public.locations order by sort, id limit 1;
  insert into auth.users (id, email) values (v_off, 'off5@test.local'), (v_op, 'op5@test.local'), (v_acc, 'acc5@test.local'), (v_plain, 'plain5@test.local');
  update public.profiles set role = 'manager' where id in (v_off, v_op, v_plain);
  update public.profiles set role = 'accountant' where id = v_acc;
  insert into public.suppliers (name) values ('Test Mill Ltd') returning id into v_sup;

  perform pg_temp.act_as(v_owner);
  perform public.finance_grant_role(v_off, 'procurement_officer'); perform public.finance_grant_role(v_op, 'payment_operator');
  perform public.finance_set_branch_access(v_off, array[v_loc]); perform public.finance_set_branch_access(v_op, array[v_loc]); perform public.finance_set_branch_access(v_acc, array[v_loc]);

  -- an approved requisition: 10 x 3,000 = 30,000
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into finance.requisitions (location_id, requester_id, purpose, estimated_total) values (v_loc, v_plain, 'Flour', 30000) returning id into v_req;
  insert into finance.requisition_items (requisition_id, line_no, description, quantity, unit_price) values (v_req, 1, 'Flour 50kg', 10, 3000) returning id into v_item;
  update finance.requisitions set status = 'submitted' where id = v_req; update finance.requisitions set status = 'operations_review' where id = v_req;
  update finance.requisitions set status = 'accountant_verification' where id = v_req; update finance.requisitions set status = 'ceo_approval' where id = v_req;
  update finance.requisitions set status = 'approved' where id = v_req;
  insert into finance.bank_accounts (name, kind, location_id) values ('Test bank', 'bank', v_loc) returning id into v_bank;

  -- people without the right permission cannot buy, receive, register invoices or pay
  perform pg_temp.act_as(v_plain);
  perform pg_temp.must_fail('select public.create_purchase_order(''' || v_req || ''', ' || v_sup || ', ''[]''::jsonb)', 'plain manager creates PO');
  perform pg_temp.must_fail('select public.finance_po_list()', 'plain manager lists POs');
  perform pg_temp.act_as(v_acc);
  perform pg_temp.must_fail('select public.create_purchase_order(''' || v_req || ''', ' || v_sup || ', jsonb_build_array(jsonb_build_object(''requisition_item_id'', ''' || v_item || ''', ''quantity'', 1, ''unit_price'', 3000)))', 'accountant creates PO');

  -- purchase order: no over-ordering, no price beyond tolerance
  perform pg_temp.act_as(v_off);
  perform pg_temp.must_fail('select public.create_purchase_order(''' || v_req || ''', ' || v_sup || ', jsonb_build_array(jsonb_build_object(''requisition_item_id'', ''' || v_item || ''', ''quantity'', 11, ''unit_price'', 3000)))', 'order more than approved');
  perform pg_temp.must_fail('select public.create_purchase_order(''' || v_req || ''', ' || v_sup || ', jsonb_build_array(jsonb_build_object(''requisition_item_id'', ''' || v_item || ''', ''quantity'', 10, ''unit_price'', 3400)))', 'price beyond tolerance');
  v_po := public.create_purchase_order(v_req, v_sup, jsonb_build_array(jsonb_build_object('requisition_item_id', v_item, 'quantity', 10, 'unit_price', 3000)));
  select id into v_poi from finance.purchase_order_items where purchase_order_id = v_po;
  select status into v_s from finance.requisitions where id = v_req; assert v_s = 'procurement', 'requisition moves to procurement';
  perform pg_temp.must_fail('select public.receive_goods(''' || v_po || ''', jsonb_build_array(jsonb_build_object(''po_item_id'', ''' || v_poi || ''', ''qty_received'', 1)))', 'receive against a draft order');
  perform public.issue_purchase_order(v_po);

  -- partial delivery, then over-delivery refused
  perform public.receive_goods(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_poi, 'qty_received', 6)));
  select status into v_s from finance.purchase_orders where id = v_po; assert v_s = 'partially_received', 'part delivered';
  perform pg_temp.must_fail('select public.receive_goods(''' || v_po || ''', jsonb_build_array(jsonb_build_object(''po_item_id'', ''' || v_poi || ''', ''qty_received'', 5)))', 'over-delivery');

  -- invoice for the full 30,000 while only 6 of 10 are delivered: a discrepancy that blocks payment
  perform pg_temp.act_as(v_acc);
  v_inv := public.finance_register_invoice(jsonb_build_object('supplier_id', v_sup, 'purchase_order_id', v_po, 'invoice_number', 'INV-5', 'invoice_date', '2026-11-20', 'subtotal', 30000));
  select match_status into v_m from finance.supplier_invoices where id = v_inv; assert v_m = 'discrepancy', 'billed more than delivered';
  perform pg_temp.must_fail('select public.verify_supplier_invoice(''' || v_inv || ''', ''verify'', '''')', 'verify a discrepancy');
  perform pg_temp.must_fail('select public.finance_register_invoice(jsonb_build_object(''supplier_id'', ' || v_sup || ', ''purchase_order_id'', ''' || v_po || ''', ''invoice_number'', '' inv-5 '', ''invoice_date'', ''2026-11-21'', ''subtotal'', 100))', 'duplicate invoice number');
  perform pg_temp.must_fail('select public.create_payment_voucher(jsonb_build_object(''supplier_invoice_id'', ''' || v_inv || ''', ''method'', ''bank'', ''bank_account_id'', ''' || v_bank || '''))', 'voucher on an unverified invoice');

  -- the rest is delivered: the invoice re-matches by itself
  perform pg_temp.act_as(v_off);
  perform public.receive_goods(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_poi, 'qty_received', 4)));
  select match_status into v_m from finance.supplier_invoices where id = v_inv; assert v_m = 'matched', 'matched once fully delivered';
  select status into v_s from finance.requisitions where id = v_req; assert v_s = 'goods_received', 'requisition: goods received';
  perform pg_temp.act_as(v_acc);
  perform public.verify_supplier_invoice(v_inv, 'verify', 'Checked against the delivery note');
  select status into v_s from finance.requisitions where id = v_req; assert v_s = 'invoice_verified', 'requisition: invoice verified';

  -- vouchers: the accountant prepares, the CEO approves, a payment operator records. Nobody can skip a step.
  v_v1 := public.create_payment_voucher(jsonb_build_object('supplier_invoice_id', v_inv, 'amount', 10000, 'method', 'bank', 'bank_account_id', v_bank));
  perform pg_temp.must_fail('select public.create_payment_voucher(jsonb_build_object(''supplier_invoice_id'', ''' || v_inv || ''', ''amount'', 25000, ''method'', ''bank'', ''bank_account_id'', ''' || v_bank || '''))', 'voucher more than is left');
  perform pg_temp.must_fail('select public.approve_payment(''' || v_v1 || ''', ''approve'', '''')', 'accountant approves payment');
  perform pg_temp.must_fail('select public.record_payment(jsonb_build_object(''voucher_id'', ''' || v_v1 || ''', ''transaction_reference'', ''X''))', 'record before approval / by accountant');
  perform pg_temp.act_as(v_owner);
  perform public.approve_payment(v_v1, 'approve', '');
  perform pg_temp.act_as(v_acc);
  perform pg_temp.must_fail('select public.record_payment(jsonb_build_object(''voucher_id'', ''' || v_v1 || ''', ''transaction_reference'', ''X''))', 'accountant records payment');
  perform pg_temp.act_as(v_op);
  perform pg_temp.must_fail('select public.record_payment(jsonb_build_object(''voucher_id'', ''' || v_v1 || ''', ''transaction_reference'', ''REF1''))', 'payment without evidence');
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into finance.documents (entity, entity_id, location_id, file_name, storage_path, mime_type, uploaded_by) values ('payment_voucher', v_v1, v_loc, 'slip.pdf', v_loc || '/payment_voucher/x-slip.pdf', 'application/pdf', v_acc);
  perform pg_temp.act_as(v_op);
  perform pg_temp.must_fail('select public.record_payment(jsonb_build_object(''voucher_id'', ''' || v_v1 || ''', ''transaction_reference'', ''''))', 'bank payment without reference');
  perform public.record_payment(jsonb_build_object('voucher_id', v_v1, 'transaction_reference', 'REF1'));
  select status, paid_amount::text into v_s, v_m from finance.supplier_invoices where id = v_inv;
  assert v_s = 'partially_paid' and v_m::numeric = 10000, 'part payment recorded';
  perform pg_temp.must_fail('select public.record_payment(jsonb_build_object(''voucher_id'', ''' || v_v1 || ''', ''transaction_reference'', ''REF2''))', 'pay the same voucher twice');

  -- the balance: second voucher, paid in full, completes the requisition
  perform pg_temp.act_as(v_acc);
  v_v2 := public.create_payment_voucher(jsonb_build_object('supplier_invoice_id', v_inv, 'method', 'bank', 'bank_account_id', v_bank));
  assert (select amount from finance.payment_vouchers where id = v_v2) = 20000, 'voucher defaults to the balance';
  perform pg_temp.act_as(v_owner); perform public.approve_payment(v_v2, 'approve', '');
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into finance.documents (entity, entity_id, location_id, file_name, storage_path, mime_type, uploaded_by) values ('payment_voucher', v_v2, v_loc, 'slip2.pdf', v_loc || '/payment_voucher/y-slip.pdf', 'application/pdf', v_acc);
  perform pg_temp.act_as(v_op); perform public.record_payment(jsonb_build_object('voucher_id', v_v2, 'transaction_reference', 'REF2'));
  select status into v_s from finance.supplier_invoices where id = v_inv; assert v_s = 'paid', 'invoice paid';
  select status into v_s from finance.requisitions where id = v_req; assert v_s = 'completed', 'requisition completed';
  select count(*) into v_n from finance.audit_logs where entity in ('payments', 'payment_vouchers', 'purchase_orders') and record_id <> ''; assert v_n >= 4, 'payments and orders are audited';

  -- people without a finance role cannot read the documents register
  perform pg_temp.act_as(v_plain);
  perform pg_temp.must_fail('select public.finance_documents(''payment_voucher'', ''' || v_v1 || ''')', 'plain manager reads documents');
  raise notice 'Finance phase 5 checks: ALL PASSED';
end $t$;
rollback;
