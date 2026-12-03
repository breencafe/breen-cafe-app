-- Breen Cafe V4.2.2 · makes the 0034/0035 features reachable from the app. Run after 0035.
--
--  1. The app talks to PostgREST, which only exposes the `public` schema, so the recurring-expense, VAT and runs
--     functions get thin public wrappers (each re-checks the role).
--  2. Purchase orders feed stock: receiving goods against a PO line that is linked to an `inventory` item now adds the
--     delivered quantity to that item's stock, in the same transaction as the goods receipt.
--  3. Push messages queued in finance.push_outbox (finance notifications, crash alerts) were never sent. They are now
--     sent to the recipient's phones through Expo's push service from the database (pg_net), the same way order alerts
--     already work, and the row is stamped sent_at.

/* ---------------------------------------------------------------------
   1. PUBLIC WRAPPERS
   --------------------------------------------------------------------- */
create or replace function public.finance_vat_report(p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  perform public.require_role('owner', 'accountant', 'manager');
  return finance.vat_tax_report(p_from, p_to, p_location);
end $$;

create or replace function public.finance_recurring_list() returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  perform public.require_role('owner', 'accountant', 'manager');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'title', r.title, 'category', r.category, 'location_id', r.location_id, 'location_name', l.name,
      'vendor_name', r.vendor_name, 'amount', r.amount, 'frequency', r.frequency, 'next_run_date', r.next_run_date,
      'active', r.active) order by r.active desc, r.next_run_date, r.title)
    from finance.recurring_expenses r join public.locations l on l.id = r.location_id
  ), '[]'::jsonb);
end $$;

create or replace function public.finance_recurring_save(
  p_id uuid, p_title text, p_category text, p_location bigint, p_vendor text, p_amount numeric,
  p_frequency text, p_next_run date, p_active boolean default true
) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_id uuid := p_id;
begin
  perform public.require_role('owner', 'accountant');
  if coalesce(trim(p_title), '') = '' then raise exception 'Enter a title'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'The amount must be more than zero'; end if;
  if p_frequency not in ('weekly', 'monthly', 'quarterly') then raise exception 'Choose weekly, monthly or quarterly'; end if;
  if p_location is null or not exists (select 1 from public.locations where id = p_location) then raise exception 'Choose a branch'; end if;

  if v_id is null then
    insert into finance.recurring_expenses (title, category, location_id, vendor_name, amount, frequency, next_run_date, active, created_by)
    values (trim(p_title), coalesce(nullif(trim(p_category), ''), 'Utilities'), p_location, coalesce(trim(p_vendor), ''), p_amount,
            p_frequency, coalesce(p_next_run, public.cafe_today()), coalesce(p_active, true), auth.uid())
    returning id into v_id;
  else
    update finance.recurring_expenses set
      title = trim(p_title), category = coalesce(nullif(trim(p_category), ''), 'Utilities'), location_id = p_location,
      vendor_name = coalesce(trim(p_vendor), ''), amount = p_amount, frequency = p_frequency,
      next_run_date = coalesce(p_next_run, next_run_date), active = coalesce(p_active, active)
    where id = v_id;
    if not found then raise exception 'Recurring expense not found'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.finance_run_recurring() returns jsonb
language plpgsql security definer set search_path = public, finance as $$
begin
  perform public.require_role('owner', 'accountant');
  return finance.run_due_recurring_expenses();
end $$;

create or replace function public.finance_recurring_runs(p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  perform public.require_role('owner', 'accountant', 'manager');
  return coalesce((
    select jsonb_agg(q.x order by q.due_date desc, q.title) from (
      select jsonb_build_object('id', r.id, 'title', r.title, 'vendor_name', r.vendor_name, 'category', r.category,
             'amount', r.amount, 'due_date', r.due_date, 'location_name', l.name) as x, r.due_date, r.title
      from finance.recurring_expense_runs r join public.locations l on l.id = r.location_id
      order by r.due_date desc, r.title limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) q
  ), '[]'::jsonb);
end $$;

revoke all on function public.finance_vat_report(date, date, bigint), public.finance_recurring_list(),
  public.finance_recurring_save(uuid, text, text, bigint, text, numeric, text, date, boolean),
  public.finance_run_recurring(), public.finance_recurring_runs(integer) from public, anon, authenticated;
grant execute on function public.finance_vat_report(date, date, bigint), public.finance_recurring_list(),
  public.finance_recurring_save(uuid, text, text, bigint, text, numeric, text, date, boolean),
  public.finance_run_recurring(), public.finance_recurring_runs(integer) to authenticated;

/* ---------------------------------------------------------------------
   2. GOODS RECEIPT FEEDS INVENTORY STOCK
   Same function as 0018 plus one statement: delivered (not rejected) quantity is added to public.inventory.
   --------------------------------------------------------------------- */
create or replace function public.receive_goods(p_po uuid, p_items jsonb, p_delivery_note text default '', p_note text default '', p_date date default null) returns uuid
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
    if poi.inventory_id is not null and v_recv > 0 then
      update public.inventory set current = current + v_recv, updated_at = now() where id = poi.inventory_id;
    end if;
    v_any := true;
  end loop;
  if not v_any then raise exception 'Enter at least one delivered or rejected quantity'; end if;
  update finance.purchase_orders set status = case when exists (select 1 from finance.purchase_order_items where purchase_order_id = p_po and received_qty < quantity) then 'partially_received' else 'received' end where id = p_po;
  for i in select id from finance.supplier_invoices where purchase_order_id = p_po loop perform finance._match_invoice(i.id); end loop;
  perform finance._progress_requisition(po.requisition_id);
  perform finance._notify(finance._accountants(po.location_id), 'Goods received', po.number || ' delivery recorded', 'purchase_order', p_po, po.location_id);
  return v_grn;
end $$;

/* ---------------------------------------------------------------------
   3. SEND QUEUED PUSH MESSAGES
   --------------------------------------------------------------------- */
create or replace function finance._send_push_from_outbox() returns trigger
language plpgsql security definer set search_path = public, finance, extensions as $$
declare v_msgs jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'to', t.token, 'title', new.title, 'body', new.body, 'sound', 'default', 'channelId', 'orders', 'priority', 'high',
           'data', coalesce(new.data, '{}'::jsonb))), '[]'::jsonb)
    into v_msgs
    from public.push_tokens t join public.profiles p on p.id = t.user_id
    where t.user_id = new.user_id and p.active;

  if jsonb_array_length(v_msgs) > 0 then
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
      body := v_msgs);
    new.sent_at := now();
  end if;
  return new;
exception when others then
  return new;      -- a failed alert must never block the action that caused it; the row stays unsent
end $$;

drop trigger if exists trg_push_outbox_send on finance.push_outbox;
create trigger trg_push_outbox_send before insert on finance.push_outbox
  for each row execute function finance._send_push_from_outbox();
