-- Breen Cafe V4.2.6 · database-level backstops for payment release.
-- record_payment already locks the voucher, checks it is "approved" and flips it to "executed", and
-- create_payment_voucher reserves the unpaid balance, so the application path cannot pay twice. These constraints make
-- the same promise hold for any other writer (a future function, a SQL fix-up, a retry that slips through):
--   * a voucher can have at most one successful payment;
--   * a mobile-money transaction reference can be used by only one successful payment per provider (a pasted-twice
--     MTN/Airtel transaction ID is an error or a fraud, never two real payments).
-- Bank and card references are NOT made unique: one transfer legitimately settles several invoices.
-- If your data already breaks either rule, this migration stops and lists the rows; fix them (usually by marking the
-- mistaken payment 'reversed') and run it again. It never changes data itself.

do $$
declare v_dup text;
begin
  select string_agg(format('voucher %s has %s successful payments', voucher_id, n), '; ') into v_dup
  from (select voucher_id, count(*) n from finance.payments where status = 'successful' group by voucher_id having count(*) > 1) d;
  if v_dup is not null then raise exception 'Resolve duplicate payments first: %', v_dup; end if;

  select string_agg(format('%s reference "%s" used %s times', method, ref, n), '; ') into v_dup
  from (select method, lower(trim(transaction_reference)) ref, count(*) n from finance.payments
        where status = 'successful' and method in ('mtn_momo', 'airtel_money') and trim(transaction_reference) <> ''
        group by 1, 2 having count(*) > 1) d;
  if v_dup is not null then raise exception 'Resolve reused mobile-money references first: %', v_dup; end if;
end $$;

create unique index if not exists payments_one_success_per_voucher
  on finance.payments (voucher_id) where status = 'successful';

create unique index if not exists payments_momo_reference_unique
  on finance.payments (method, lower(trim(transaction_reference)))
  where status = 'successful' and method in ('mtn_momo', 'airtel_money') and trim(transaction_reference) <> '';
