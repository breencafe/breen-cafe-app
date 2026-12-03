-- Breen Cafe · Finance · bank accounts, payment vouchers, CEO payment approval, payment recording, supporting documents.
-- Run after 0018.  A payment is never marked successful by a button press: it needs an authorised payment operator,
-- a CEO-approved voucher, a transaction reference (except cash) and attached evidence.

-- requisition, procurement and payment people get a limited Finance tab (their own screens only)
create or replace function public.finance_me() returns jsonb
language sql stable security definer set search_path = public, finance as $$
  select jsonb_build_object(
    'allowed', finance.is_finance_user(),
    'limited', (not finance.is_finance_user()) and (finance.has_grant('requester') or finance.has_grant('operations_reviewer')
                or finance.has_grant('procurement_officer') or finance.has_grant('payment_operator')),
    'role', public.my_role(),
    'is_ceo', finance.is_owner(),
    'grants', coalesce((select jsonb_agg(role) from finance.user_roles where user_id = auth.uid() and revoked_at is null), '[]'),
    'branches', case when finance.is_owner() then (select coalesce(jsonb_agg(id), '[]') from public.locations where active)
                     else coalesce((select jsonb_agg(location_id) from finance.user_branch_access where user_id = auth.uid()), '[]') end)
$$;

create function finance._can_pay(p_loc bigint) returns boolean language sql stable security definer set search_path = public, finance as $$
  select finance.can_read(p_loc) or (finance.has_grant('payment_operator') and finance.can_access_branch(p_loc)) $$;
create function finance._operator_at(p_loc bigint) returns boolean language sql stable security definer set search_path = public, finance as $$
  select finance.has_grant('payment_operator') and finance.can_access_branch(p_loc) $$;

/* ---------- bank, cash and mobile money accounts ---------- */
create function public.finance_save_bank_account(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_loc bigint := nullif(p->>'location_id', '')::bigint; v_kind text := p->>'kind'; v_name text := trim(coalesce(p->>'name', '')); v_acc uuid;
begin
  if v_id is not null then select location_id into v_loc from finance.bank_accounts where id = v_id; end if;
  if v_loc is null then raise exception 'Choose a branch'; end if;
  if not (finance.is_owner() or finance._accountant_at(v_loc)) then raise exception 'Only the Accountant or the Owner can manage payment accounts'; end if;
  if v_name = '' then raise exception 'Name the account'; end if;
  if v_kind not in ('bank', 'cash', 'mobile_money') then raise exception 'Choose cash, bank or mobile money'; end if;
  -- default ledger account for the kind (the accountant can re-point it later)
  select id into v_acc from finance.chart_of_accounts where system_key = case v_kind when 'cash' then 'cash' when 'bank' then 'bank'
    when 'mobile_money' then case when lower(v_name) like '%airtel%' then 'airtel_clearing' else 'mtn_clearing' end end;
  if v_id is null then
    if exists (select 1 from finance.bank_accounts where location_id = v_loc and name = v_name) then raise exception 'This branch already has an account called %', v_name; end if;
    insert into finance.bank_accounts (name, kind, location_id, account_id, account_number) values (v_name, v_kind, v_loc, v_acc, coalesce(p->>'account_number', '')) returning id into v_id;
  else
    update finance.bank_accounts set name = v_name, kind = v_kind, account_number = coalesce(p->>'account_number', account_number), active = coalesce((p->>'active')::boolean, active) where id = v_id;
  end if;
  return v_id;
end $$;

create function public.finance_bank_accounts(p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  if not (finance.is_finance_user() or finance.has_grant('payment_operator')) then raise exception 'Not authorised'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'kind', b.kind, 'location_id', b.location_id, 'location_name', l.name,
           'account_number', b.account_number, 'active', b.active) order by l.name, b.name)
      from finance.bank_accounts b join public.locations l on l.id = b.location_id
     where finance._can_pay(b.location_id) and (p_location is null or b.location_id = p_location) and (b.active or finance.is_finance_user())), '[]'::jsonb);
end $$;

