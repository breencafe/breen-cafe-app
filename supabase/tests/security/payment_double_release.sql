-- A voucher cannot be paid twice and a mobile-money transaction ID cannot be reused, whatever code writes the rows.
-- Self-contained, rolled back. Safe for a STAGING project.
begin;
do $$
declare
  u uuid := '00000000-0000-0000-0000-0000000000d1';
  a uuid := '00000000-0000-0000-0000-0000000000d2';     -- approver (a different person from the preparer)
  loc bigint := (select id from public.locations order by id limit 1);
  v1 uuid; v2 uuid; v3 uuid; hit boolean;
begin
  insert into auth.users(id, email) values (u, 'payment-test@example.invalid'), (a, 'payment-approver@example.invalid');
  set local session_replication_role = replica;      -- fixtures only: skip audit/number triggers
  insert into finance.payment_vouchers(number, location_id, beneficiary, amount, method, status, prepared_by, approved_by)
    values ('PV-T1', loc, 'T', 1000, 'mtn_momo', 'executed', u, a) returning id into v1;
  insert into finance.payment_vouchers(number, location_id, beneficiary, amount, method, status, prepared_by, approved_by)
    values ('PV-T2', loc, 'T', 1000, 'mtn_momo', 'executed', u, a) returning id into v2;
  insert into finance.payment_vouchers(number, location_id, beneficiary, amount, method, status, prepared_by, approved_by)
    values ('PV-T3', loc, 'T', 1000, 'bank', 'executed', u, a) returning id into v3;
  set local session_replication_role = origin;

  insert into finance.payments(voucher_id, location_id, amount, method, transaction_reference, status, executed_by) values (v1, loc, 1000, 'mtn_momo', 'MP123', 'successful', u);

  -- 1. second successful payment for the same voucher
  hit := false;
  begin insert into finance.payments(voucher_id, location_id, amount, method, transaction_reference, status, executed_by) values (v1, loc, 1000, 'mtn_momo', 'MP999', 'successful', u);
  exception when unique_violation then hit := true; end;
  assert hit, 'a voucher must not accept a second successful payment';

  -- 2. a failed attempt before or after the success is fine (retries after failure are normal)
  insert into finance.payments(voucher_id, location_id, amount, method, transaction_reference, status, executed_by) values (v1, loc, 1000, 'mtn_momo', 'MP-FAIL', 'failed', u);

  -- 3. the same MoMo transaction ID on a different voucher, even with different case or spaces
  hit := false;
  begin insert into finance.payments(voucher_id, location_id, amount, method, transaction_reference, status, executed_by) values (v2, loc, 1000, 'mtn_momo', ' mp123 ', 'successful', u);
  exception when unique_violation then hit := true; end;
  assert hit, 'a mobile-money reference must not be reused';

  -- 4. the same reference on a different provider is a different transaction
  insert into finance.payments(voucher_id, location_id, amount, method, transaction_reference, status, executed_by) values (v2, loc, 1000, 'airtel_money', 'MP123', 'successful', u);

  -- 5. one bank transfer may settle several invoices, so bank references may repeat
  insert into finance.payments(voucher_id, location_id, amount, method, transaction_reference, status, executed_by) values (v3, loc, 1000, 'bank', 'TRF-1', 'successful', u);
  insert into finance.payments(voucher_id, location_id, amount, method, transaction_reference, status, executed_by)
    select v.id, loc, 1000, 'bank', 'TRF-1', 'reversed', u from finance.payment_vouchers v where v.number = 'PV-T3';   -- reversed rows never conflict
  raise notice 'payment_double_release: all checks passed';
end $$;
rollback;
