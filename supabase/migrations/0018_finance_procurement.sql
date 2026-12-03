-- Breen Cafe · Finance · procurement: suppliers, quotations, purchase orders, goods received, supplier invoices and three-way matching.
-- Run after 0017.  Every function checks who is calling, their branch and the record's status.

insert into finance.settings (key, value) values
  ('po_price_tolerance_pct', '10'),        -- purchase orders may exceed the approved amount by this much; beyond it the request must be revised and re-approved
  ('match_tolerance_ugx', '1000'),         -- invoice / delivery / order differences up to this many shillings are ignored
  ('payment_evidence_required', 'true')    -- a payment cannot be recorded as successful without an attached receipt, slip or message
on conflict (key) do nothing;

create or replace function public.finance_set_setting(p_key text, p_value text) returns void
language plpgsql security definer set search_path = public, finance as $$
begin
  perform finance.require_owner();
  if p_key = 'operations_review_required' and p_value in ('true', 'false') then null;
  elsif p_key = 'budget_control' and p_value in ('flag', 'off') then null;
  elsif p_key = 'vat_rate_pct' and p_value ~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' then null;
  elsif p_key = 'po_price_tolerance_pct' and p_value ~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' and p_value::numeric <= 100 then null;
  elsif p_key = 'match_tolerance_ugx' and p_value ~ '^[0-9]{1,7}$' then null;
  elsif p_key = 'payment_evidence_required' and p_value in ('true', 'false') then null;
  else raise exception 'That setting cannot be changed here'; end if;
  update finance.settings set value = p_value, updated_at = now() where key = p_key;
end $$;

-- approvals now also record invoice decisions
alter table finance.approvals drop constraint if exists approvals_entity_check;
alter table finance.approvals add constraint approvals_entity_check check (entity in ('requisition', 'payment_voucher', 'budget_exception', 'supplier_invoice'));
alter table finance.approvals drop constraint if exists approvals_action_check;
alter table finance.approvals add constraint approvals_action_check
  check (action in ('submit', 'review', 'verify', 'approve', 'reject', 'return', 'hold', 'cancel', 'release', 'resolve', 'dispute'));

-- supplier changes are part of the audit trail
create trigger audit_suppliers after insert or update or delete on public.suppliers for each row execute function finance._audit_row();

/* ---------- helpers ---------- */
create function finance._can_proc(p_loc bigint) returns boolean language sql stable security definer set search_path = public, finance as $$
  select finance.can_read(p_loc) or (finance.has_grant('procurement_officer') and finance.can_access_branch(p_loc)) $$;
create function finance._officer_at(p_loc bigint) returns boolean language sql stable security definer set search_path = public, finance as $$
  select finance.has_grant('procurement_officer') and finance.can_access_branch(p_loc) $$;
create function finance._accountant_at(p_loc bigint) returns boolean language sql stable security definer set search_path = public, finance as $$
  select finance.is_accountant() and finance.can_access_branch(p_loc) $$;