/* ---------- payment vouchers ---------- */
create function public.create_payment_voucher(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare inv finance.supplier_invoices%rowtype; s public.suppliers%rowtype; ba finance.bank_accounts%rowtype; m finance.payment_methods%rowtype;
        v_amt numeric; v_reserved numeric; v_id uuid; v_num text;
begin
  select * into inv from finance.supplier_invoices where id = nullif(p->>'supplier_invoice_id', '')::uuid for update;
  if not found then raise exception 'Choose an invoice to pay'; end if;
  if not finance._accountant_at(inv.location_id) then raise exception 'Only the Accountant can prepare payment vouchers for this branch'; end if;
  if inv.status not in ('verified', 'partially_paid') then raise exception 'The invoice must be verified before it can be paid (it is %)', replace(inv.status, '_', ' '); end if;
  if inv.match_status not in ('matched', 'resolved') then raise exception 'Payment is blocked: the invoice has an unresolved difference with its order or delivery'; end if;
  select * into m from finance.payment_methods where code = p->>'method' and active;
  if not found then raise exception 'Choose a payment method'; end if;
  select * into ba from finance.bank_accounts where id = nullif(p->>'bank_account_id', '')::uuid and active and location_id = inv.location_id;
  if not found then raise exception 'Choose the account the money will leave from (it must belong to this branch)'; end if;
  if not ((m.code = 'cash' and ba.kind = 'cash') or (m.code in ('bank', 'card') and ba.kind = 'bank') or (m.code in ('mtn_momo', 'airtel_money') and ba.kind = 'mobile_money') or m.code = 'other') then
    raise exception 'The payment source does not fit the payment method'; end if;
  v_amt := coalesce((p->>'amount')::numeric, inv.total - inv.paid_amount);
  select coalesce(sum(amount), 0) into v_reserved from finance.payment_vouchers where supplier_invoice_id = inv.id and status in ('pending_approval', 'approved');
  if v_amt <= 0 or v_amt > inv.total - inv.paid_amount - v_reserved then
    raise exception 'The amount is more than is still unpaid and not already in another voucher (UGX %)', to_char(inv.total - inv.paid_amount - v_reserved, 'FM999,999,999,990'); end if;
  select * into s from public.suppliers where id = inv.supplier_id;
  insert into finance.payment_vouchers (location_id, supplier_id, supplier_invoice_id, beneficiary, amount, method, bank_account_id, status, prepared_by)
  values (inv.location_id, inv.supplier_id, inv.id, coalesce(nullif(trim(p->>'beneficiary'), ''), s.name), v_amt, m.code, ba.id, 'pending_approval', auth.uid()) returning id, number into v_id, v_num;
  perform finance._notify(finance._owners(), 'Payment release needs approval', v_num || ': ' || s.name || ', UGX ' || to_char(v_amt, 'FM999,999,999,990'), 'payment_voucher', v_id, inv.location_id);
  return v_id;
end $$;

create function public.finance_cancel_voucher(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, finance as $$
declare v finance.payment_vouchers%rowtype;
begin
  select * into v from finance.payment_vouchers where id = p_id for update;
  if not found or not finance._accountant_at(v.location_id) then raise exception 'Voucher not found'; end if;
  if v.status not in ('pending_approval', 'approved') then raise exception 'A voucher that is % cannot be cancelled', replace(v.status, '_', ' '); end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required'; end if;
  update finance.payment_vouchers set status = 'cancelled' where id = p_id;
  insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('payment_voucher', p_id, v.location_id, 'accountant', 'cancel', auth.uid(), trim(p_reason));
end $$;

create function public.approve_payment(p_id uuid, p_action text, p_comments text default '') returns void
language plpgsql security definer set search_path = public, finance as $$
declare v finance.payment_vouchers%rowtype; v_c text := trim(coalesce(p_comments, ''));
begin
  perform finance.require_owner();
  select * into v from finance.payment_vouchers where id = p_id for update;
  if not found then raise exception 'Voucher not found'; end if;
  if v.status <> 'pending_approval' then raise exception 'This voucher is % and cannot be decided now', replace(v.status, '_', ' '); end if;
  if v.prepared_by = auth.uid() then raise exception 'You cannot approve a payment you prepared'; end if;
  if p_action not in ('approve', 'reject') then raise exception 'Unknown action'; end if;
  if p_action = 'reject' and v_c = '' then raise exception 'A comment is required to reject a payment'; end if;
  if p_action = 'approve' then
    update finance.payment_vouchers set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_id;
    perform finance._notify(finance._grantees('payment_operator', v.location_id), 'Payment approved', v.number || ' is ready to be paid', 'payment_voucher', p_id, v.location_id);
  else
    update finance.payment_vouchers set status = 'rejected' where id = p_id;
  end if;
  insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('payment_voucher', p_id, v.location_id, 'ceo', p_action, auth.uid(), v_c);
  perform finance._notify(array[v.prepared_by], case p_action when 'approve' then 'Payment approved' else 'Payment rejected' end, v.number || case when v_c = '' then '' else ': ' || v_c end, 'payment_voucher', p_id, v.location_id);
end $$;

-- Manual recording of a payment made outside the app. Never automatic.
create function public.record_payment(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v finance.payment_vouchers%rowtype; m finance.payment_methods%rowtype; v_uid uuid := auth.uid(); v_out text := coalesce(p->>'outcome', 'successful');
        v_ref text := trim(coalesce(p->>'transaction_reference', '')); v_note text := trim(coalesce(p->>'note', ''));
        v_date date := coalesce(nullif(p->>'payment_date', '')::date, public.cafe_today()); v_pid uuid; v_req uuid;
begin
  select * into v from finance.payment_vouchers where id = nullif(p->>'voucher_id', '')::uuid for update;
  if not found then raise exception 'Voucher not found'; end if;
  if not finance._operator_at(v.location_id) then raise exception 'Only an authorised payment operator can record a payment'; end if;
  if v.status <> 'approved' then raise exception 'This voucher is not approved for payment (it is %)', replace(v.status, '_', ' '); end if;
  if v_uid in (v.prepared_by, v.approved_by) then raise exception 'The person who prepared or approved a payment cannot be the one who executes it'; end if;
  if v_out not in ('successful', 'failed') then raise exception 'Choose successful or failed'; end if;
  select * into m from finance.payment_methods where code = v.method;

  if v_out = 'successful' then
    if m.requires_reference and v_ref = '' then raise exception 'Enter the transaction reference (%)', m.label; end if;
    if coalesce((select value from finance.settings where key = 'payment_evidence_required'), 'true') <> 'false'
       and not exists (select 1 from finance.documents where entity = 'payment_voucher' and entity_id = v.id) then
      raise exception 'Attach the supporting evidence first (receipt, bank slip or mobile money message)'; end if;
    insert into finance.payments (voucher_id, location_id, amount, payment_date, method, bank_account_id, transaction_reference, status, executed_by)
    values (v.id, v.location_id, v.amount, v_date, v.method, v.bank_account_id, v_ref, 'successful', v_uid) returning id into v_pid;
    update finance.payment_vouchers set status = 'executed' where id = v.id;
    if v.supplier_invoice_id is not null then
      insert into finance.payment_allocations (payment_id, supplier_invoice_id, amount) values (v_pid, v.supplier_invoice_id, v.amount);
      update finance.supplier_invoices set paid_amount = paid_amount + v.amount, status = case when paid_amount + v.amount >= total then 'paid' else 'partially_paid' end where id = v.supplier_invoice_id;
      select po.requisition_id into v_req from finance.supplier_invoices i join finance.purchase_orders po on po.id = i.purchase_order_id where i.id = v.supplier_invoice_id;
      if v_req is not null then perform finance._progress_requisition(v_req); end if;
    end if;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('payment_voucher', v.id, v.location_id, 'payment', 'release', v_uid, v_ref);
    perform finance._notify(array[v.prepared_by], 'Payment executed', v.number || ' paid, ref ' || coalesce(nullif(v_ref, ''), 'cash'), 'payment_voucher', v.id, v.location_id);
  else
    if v_note = '' then raise exception 'Say why the payment failed'; end if;
    insert into finance.payments (voucher_id, location_id, amount, payment_date, method, bank_account_id, transaction_reference, status, executed_by)
    values (v.id, v.location_id, v.amount, v_date, v.method, v.bank_account_id, v_ref, 'failed', v_uid) returning id into v_pid;
    update finance.payment_vouchers set status = 'failed' where id = v.id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('payment_voucher', v.id, v.location_id, 'payment', 'reject', v_uid, v_note);
    perform finance._notify(array[v.prepared_by], 'Payment failed', v.number || ': ' || v_note, 'payment_voucher', v.id, v.location_id);
  end if;
  return v_pid;
end $$;

/* ---------- supporting documents (files live in Storage; this table is the register) ---------- */
create function finance._doc_loc(p_entity text, p_id uuid) returns bigint language sql stable security definer set search_path = finance as $$
  select case p_entity
    when 'requisition' then (select location_id from finance.requisitions where id = p_id)
    when 'supplier_invoice' then (select location_id from finance.supplier_invoices where id = p_id)
    when 'payment_voucher' then (select location_id from finance.payment_vouchers where id = p_id)
    when 'goods_received' then (select location_id from finance.goods_received where id = p_id) end $$;
create function finance._can_doc(p_loc bigint) returns boolean language sql stable security definer set search_path = public, finance as $$
  select finance.can_read(p_loc) or (finance.can_access_branch(p_loc) and (finance.has_grant('requester') or finance.has_grant('operations_reviewer')
         or finance.has_grant('procurement_officer') or finance.has_grant('payment_operator'))) $$;

create function public.finance_register_document(p_entity text, p_entity_id uuid, p_path text, p_name text, p_mime text) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_loc bigint := finance._doc_loc(p_entity, p_entity_id); v_ok boolean; v_id uuid;
begin
  if v_loc is null then raise exception 'Record not found'; end if;
  v_ok := case p_entity
    when 'requisition' then finance.can_read(v_loc) or (finance.has_grant('requester') and finance.can_access_branch(v_loc)
                            and exists (select 1 from finance.requisitions where id = p_entity_id and requester_id = auth.uid()))
    when 'supplier_invoice' then finance._accountant_at(v_loc) or finance.is_owner()
    when 'payment_voucher' then finance._accountant_at(v_loc) or finance._operator_at(v_loc)
    when 'goods_received' then finance._officer_at(v_loc) or finance._accountant_at(v_loc) else false end;
  if not v_ok then raise exception 'You are not authorised to attach files here'; end if;
  if p_path not like v_loc::text || '/%' then raise exception 'The file is stored under the wrong branch'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'The file has no name'; end if;
  if p_mime not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then raise exception 'Only PDF, JPG, PNG or WebP files can be attached'; end if;
  insert into finance.documents (entity, entity_id, location_id, file_name, storage_path, mime_type, uploaded_by)
  values (p_entity, p_entity_id, v_loc, trim(p_name), p_path, p_mime, auth.uid()) returning id into v_id;
  if p_entity = 'supplier_invoice' then
    perform finance._notify(finance._accountants(v_loc), 'Invoice document uploaded', trim(p_name), 'supplier_invoice', p_entity_id, v_loc);
  end if;
  return v_id;
end $$;

create function public.finance_documents(p_entity text, p_entity_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare v_loc bigint := finance._doc_loc(p_entity, p_entity_id);
begin
  if v_loc is null or not finance._can_doc(v_loc) then raise exception 'Record not found'; end if;
  if p_entity = 'requisition' and not finance.can_read(v_loc)
     and not exists (select 1 from finance.requisitions where id = p_entity_id and requester_id = auth.uid()) then raise exception 'Record not found'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'file_name', d.file_name, 'storage_path', d.storage_path, 'mime_type', d.mime_type, 'uploaded_at', d.uploaded_at,
           'uploaded_by', (select name from public.profiles where id = d.uploaded_by)) order by d.uploaded_at)
      from finance.documents d where d.entity = p_entity and d.entity_id = p_entity_id), '[]'::jsonb);