-- Moves a requisition along goods received, invoice verified, payment and completed as the evidence arrives.
create function finance._progress_requisition(p_req uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype; v_has_po boolean; v_open_po boolean; v_unordered boolean;
begin
  select * into r from finance.requisitions where id = p_req for update;
  if not found then return; end if;
  v_has_po := exists (select 1 from finance.purchase_orders where requisition_id = p_req and status <> 'cancelled');
  v_open_po := exists (select 1 from finance.purchase_orders where requisition_id = p_req and status in ('draft', 'issued', 'partially_received'));
  v_unordered := exists (select 1 from finance.requisition_items i where i.requisition_id = p_req and i.quantity > coalesce(
    (select sum(poi.quantity) from finance.purchase_order_items poi join finance.purchase_orders po on po.id = poi.purchase_order_id
      where poi.requisition_item_id = i.id and po.status <> 'cancelled'), 0));
  if r.status = 'procurement' and v_has_po and not v_open_po and not v_unordered then
    update finance.requisitions set status = 'goods_received' where id = p_req; r.status := 'goods_received'; end if;
  if r.status = 'goods_received' and exists (select 1 from finance.supplier_invoices i join finance.purchase_orders po on po.id = i.purchase_order_id
        where po.requisition_id = p_req and i.status in ('verified', 'partially_paid', 'paid')) then
    update finance.requisitions set status = 'invoice_verified' where id = p_req; r.status := 'invoice_verified'; end if;
  if r.status = 'invoice_verified' and exists (select 1 from finance.supplier_invoices i join finance.purchase_orders po on po.id = i.purchase_order_id
        where po.requisition_id = p_req and i.paid_amount > 0) then
    update finance.requisitions set status = 'payment' where id = p_req; r.status := 'payment'; end if;
  if r.status = 'payment' and not v_open_po and not v_unordered
     and not exists (select 1 from finance.supplier_invoices i join finance.purchase_orders po on po.id = i.purchase_order_id
                      where po.requisition_id = p_req and i.status <> 'cancelled' and i.paid_amount < i.total)
     and exists (select 1 from finance.supplier_invoices i join finance.purchase_orders po on po.id = i.purchase_order_id where po.requisition_id = p_req and i.status = 'paid') then
    update finance.requisitions set status = 'completed' where id = p_req; end if;
end $$;

/* ---------- suppliers ---------- */
create function public.finance_save_supplier(p jsonb) returns bigint
language plpgsql security definer set search_path = public, finance as $$
declare v_id bigint := nullif(p->>'id', '')::bigint;
begin
  if not (finance.is_owner() or finance.is_accountant() or finance.has_grant('procurement_officer')) then raise exception 'You are not authorised to manage suppliers'; end if;
  if length(trim(coalesce(p->>'name', ''))) = 0 then raise exception 'Supplier name is required'; end if;
  if v_id is null then
    insert into public.suppliers (name, phone, notes, email, address, tin, bank_name, bank_account, payment_terms_days, vat_registered, active)
    values (trim(p->>'name'), coalesce(p->>'phone', ''), coalesce(p->>'notes', ''), coalesce(p->>'email', ''), coalesce(p->>'address', ''), coalesce(p->>'tin', ''),
            coalesce(p->>'bank_name', ''), coalesce(p->>'bank_account', ''), coalesce((p->>'payment_terms_days')::int, 30),
            coalesce((p->>'vat_registered')::boolean, false), coalesce((p->>'active')::boolean, true)) returning id into v_id;
  else
    update public.suppliers set name = trim(p->>'name'), phone = coalesce(p->>'phone', phone), notes = coalesce(p->>'notes', notes), email = coalesce(p->>'email', email),
      address = coalesce(p->>'address', address), tin = coalesce(p->>'tin', tin), bank_name = coalesce(p->>'bank_name', bank_name),
      bank_account = coalesce(p->>'bank_account', bank_account), payment_terms_days = coalesce((p->>'payment_terms_days')::int, payment_terms_days),
      vat_registered = coalesce((p->>'vat_registered')::boolean, vat_registered), active = coalesce((p->>'active')::boolean, active) where id = v_id;
    if not found then raise exception 'Supplier not found'; end if;
  end if;
  return v_id;
end $$;

create function public.finance_supplier_list(p_search text default null, p_active boolean default null, p_limit integer default 30, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare v_fin boolean; v_locs bigint[];
begin
  if not (finance.is_finance_user() or finance.has_grant('procurement_officer')) then raise exception 'Not authorised'; end if;
  v_fin := finance.is_finance_user();
  select coalesce(array_agg(l.id), '{}') into v_locs from public.locations l where finance.can_access_branch(l.id);
  return (select jsonb_build_object('total', coalesce(max(x.total), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total' order by x.name), '[]'::jsonb)) from (
    select s.id, s.name, s.phone, s.email, s.address, s.tin, case when v_fin then s.bank_name else '' end as bank_name,
           case when v_fin then s.bank_account else '' end as bank_account, s.payment_terms_days, s.vat_registered, s.active, s.notes,
           case when v_fin then coalesce((select sum(i.total - i.paid_amount) from finance.supplier_invoices i where i.supplier_id = s.id and i.status not in ('paid', 'cancelled') and i.location_id = any (v_locs)), 0) end as balance,
           case when v_fin then (select count(*) from finance.supplier_invoices i where i.supplier_id = s.id and i.status not in ('paid', 'cancelled') and i.location_id = any (v_locs)) end as open_invoices,
           count(*) over () as total
      from public.suppliers s
     where (p_active is null or s.active = p_active) and (coalesce(p_search, '') = '' or strpos(lower(s.name || ' ' || coalesce(s.phone, '')), lower(p_search)) > 0)
     order by s.name limit least(greatest(coalesce(p_limit, 30), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x);
end $$;

/* ---------- quotations ---------- */
create function public.finance_add_quotation(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype; v_id uuid;
begin
  select * into r from finance.requisitions where id = (p->>'requisition_id')::uuid;
  if not found then raise exception 'Requisition not found'; end if;
  if not (finance._officer_at(r.location_id) or finance._accountant_at(r.location_id)) then raise exception 'You are not authorised to record quotations for this branch'; end if;
  if r.status not in ('approved', 'procurement') then raise exception 'Quotations can only be added to an approved requisition'; end if;
  if not exists (select 1 from public.suppliers where id = (p->>'supplier_id')::bigint and active) then raise exception 'Choose an active supplier'; end if;
  if (p->>'amount')::numeric is null or (p->>'amount')::numeric < 0 then raise exception 'Enter the quoted amount'; end if;
  insert into finance.supplier_quotations (requisition_id, supplier_id, location_id, quote_number, amount, valid_until, note, created_by)
  values (r.id, (p->>'supplier_id')::bigint, r.location_id, coalesce(p->>'quote_number', ''), (p->>'amount')::numeric, nullif(p->>'valid_until', '')::date, coalesce(p->>'note', ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create function public.finance_recommend_quotation(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, finance as $$
declare q finance.supplier_quotations%rowtype;
begin
  select * into q from finance.supplier_quotations where id = p_id;
  if not found then raise exception 'Quotation not found'; end if;
  if not (finance._officer_at(q.location_id) or finance._accountant_at(q.location_id)) then raise exception 'You are not authorised to recommend a supplier for this branch'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Say why this supplier is recommended'; end if;
  update finance.supplier_quotations set recommended = (id = p_id) where requisition_id = q.requisition_id;
  update finance.supplier_quotations set note = case when note = '' then trim(p_reason) else note || ' | ' || trim(p_reason) end where id = p_id;
end $$;

/* ---------- purchase orders ---------- */
create function public.create_purchase_order(p_requisition uuid, p_supplier bigint, p_items jsonb, p_expected date default null) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype; s public.suppliers%rowtype; ri finance.requisition_items%rowtype; v_id uuid; it jsonb; v_qty numeric; v_price numeric;
        v_ordered numeric; v_sub numeric := 0; v_vat numeric := 0; v_prev numeric; v_tol numeric;
begin
  select * into r from finance.requisitions where id = p_requisition for update;
  if not found then raise exception 'Requisition not found'; end if;
  if not finance._officer_at(r.location_id) then raise exception 'You are not authorised to raise purchase orders for this branch'; end if;
  if r.status not in ('approved', 'procurement') then raise exception 'A purchase order needs a CEO-approved requisition (this one is %)', replace(r.status, '_', ' '); end if;
  select * into s from public.suppliers where id = p_supplier and active;
  if not found then raise exception 'Choose an active supplier'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item'; end if;

  insert into finance.purchase_orders (requisition_id, supplier_id, location_id, expected_date, created_by) values (p_requisition, p_supplier, r.location_id, p_expected, auth.uid()) returning id into v_id;
  for it in select value from jsonb_array_elements(p_items) loop
    select * into ri from finance.requisition_items where id = nullif(it->>'requisition_item_id', '')::uuid and requisition_id = p_requisition;
    if not found then raise exception 'An item does not belong to this requisition'; end if;
    v_qty := (it->>'quantity')::numeric; v_price := (it->>'unit_price')::numeric;
    if v_qty is null or v_qty <= 0 or v_price is null or v_price < 0 then raise exception 'Enter a quantity and price for %', ri.description; end if;
    select coalesce(sum(poi.quantity), 0) into v_ordered from finance.purchase_order_items poi join finance.purchase_orders po on po.id = poi.purchase_order_id
     where poi.requisition_item_id = ri.id and po.status <> 'cancelled';
    if v_ordered + v_qty > ri.quantity then raise exception 'You cannot order more than was approved: % has % left', ri.description, ri.quantity - v_ordered; end if;
    insert into finance.purchase_order_items (purchase_order_id, requisition_item_id, description, quantity, unit_price) values (v_id, ri.id, ri.description, v_qty, v_price);
    v_sub := v_sub + round(v_qty * v_price, 2);
  end loop;

  select coalesce(sum(subtotal), 0) into v_prev from finance.purchase_orders where requisition_id = p_requisition and status <> 'cancelled' and id <> v_id;
  v_tol := coalesce((select value::numeric from finance.settings where key = 'po_price_tolerance_pct'), 10);
  if v_prev + v_sub > r.estimated_total * (1 + v_tol / 100) then
    raise exception 'The orders (UGX %) would be more than the approved amount (UGX %) plus the % % tolerance. Ask the requester to revise the request for re-approval',
      to_char(v_prev + v_sub, 'FM999,999,999,990'), to_char(r.estimated_total, 'FM999,999,999,990'), v_tol, '%'; end if;
  if s.vat_registered then v_vat := round(v_sub * coalesce((select value::numeric from finance.settings where key = 'vat_rate_pct'), 18) / 100, 2); end if;
  update finance.purchase_orders set subtotal = v_sub, vat_amount = v_vat, total = v_sub + v_vat where id = v_id;
  if r.status = 'approved' then update finance.requisitions set status = 'procurement' where id = p_requisition; end if;
  return v_id;
end $$;

create function public.issue_purchase_order(p_id uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare po finance.purchase_orders%rowtype;
begin
  select * into po from finance.purchase_orders where id = p_id for update;
  if not found or not finance._officer_at(po.location_id) then raise exception 'Purchase order not found'; end if;
  if po.status <> 'draft' then raise exception 'Only a draft order can be issued'; end if;
  update finance.purchase_orders set status = 'issued' where id = p_id;
end $$;

create function public.finance_cancel_purchase_order(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, finance as $$
declare po finance.purchase_orders%rowtype;
begin
  select * into po from finance.purchase_orders where id = p_id for update;
  if not found or not (finance._officer_at(po.location_id) or finance.is_owner()) then raise exception 'Purchase order not found'; end if;
  if po.status not in ('draft', 'issued') then raise exception 'Only an order with nothing delivered can be cancelled'; end if;
  if exists (select 1 from finance.goods_received where purchase_order_id = p_id) or exists (select 1 from finance.supplier_invoices where purchase_order_id = p_id and status <> 'cancelled') then
    raise exception 'This order already has deliveries or invoices'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required'; end if;
  update finance.purchase_orders set status = 'cancelled' where id = p_id;
  perform finance._progress_requisition(po.requisition_id);
end $$;

-- the supplier will not deliver the rest: close the order as it stands
create function public.finance_close_purchase_order(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, finance as $$
declare po finance.purchase_orders%rowtype;
begin
  select * into po from finance.purchase_orders where id = p_id for update;
  if not found or not (finance._officer_at(po.location_id) or finance._accountant_at(po.location_id)) then raise exception 'Purchase order not found'; end if;
  if po.status <> 'partially_received' then raise exception 'Only a partly delivered order can be closed short'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required'; end if;
  update finance.purchase_orders set status = 'closed' where id = p_id;
  perform finance._progress_requisition(po.requisition_id);
end $$;

/* ---------- goods received (partial deliveries allowed) ---------- */
create function public.receive_goods(p_po uuid, p_items jsonb, p_delivery_note text default '', p_note text default '', p_date date default null) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare po finance.purchase_orders%rowtype; poi finance.purchase_order_items%rowtype; v_grn uuid; it jsonb; v_recv numeric; v_rej numeric; v_any boolean := false; i record;
begin
  select * into po from finance.purchase_orders where id = p_po for update;
  if not found or not finance._officer_at(po.location_id) then raise exception 'Purchase order not found'; end if;
  if po.status not in ('issued', 'partially_received') then raise exception 'Goods can only be received against an issued order (this one is %)', replace(po.status, '_', ' '); end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Enter what was delivered'; end if;
  insert into finance.goods_received (purchase_order_id, location_id, received_date, delivery_note, note, received_by)
  values (p_po, po.location_id, coalesce(p_date, public.cafe_today()), coalesce(p_delivery_note, ''), coalesce(p_note, ''), auth.uid()) returning id into v_grn;
  for it in select value from jsonb_array_elements(p_items) loop
    v_recv := coalesce((it->>'qty_received')::numeric, 0); v_rej := coalesce((it->>'qty_rejected')::numeric, 0);
    continue when v_recv = 0 and v_rej = 0;
    if v_recv < 0 or v_rej < 0 then raise exception 'Quantities cannot be negative'; end if;
    select * into poi from finance.purchase_order_items where id = (it->>'po_item_id')::uuid and purchase_order_id = p_po for update;
    if not found then raise exception 'An item does not belong to this order'; end if;
    if poi.received_qty + v_recv > poi.quantity then raise exception 'Over-delivery: % was ordered (%), already received %, you entered %', poi.description, poi.quantity, poi.received_qty, v_recv; end if;
    insert into finance.goods_received_items (goods_received_id, purchase_order_item_id, qty_received, qty_rejected) values (v_grn, poi.id, v_recv, v_rej);
    update finance.purchase_order_items set received_qty = received_qty + v_recv where id = poi.id;
    v_any := true;
  end loop;
  if not v_any then raise exception 'Enter at least one delivered or rejected quantity'; end if;
  update finance.purchase_orders set status = case when exists (select 1 from finance.purchase_order_items where purchase_order_id = p_po and received_qty < quantity) then 'partially_received' else 'received' end where id = p_po;
  for i in select id from finance.supplier_invoices where purchase_order_id = p_po loop perform finance._match_invoice(i.id); end loop;
  perform finance._progress_requisition(po.requisition_id);
  perform finance._notify(finance._accountants(po.location_id), 'Goods received', po.number || ' delivery recorded', 'purchase_order', p_po, po.location_id);
  return v_grn;
end $$;

/* ---------- supplier invoices and three-way matching ---------- */
-- Compares invoice, purchase order and deliveries. Recorded decisions (resolved / verified / paid) are never overwritten.
create function finance._match_invoice(p_id uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare i finance.supplier_invoices%rowtype; po finance.purchase_orders%rowtype; s public.suppliers%rowtype;
        v_goods numeric; v_prior numeric; v_tol numeric; v_notes text[] := '{}'; v_exp numeric;
begin
  select * into i from finance.supplier_invoices where id = p_id for update;
  if not found or i.status not in ('registered', 'disputed') or i.match_status = 'resolved' then return; end if;
  if i.purchase_order_id is null then
    update finance.supplier_invoices set match_status = 'pending', discrepancy_notes = 'No purchase order is linked to this invoice.' where id = p_id; return; end if;
  select * into po from finance.purchase_orders where id = i.purchase_order_id;
  select * into s from public.suppliers where id = i.supplier_id;
  v_tol := coalesce((select value::numeric from finance.settings where key = 'match_tolerance_ugx'), 1000);
  select coalesce(sum(received_qty * unit_price), 0) into v_goods from finance.purchase_order_items where purchase_order_id = po.id;
  select coalesce(sum(subtotal), 0) into v_prior from finance.supplier_invoices where purchase_order_id = po.id and id <> i.id and status <> 'cancelled';
  if po.status in ('draft', 'cancelled') then v_notes := v_notes || ('The purchase order is ' || po.status || '.'); end if;
  if v_goods = 0 then v_notes := v_notes || 'No delivery has been recorded for this order.';
  elsif v_prior + i.subtotal > v_goods + v_tol then
    v_notes := v_notes || ('Invoiced goods (UGX ' || to_char(v_prior + i.subtotal, 'FM999,999,999,990') || ' in total) are more than the goods received (UGX ' || to_char(v_goods, 'FM999,999,999,990') || ').'); end if;
  if v_prior + i.subtotal > po.subtotal + v_tol then v_notes := v_notes || 'The invoice is more than the purchase order total.'; end if;
  v_exp := case when s.vat_registered then round(i.subtotal * coalesce((select value::numeric from finance.settings where key = 'vat_rate_pct'), 18) / 100, 2) else 0 end;
  if abs(i.vat_amount - v_exp) > v_tol then v_notes := v_notes || ('VAT on the invoice is UGX ' || to_char(i.vat_amount, 'FM999,999,999,990') || ' but UGX ' || to_char(v_exp, 'FM999,999,999,990') || ' was expected.'); end if;
  update finance.supplier_invoices set match_status = case when cardinality(v_notes) = 0 then 'matched' else 'discrepancy' end, discrepancy_notes = array_to_string(v_notes, ' ') where id = p_id;
end $$;

create function public.finance_register_invoice(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare po finance.purchase_orders%rowtype; s public.suppliers%rowtype; v_loc bigint := nullif(p->>'location_id', '')::bigint; v_po uuid := nullif(p->>'purchase_order_id', '')::uuid;
        v_no text := trim(coalesce(p->>'invoice_number', '')); v_date date := (p->>'invoice_date')::date; v_due date; v_sub numeric := (p->>'subtotal')::numeric;
        v_vat numeric := coalesce((p->>'vat_amount')::numeric, 0); v_id uuid; v_dup record;
begin
  if v_po is not null then
    select * into po from finance.purchase_orders where id = v_po;
    if not found then raise exception 'Purchase order not found'; end if;
    v_loc := po.location_id;
  end if;
  if v_loc is null then raise exception 'Choose a branch'; end if;
  if not finance._accountant_at(v_loc) then raise exception 'Only the Accountant can register supplier invoices for this branch'; end if;
  select * into s from public.suppliers where id = (p->>'supplier_id')::bigint;
  if not found then raise exception 'Choose a supplier'; end if;
  if v_po is not null and po.supplier_id <> s.id then raise exception 'That purchase order belongs to a different supplier'; end if;
  if v_no = '' then raise exception 'Enter the supplier''s invoice number'; end if;
  if v_date is null then raise exception 'Enter the invoice date'; end if;
  if v_sub is null or v_sub <= 0 then raise exception 'Enter the invoice amount before VAT'; end if;
  if v_vat < 0 then raise exception 'VAT cannot be negative'; end if;
  v_due := coalesce(nullif(p->>'due_date', '')::date, v_date + s.payment_terms_days);
  select i.invoice_date, i.total into v_dup from finance.supplier_invoices i where i.supplier_id = s.id and lower(trim(i.invoice_number)) = lower(v_no);
  if found then raise exception 'Duplicate invoice: % already has invoice % on file (dated %, UGX %)', s.name, v_no, v_dup.invoice_date, to_char(v_dup.total, 'FM999,999,999,990'); end if;
  insert into finance.supplier_invoices (supplier_id, purchase_order_id, location_id, invoice_number, invoice_date, due_date, subtotal, vat_amount, total, registered_by)
  values (s.id, v_po, v_loc, v_no, v_date, v_due, v_sub, v_vat, v_sub + v_vat, auth.uid()) returning id into v_id;
  perform finance._match_invoice(v_id);
  return v_id;
end $$;

create function public.verify_supplier_invoice(p_id uuid, p_action text, p_comments text default '') returns void
language plpgsql security definer set search_path = public, finance as $$
declare i finance.supplier_invoices%rowtype; v_c text := trim(coalesce(p_comments, '')); v_req uuid;
begin
  select * into i from finance.supplier_invoices where id = p_id for update;
  if not found or not finance._accountant_at(i.location_id) then raise exception 'Invoice not found'; end if;
  if p_action not in ('verify', 'resolve', 'dispute') then raise exception 'Unknown action'; end if;
  if i.status in ('paid', 'cancelled', 'partially_paid') then raise exception 'This invoice is already %', replace(i.status, '_', ' '); end if;
  if p_action = 'verify' then
    if i.status = 'verified' then raise exception 'This invoice is already verified'; end if;
    if i.status = 'disputed' then raise exception 'Clear the dispute first (resolve it with a reason)'; end if;
    if i.match_status not in ('matched', 'resolved') then raise exception 'The invoice does not match the order and delivery yet. Fix the difference, or resolve it with a written reason'; end if;
    update finance.supplier_invoices set status = 'verified', verified_by = auth.uid() where id = p_id;
  elsif p_action = 'resolve' then
    if i.match_status not in ('discrepancy', 'pending') and i.status <> 'disputed' then raise exception 'There is nothing to resolve'; end if;
    if length(v_c) < 5 then raise exception 'Write the reason this difference is accepted'; end if;
    update finance.supplier_invoices set match_status = 'resolved', status = 'registered' where id = p_id;
  else
    if length(v_c) = 0 then raise exception 'Say why the invoice is disputed'; end if;
    update finance.supplier_invoices set status = 'disputed' where id = p_id;
  end if;
  insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments)
  values ('supplier_invoice', p_id, i.location_id, 'accountant', case p_action when 'verify' then 'verify' when 'resolve' then 'resolve' else 'dispute' end, auth.uid(), v_c);
  if i.purchase_order_id is not null then
    select requisition_id into v_req from finance.purchase_orders where id = i.purchase_order_id;
    perform finance._progress_requisition(v_req);
  end if;
end $$;

/* =====================================================================
   READ FUNCTIONS
   ===================================================================== */
create function public.finance_procurement_queue(p_location bigint default null, p_limit integer default 30, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  if not (finance.is_finance_user() or finance.has_grant('procurement_officer')) then raise exception 'Not authorised'; end if;
  return (select jsonb_build_object('total', coalesce(max(x.total), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total' order by x.created_at), '[]'::jsonb)) from (
    select r.id, r.number, r.location_id, l.name as location_name, r.purpose, r.status, r.estimated_total, r.required_by, r.created_at,
           coalesce((select sum(po.subtotal) from finance.purchase_orders po where po.requisition_id = r.id and po.status <> 'cancelled'), 0) as ordered_value,
           (select count(*) from finance.requisition_items i where i.requisition_id = r.id and i.quantity > coalesce(
              (select sum(poi.quantity) from finance.purchase_order_items poi join finance.purchase_orders po on po.id = poi.purchase_order_id
                where poi.requisition_item_id = i.id and po.status <> 'cancelled'), 0)) as items_left,
           count(*) over () as total
      from finance.requisitions r join public.locations l on l.id = r.location_id
     where r.status in ('approved', 'procurement') and finance._can_proc(r.location_id) and (p_location is null or r.location_id = p_location)
     order by r.created_at limit least(greatest(coalesce(p_limit, 30), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x);
end $$;

create function public.finance_procurement_get(p_req uuid) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype;
begin
  select * into r from finance.requisitions where id = p_req;
  if not found or not finance._can_proc(r.location_id) then raise exception 'Requisition not found'; end if;
  return jsonb_build_object('id', r.id, 'number', r.number, 'purpose', r.purpose, 'status', r.status, 'location_id', r.location_id,
    'location_name', (select name from public.locations where id = r.location_id), 'estimated_total', r.estimated_total, 'preferred_supplier_id', r.preferred_supplier_id,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'description', i.description, 'quantity', i.quantity, 'unit_price', i.unit_price,
                 'ordered', coalesce((select sum(poi.quantity) from finance.purchase_order_items poi join finance.purchase_orders po on po.id = poi.purchase_order_id
                                       where poi.requisition_item_id = i.id and po.status <> 'cancelled'), 0)) order by i.line_no)
                from finance.requisition_items i where i.requisition_id = r.id), '[]'::jsonb),
    'quotations', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'supplier_id', q.supplier_id, 'supplier', s.name, 'quote_number', q.quote_number, 'amount', q.amount,
                 'valid_until', q.valid_until, 'recommended', q.recommended, 'note', q.note) order by q.amount)
                from finance.supplier_quotations q join public.suppliers s on s.id = q.supplier_id where q.requisition_id = r.id), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', po.id, 'number', po.number, 'supplier', s.name, 'status', po.status, 'total', po.total) order by po.created_at)
                from finance.purchase_orders po join public.suppliers s on s.id = po.supplier_id where po.requisition_id = r.id), '[]'::jsonb));
end $$;

create function public.finance_po_list(p_statuses text[] default null, p_location bigint default null, p_search text default null, p_limit integer default 20, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  if not (finance.is_finance_user() or finance.has_grant('procurement_officer')) then raise exception 'Not authorised'; end if;
  return (select jsonb_build_object('total', coalesce(max(x.total), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total' order by x.created_at desc), '[]'::jsonb)) from (
    select po.id, po.number, po.status, po.order_date, po.expected_date, po.total, po.location_id, l.name as location_name, s.name as supplier, r.number as requisition_number, po.created_at,
           case when po.subtotal > 0 then round(coalesce((select sum(poi.received_qty * poi.unit_price) from finance.purchase_order_items poi where poi.purchase_order_id = po.id), 0) / po.subtotal * 100) else 0 end as received_pct,
           (po.status in ('issued', 'partially_received') and po.expected_date is not null and po.expected_date < public.cafe_today()) as late,
           count(*) over () as total
      from finance.purchase_orders po join public.suppliers s on s.id = po.supplier_id join public.locations l on l.id = po.location_id join finance.requisitions r on r.id = po.requisition_id
     where finance._can_proc(po.location_id) and (p_statuses is null or po.status = any (p_statuses)) and (p_location is null or po.location_id = p_location)
       and (coalesce(p_search, '') = '' or strpos(lower(po.number || ' ' || s.name || ' ' || r.number), lower(p_search)) > 0)
     order by po.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x);
end $$;

create function public.finance_po_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare po finance.purchase_orders%rowtype;
begin
  select * into po from finance.purchase_orders where id = p_id;
  if not found or not finance._can_proc(po.location_id) then raise exception 'Purchase order not found'; end if;
  return to_jsonb(po) || jsonb_build_object(
    'supplier', (select name from public.suppliers where id = po.supplier_id), 'location_name', (select name from public.locations where id = po.location_id),
    'requisition_number', (select number from finance.requisitions where id = po.requisition_id), 'requisition_purpose', (select purpose from finance.requisitions where id = po.requisition_id),
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.description) from finance.purchase_order_items i where i.purchase_order_id = po.id), '[]'::jsonb),
    'deliveries', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'number', g.number, 'received_date', g.received_date, 'delivery_note', g.delivery_note, 'note', g.note,
                  'received_by', (select name from public.profiles where id = g.received_by),
                  'items', (select coalesce(jsonb_agg(jsonb_build_object('po_item_id', gi.purchase_order_item_id, 'qty_received', gi.qty_received, 'qty_rejected', gi.qty_rejected)), '[]'::jsonb) from finance.goods_received_items gi where gi.goods_received_id = g.id)) order by g.created_at)
                from finance.goods_received g where g.purchase_order_id = po.id), '[]'::jsonb),
    'invoices', case when finance.is_finance_user() then coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'invoice_number', i.invoice_number, 'total', i.total, 'status', i.status, 'match_status', i.match_status) order by i.created_at)
                from finance.supplier_invoices i where i.purchase_order_id = po.id), '[]'::jsonb) else '[]'::jsonb end);
end $$;

create function public.finance_invoice_list(p_statuses text[] default null, p_location bigint default null, p_search text default null, p_overdue boolean default false, p_limit integer default 20, p_offset integer default 0) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select jsonb_build_object('total', coalesce(max(x.total_rows), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total_rows' order by x.due_date, x.created_at), '[]'::jsonb)) from (
    select i.id, i.invoice_number, i.supplier_id, s.name as supplier, po.number as po_number, i.location_id, l.name as location_name, i.invoice_date, i.due_date, i.total, i.paid_amount,
           i.total - i.paid_amount as balance, i.status, i.match_status, i.created_at,
           case when i.status not in ('paid', 'cancelled') and i.due_date < public.cafe_today() then public.cafe_today() - i.due_date else 0 end as overdue_days,
           count(*) over () as total_rows
      from finance.supplier_invoices i join public.suppliers s on s.id = i.supplier_id join public.locations l on l.id = i.location_id left join finance.purchase_orders po on po.id = i.purchase_order_id
     where (p_statuses is null or i.status = any (p_statuses)) and (p_location is null or i.location_id = p_location)
       and (not coalesce(p_overdue, false) or (i.status not in ('paid', 'cancelled') and i.due_date < public.cafe_today()))
       and (coalesce(p_search, '') = '' or strpos(lower(i.invoice_number || ' ' || s.name), lower(p_search)) > 0)
     order by i.due_date, i.created_at limit least(greatest(coalesce(p_limit, 20), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x
$$;

create function public.finance_invoice_get(p_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare i finance.supplier_invoices%rowtype;
begin
  select * into i from finance.supplier_invoices where id = p_id;
  if not found then raise exception 'Invoice not found'; end if;
  return to_jsonb(i) || jsonb_build_object(
    'supplier', (select name from public.suppliers where id = i.supplier_id), 'location_name', (select name from public.locations where id = i.location_id),
    'po_number', (select number from finance.purchase_orders where id = i.purchase_order_id),
    'balance', i.total - i.paid_amount,
    'overdue_days', case when i.status not in ('paid', 'cancelled') and i.due_date < public.cafe_today() then public.cafe_today() - i.due_date else 0 end,
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.number, 'amount', v.amount, 'status', v.status, 'method', v.method) order by v.created_at)
                from finance.payment_vouchers v where v.supplier_invoice_id = i.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'step', a.step, 'action', a.action, 'comments', a.comments, 'created_at', a.created_at, 'actor', pr.name) order by a.created_at)
                from finance.approvals a left join public.profiles pr on pr.id = a.actor_id where a.entity = 'supplier_invoice' and a.entity_id = i.id), '[]'::jsonb));
end $$;

/* ---------- execute privileges ---------- */
revoke execute on all functions in schema finance from public, anon;
grant execute on all functions in schema finance to authenticated;
revoke execute on function finance._owners(), finance._accountants(bigint), finance._grantees(text, bigint), finance._notify(uuid[], text, text, text, uuid, bigint),
  finance._budget_pos(uuid, uuid), finance._budget_exceeded(uuid), finance.next_number(text), finance._progress_requisition(uuid), finance._match_invoice(uuid) from authenticated;

do $g$ declare f text; begin
  foreach f in array array[
    'finance_save_supplier(jsonb)', 'finance_supplier_list(text, boolean, integer, integer)', 'finance_add_quotation(jsonb)', 'finance_recommend_quotation(uuid, text)',
    'create_purchase_order(uuid, bigint, jsonb, date)', 'issue_purchase_order(uuid)', 'finance_cancel_purchase_order(uuid, text)', 'finance_close_purchase_order(uuid, text)',
    'receive_goods(uuid, jsonb, text, text, date)', 'finance_register_invoice(jsonb)', 'verify_supplier_invoice(uuid, text, text)',
    'finance_procurement_queue(bigint, integer, integer)', 'finance_procurement_get(uuid)', 'finance_po_list(text[], bigint, text, integer, integer)', 'finance_po_get(uuid)',
    'finance_invoice_list(text[], bigint, text, boolean, integer, integer)', 'finance_invoice_get(uuid)', 'finance_set_setting(text, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $g$;