end $$;

-- private bucket; files are filed under {branch id}/{record type}/..., and only people with a finance role for that branch can read or write them
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('finance-docs', 'finance-docs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']) on conflict (id) do nothing;
create policy finance_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'finance-docs' and finance._can_doc(((storage.foldername(name))[1])::bigint));
create policy finance_docs_select on storage.objects for select to authenticated
  using (bucket_id = 'finance-docs' and finance._can_doc(((storage.foldername(name))[1])::bigint));

/* ---------- voucher reads ---------- */
create function public.finance_voucher_list(p_statuses text[] default null, p_location bigint default null, p_search text default null, p_limit integer default 20, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  if not (finance.is_finance_user() or finance.has_grant('payment_operator')) then raise exception 'Not authorised'; end if;
  return (select jsonb_build_object('total', coalesce(max(x.total), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total' order by x.created_at desc), '[]'::jsonb)) from (
    select v.id, v.number, v.status, v.amount, v.method, v.beneficiary, v.location_id, l.name as location_name, s.name as supplier, i.invoice_number, v.created_at,
           (select name from public.profiles where id = v.prepared_by) as prepared_by_name, count(*) over () as total
      from finance.payment_vouchers v join public.locations l on l.id = v.location_id left join public.suppliers s on s.id = v.supplier_id left join finance.supplier_invoices i on i.id = v.supplier_invoice_id
     where finance._can_pay(v.location_id) and (finance.can_read(v.location_id) or v.status in ('approved', 'executed', 'failed'))
       and (p_statuses is null or v.status = any (p_statuses)) and (p_location is null or v.location_id = p_location)
       and (coalesce(p_search, '') = '' or strpos(lower(v.number || ' ' || v.beneficiary || ' ' || coalesce(i.invoice_number, '')), lower(p_search)) > 0)
     order by v.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x);
end $$;

create function public.finance_voucher_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare v finance.payment_vouchers%rowtype;
begin
  select * into v from finance.payment_vouchers where id = p_id;
  if not found or not finance._can_pay(v.location_id) or not (finance.can_read(v.location_id) or v.status in ('approved', 'executed', 'failed')) then raise exception 'Voucher not found'; end if;
  return to_jsonb(v) || jsonb_build_object(
    'location_name', (select name from public.locations where id = v.location_id), 'supplier', (select name from public.suppliers where id = v.supplier_id),
    'prepared_by_name', (select name from public.profiles where id = v.prepared_by), 'approved_by_name', (select name from public.profiles where id = v.approved_by),
    'method_label', (select label from finance.payment_methods where code = v.method),
    'account', (select jsonb_build_object('id', b.id, 'name', b.name, 'kind', b.kind) from finance.bank_accounts b where b.id = v.bank_account_id),
    'invoice', (select jsonb_build_object('id', i.id, 'invoice_number', i.invoice_number, 'total', i.total, 'paid_amount', i.paid_amount, 'due_date', i.due_date, 'status', i.status)
                  from finance.supplier_invoices i where i.id = v.supplier_invoice_id and finance.can_read(i.location_id)),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'amount', p.amount, 'status', p.status, 'payment_date', p.payment_date, 'transaction_reference', p.transaction_reference,
                  'executed_by', (select name from public.profiles where id = p.executed_by)) order by p.created_at) from finance.payments p where p.voucher_id = v.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'step', a.step, 'action', a.action, 'comments', a.comments, 'created_at', a.created_at, 'actor', pr.name) order by a.created_at)
                from finance.approvals a left join public.profiles pr on pr.id = a.actor_id where a.entity = 'payment_voucher' and a.entity_id = v.id), '[]'::jsonb));
end $$;

/* ---------- execute privileges ---------- */
revoke execute on all functions in schema finance from public, anon;
grant execute on all functions in schema finance to authenticated;
revoke execute on function finance._owners(), finance._accountants(bigint), finance._grantees(text, bigint), finance._notify(uuid[], text, text, text, uuid, bigint),
  finance._budget_pos(uuid, uuid), finance._budget_exceeded(uuid), finance.next_number(text), finance._progress_requisition(uuid), finance._match_invoice(uuid) from authenticated;
do $g$ declare f text; begin
  foreach f in array array[
    'finance_me()', 'finance_save_bank_account(jsonb)', 'finance_bank_accounts(bigint)', 'create_payment_voucher(jsonb)', 'finance_cancel_voucher(uuid, text)',
    'approve_payment(uuid, text, text)', 'record_payment(jsonb)', 'finance_register_document(text, uuid, text, text, text)', 'finance_documents(text, uuid)',
    'finance_voucher_list(text[], bigint, text, integer, integer)', 'finance_voucher_get(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $g$;
