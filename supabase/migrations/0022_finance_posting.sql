-- Breen Cafe · Finance · posting the cafe's own transactions into the ledger.
-- Run after 0021.  DESIGN RULES
--  * Nothing here adds a trigger to the till, kitchen, cash drawer or stock tables, so selling can never be slowed or blocked by accounting.
--  * Posting is OFF until the Owner sets a go-live date (finance.settings 'ledger_go_live'); nothing before that date is ever posted.
--    Earlier history belongs in the opening balances the Accountant enters, so it is never counted twice.
--  * Till activity is posted as ONE summary journal per branch per day. If the day changes afterwards (a late payment, a cancelled order),
--    the next run posts only the difference. Running it twice posts nothing new.
--  * Every other source (cash movement, stock purchase, supplier invoice, payment...) posts once, keyed by its own id, so it can never double-post.
--  * A posting that fails (for example the period is closed) never blocks the business action. It goes to a queue the Accountant can retry.

insert into finance.settings (key, value) values ('ledger_go_live', '') on conflict (key) do nothing;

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
  elsif p_key = 'ledger_go_live' and (p_value = '' or p_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
    if p_value <> '' then perform p_value::date; end if;
  else raise exception 'That setting cannot be changed here'; end if;
  update finance.settings set value = p_value, updated_at = now() where key = p_key;
end $$;

-- accounts the posting needs that the starter chart did not have
insert into finance.chart_of_accounts (code, name, account_type, category, system_key) values
  ('1400', 'Inter-branch Clearing', 'asset', 'Clearing', 'interbranch_clearing'),
  ('2900', 'Suspense (to be classified)', 'liability', 'Suspense', 'suspense'),
  ('6800', 'Cash Over / Short', 'operating_expense', 'Cash', 'cash_over_short')
on conflict (code) do nothing;

create table finance.posting_errors (
  id uuid primary key default gen_random_uuid(),
  source_type text not null, source_id text not null, location_id bigint,
  error text not null, created_at timestamptz not null default now(), resolved_at timestamptz
);
create unique index posting_errors_open on finance.posting_errors (source_type, source_id) where resolved_at is null;
alter table finance.posting_errors enable row level security;
create policy fin_read on finance.posting_errors for select to authenticated using ((location_id is null and finance.is_owner()) or finance.can_read(location_id));
grant select on finance.posting_errors to authenticated;

create table finance.inter_branch_transfers (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default finance.next_number('IBT'),
  from_location_id bigint not null references public.locations(id),
  to_location_id bigint not null references public.locations(id),
  amount numeric(20,2) not null check (amount > 0),
  transfer_date date not null,
  description text not null default '',
  journal_out uuid references finance.journal_entries(id), journal_in uuid references finance.journal_entries(id),
  created_by uuid references public.profiles(id), created_at timestamptz not null default now(),
  check (from_location_id <> to_location_id)
);
alter table finance.inter_branch_transfers enable row level security;
create policy fin_read on finance.inter_branch_transfers for select to authenticated using (finance.can_read(from_location_id) or finance.can_read(to_location_id));
grant select on finance.inter_branch_transfers to authenticated;
create trigger audit_inter_branch_transfers after insert or update or delete on finance.inter_branch_transfers for each row execute function finance._audit_row();

/* ---------- helpers ---------- */
create function finance._go_live() returns date language sql stable security definer set search_path = finance as $$
  select nullif(value, '')::date from finance.settings where key = 'ledger_go_live' $$;
create function finance._method_key(p_method text) returns text language sql immutable as $$
  select case p_method when 'cash' then 'cash' when 'mtn_momo' then 'mtn_clearing' when 'airtel_money' then 'airtel_clearing' when 'card' then 'card_clearing' when 'bank' then 'bank' else 'suspense' end $$;
create function finance._purchase_loc(p_purchase bigint) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce((select pr.location_id from public.purchases pu join public.profiles pr on pr.id = pu.created_by where pu.id = p_purchase), public.default_location()) $$;
create function finance._posted(p_type text, p_source text) returns boolean language sql stable security definer set search_path = finance as $$
  select exists (select 1 from finance.journal_entries where source_type = p_type and source_id = p_source and reverses_id is null) $$;

/* ---------- till activity for one branch and day, as the amounts each account should carry (debit positive) ---------- */
create function finance._pos_day(p_loc bigint, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare tz constant text := 'Africa/Kampala'; v_orders integer; v_sales numeric; v_deliv numeric; v_cogs numeric; v_rc numeric; v_pay numeric := 0; v_ref numeric := 0; m jsonb := '{}'::jsonb; r record;
begin
  select count(*), coalesce(sum(o.total - o.delivery_fee), 0), coalesce(sum(o.delivery_fee), 0) into v_orders, v_sales, v_deliv
    from public.orders o where o.location_id = p_loc and o.status = 'completed' and (o.completed_at at time zone tz)::date = p_date;
  select coalesce(sum(oi.unit_cost * oi.quantity), 0) into v_cogs from public.order_items oi join public.orders o on o.id = oi.order_id
   where o.location_id = p_loc and o.status = 'completed' and (o.completed_at at time zone tz)::date = p_date;
  select coalesce(sum(oi.unit_cost * (it->>'quantity')::int), 0) into v_rc
    from public.refunds rf join public.orders o on o.id = rf.order_id cross join lateral jsonb_array_elements(rf.items) it join public.order_items oi on oi.id = (it->>'order_item_id')::bigint
   where o.location_id = p_loc and (rf.created_at at time zone tz)::date = p_date and coalesce((it->>'restock')::boolean, false);
  for r in select finance._method_key(p.method) as k, sum(p.amount) as amt from public.payments p join public.orders o on o.id = p.order_id
            where o.location_id = p_loc and (p.created_at at time zone tz)::date = p_date group by 1 loop
    m := m || jsonb_build_object(r.k, coalesce((m->>r.k)::numeric, 0) + r.amt); v_pay := v_pay + r.amt;
  end loop;
  for r in select finance._method_key(rf.method) as k, sum(rf.amount) as amt from public.refunds rf join public.orders o on o.id = rf.order_id
            where o.location_id = p_loc and (rf.created_at at time zone tz)::date = p_date group by 1 loop
    m := m || jsonb_build_object(r.k, coalesce((m->>r.k)::numeric, 0) - r.amt); v_ref := v_ref + r.amt;
  end loop;
  m := m || jsonb_build_object('sales_revenue', -v_sales, 'delivery_revenue', -v_deliv, 'accounts_receivable', v_sales + v_deliv - v_pay,
                               'sales_refunds', v_ref, 'cogs', v_cogs - v_rc, 'inventory', -(v_cogs - v_rc));
  return jsonb_build_object('accounts', m, 'stats', jsonb_build_object('orders', v_orders, 'sales', v_sales, 'delivery', v_deliv, 'payments', v_pay, 'refunds', v_ref, 'cogs', v_cogs - v_rc));
end $$;

-- what still has to be posted for that branch and day: target minus what the posted summary journals already carry
create function finance._pos_day_lines(p_loc bigint, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare t jsonb := (finance._pos_day(p_loc, p_date))->'accounts'; posted jsonb; lines jsonb := '[]'::jsonb; k text; v numeric; d numeric;
begin
  select coalesce(jsonb_object_agg(a.system_key, x.amt), '{}'::jsonb) into posted
    from (select l.account_id, sum(l.debit - l.credit) as amt from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id
           where e.source_type = 'pos_day' and e.source_id like p_loc || ':' || p_date || ':%' and e.status = 'posted' group by l.account_id) x
    join finance.chart_of_accounts a on a.id = x.account_id;
  for k, v in select key, value::numeric from jsonb_each_text(t) loop
    d := v - coalesce((posted->>k)::numeric, 0);
    if d <> 0 then lines := lines || jsonb_build_array(case when d > 0 then jsonb_build_object('key', k, 'debit', d) else jsonb_build_object('key', k, 'credit', -d) end); end if;
  end loop;
  for k, v in select key, value::numeric from jsonb_each_text(posted) where not (t ? key) loop
    if v <> 0 then lines := lines || jsonb_build_array(case when -v > 0 then jsonb_build_object('key', k, 'debit', -v) else jsonb_build_object('key', k, 'credit', v) end); end if;
  end loop;
  return lines;
end $$;

/* ---------- one poster per kind of source. Each returns true only if it created a journal. ---------- */
create function finance._post_pos_day(p_loc bigint, p_date date) returns boolean
language plpgsql security definer set search_path = public, finance as $$
declare lines jsonb; n integer; live date := finance._go_live();
begin
  if live is null or p_date < live then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('pos_day:' || p_loc || ':' || p_date, 0));   -- two people posting at once cannot double-post
  lines := finance._pos_day_lines(p_loc, p_date);
  if jsonb_array_length(lines) = 0 then return false; end if;
  select count(*) + 1 into n from finance.journal_entries where source_type = 'pos_day' and source_id like p_loc || ':' || p_date || ':%';
  perform finance._post_source('pos_day', p_loc || ':' || p_date || ':' || n, p_date, p_loc, 'sales', 'POS ' || p_date, 'Daily till summary ' || p_date, lines);
  return true;
end $$;

create function finance._post_cash_session(p_id bigint) returns boolean
language plpgsql security definer set search_path = public, finance as $$
declare s public.cash_sessions%rowtype; v_date date; live date := finance._go_live();
begin
  select * into s from public.cash_sessions where id = p_id;
  if not found or s.status <> 'closed' or coalesce(s.variance, 0) = 0 or live is null then return false; end if;
  v_date := (s.closed_at at time zone 'Africa/Kampala')::date;
  if v_date < live or finance._posted('cash_session', p_id::text) then return false; end if;
  perform finance._post_source('cash_session', p_id::text, v_date, s.location_id, 'cash_receipt', 'Shift ' || p_id, 'Cash drawer ' || case when s.variance > 0 then 'over' else 'short' end || ' at close',
    case when s.variance > 0 then jsonb_build_array(jsonb_build_object('key', 'cash', 'debit', s.variance), jsonb_build_object('key', 'cash_over_short', 'credit', s.variance))
         else jsonb_build_array(jsonb_build_object('key', 'cash_over_short', 'debit', -s.variance), jsonb_build_object('key', 'cash', 'credit', -s.variance)) end);
  return true;
end $$;

create function finance._post_cash_move(p_id bigint) returns boolean
language plpgsql security definer set search_path = public, finance as $$
declare m public.cash_movements%rowtype; s public.cash_sessions%rowtype; v_date date; live date := finance._go_live();
begin
  select * into m from public.cash_movements where id = p_id;
  if not found or live is null then return false; end if;
  select * into s from public.cash_sessions where id = m.session_id;
  v_date := (m.created_at at time zone 'Africa/Kampala')::date;
  if v_date < live or finance._posted('cash_move', p_id::text) then return false; end if;
  perform finance._post_source('cash_move', p_id::text, v_date, s.location_id, case m.kind when 'pay_out' then 'cash_payment' else 'cash_receipt' end, 'Shift ' || s.id, m.reason,
    case m.kind when 'pay_out' then jsonb_build_array(jsonb_build_object('key', 'general_admin', 'debit', m.amount, 'description', m.reason), jsonb_build_object('key', 'cash', 'credit', m.amount))
                else jsonb_build_array(jsonb_build_object('key', 'cash', 'debit', m.amount), jsonb_build_object('key', 'suspense', 'credit', m.amount, 'description', m.reason)) end);
  return true;
end $$;

create function finance._post_purchase(p_id bigint) returns boolean
language plpgsql security definer set search_path = public, finance as $$
declare pu public.purchases%rowtype; v_date date; live date := finance._go_live();
begin
  select * into pu from public.purchases where id = p_id;
  if not found or pu.total <= 0 or live is null then return false; end if;
  v_date := (pu.created_at at time zone 'Africa/Kampala')::date;
  if v_date < live or finance._posted('purchase', p_id::text) then return false; end if;
  perform finance._post_source('purchase', p_id::text, v_date, finance._purchase_loc(p_id), 'purchase', 'Stock purchase ' || p_id, coalesce(nullif(pu.note, ''), 'Stock purchase'),
    jsonb_build_array(jsonb_build_object('key', 'inventory', 'debit', pu.total), jsonb_build_object('key', 'accounts_payable', 'credit', pu.total)));
  return true;
end $$;

create function finance._post_purchase_pay(p_id bigint) returns boolean
language plpgsql security definer set search_path = public, finance as $$
declare pp public.purchase_payments%rowtype; v_date date; live date := finance._go_live();
begin
  select * into pp from public.purchase_payments where id = p_id;
  if not found or live is null then return false; end if;
  v_date := (pp.created_at at time zone 'Africa/Kampala')::date;
  if v_date < live or finance._posted('purchase_pay', p_id::text) then return false; end if;
  perform finance._post_source('purchase_pay', p_id::text, v_date, finance._purchase_loc(pp.purchase_id), 'cash_payment', 'Stock purchase ' || pp.purchase_id, 'Payment for stock purchase ' || pp.purchase_id,
    jsonb_build_array(jsonb_build_object('key', 'accounts_payable', 'debit', pp.amount), jsonb_build_object('key', 'cash', 'credit', pp.amount)));
  return true;
end $$;

-- A verified supplier invoice: the cost (inventory, equipment or an expense, from the requisition's category) and input VAT against accounts payable.
create function finance._post_invoice(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, finance as $$
declare i finance.supplier_invoices%rowtype; v_acc uuid; live date := finance._go_live(); v_lines jsonb;
begin
  select * into i from finance.supplier_invoices where id = p_id;
  if not found or live is null or i.status not in ('verified', 'partially_paid', 'paid') or i.invoice_date < live or finance._posted('supplier_invoice', p_id::text) then return false; end if;
  select ec.account_id into v_acc from finance.purchase_orders po join finance.requisitions r on r.id = po.requisition_id join finance.expense_categories ec on ec.id = r.expense_category_id where po.id = i.purchase_order_id;
  v_lines := jsonb_build_array(case when v_acc is not null then jsonb_build_object('account_id', v_acc, 'debit', i.subtotal) else jsonb_build_object('key', 'general_admin', 'debit', i.subtotal) end);
  if i.vat_amount > 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('key', 'vat_input', 'debit', i.vat_amount)); end if;
  v_lines := v_lines || jsonb_build_array(jsonb_build_object('key', 'accounts_payable', 'credit', i.total));
  perform finance._post_source('supplier_invoice', p_id::text, i.invoice_date, i.location_id, 'purchase', i.invoice_number, (select name from public.suppliers where id = i.supplier_id) || ' invoice ' || i.invoice_number, v_lines);
  return true;
end $$;

-- A successful supplier payment: accounts payable against the account the money left from.
create function finance._post_finance_payment(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, finance as $$
declare p finance.payments%rowtype; v_acc uuid; live date := finance._go_live(); v_inv text;
begin
  select * into p from finance.payments where id = p_id;
  if not found or p.status <> 'successful' or live is null or p.payment_date < live or finance._posted('finance_payment', p_id::text) then return false; end if;
  select coalesce(ba.account_id, (select id from finance.chart_of_accounts where system_key = case ba.kind when 'cash' then 'cash' when 'mobile_money' then 'mtn_clearing' else 'bank' end))
    into v_acc from finance.bank_accounts ba where ba.id = p.bank_account_id;
  if v_acc is null then v_acc := (select id from finance.chart_of_accounts where system_key = case p.method when 'cash' then 'cash' else 'bank' end); end if;
  select i.invoice_number into v_inv from finance.payment_allocations pa join finance.supplier_invoices i on i.id = pa.supplier_invoice_id where pa.payment_id = p.id limit 1;
  perform finance._post_source('finance_payment', p_id::text, p.payment_date, p.location_id, case p.method when 'cash' then 'cash_payment' else 'bank' end, p.transaction_reference,
    'Supplier payment' || coalesce(' for invoice ' || v_inv, ''), jsonb_build_array(jsonb_build_object('key', 'accounts_payable', 'debit', p.amount), jsonb_build_object('account_id', v_acc, 'credit', p.amount)));
  return true;
end $$;

create function finance._post_one(p_type text, p_id text) returns boolean
language plpgsql security definer set search_path = public, finance as $$
begin
  return case p_type
    when 'pos_day' then finance._post_pos_day(split_part(p_id, ':', 1)::bigint, split_part(p_id, ':', 2)::date)
    when 'cash_session' then finance._post_cash_session(p_id::bigint) when 'cash_move' then finance._post_cash_move(p_id::bigint)
    when 'purchase' then finance._post_purchase(p_id::bigint) when 'purchase_pay' then finance._post_purchase_pay(p_id::bigint)
    when 'supplier_invoice' then finance._post_invoice(p_id::uuid) when 'finance_payment' then finance._post_finance_payment(p_id::uuid)
    else false end;
end $$;

-- Runs one posting in its own sub-transaction. A failure is queued for the Accountant and never raised to whoever triggered it.
-- Returns 1 = journal created, 0 = nothing to do, -1 = failed and queued.
create function finance._try_post(p_type text, p_id text, p_loc bigint) returns integer
language plpgsql security definer set search_path = public, finance as $$
declare v boolean;
begin
  begin
    v := finance._post_one(p_type, p_id);
    update finance.posting_errors set resolved_at = now() where source_type = p_type and source_id = p_id and resolved_at is null;
    return case when v then 1 else 0 end;
  exception when others then
    if not exists (select 1 from finance.posting_errors where source_type = p_type and source_id = p_id and resolved_at is null) then
      perform finance._notify(finance._accountants(p_loc), 'A posting needs attention', p_type || ' ' || p_id || ': ' || sqlerrm, null, null, p_loc);
    end if;
    insert into finance.posting_errors (source_type, source_id, location_id, error) values (p_type, p_id, p_loc, sqlerrm)
    on conflict (source_type, source_id) where resolved_at is null do update set error = excluded.error, created_at = now();
    return -1;
  end;
end $$;

/* ---------- finance-module events post as they happen (once a go-live date is set) ---------- */
create function finance._auto_post_invoice() returns trigger language plpgsql security definer set search_path = public, finance as $$
begin if finance._go_live() is not null then perform finance._try_post('supplier_invoice', new.id::text, new.location_id); end if; return new; end $$;
create trigger post_invoice after update of status on finance.supplier_invoices for each row when (new.status = 'verified' and old.status is distinct from 'verified') execute function finance._auto_post_invoice();
create function finance._auto_post_payment() returns trigger language plpgsql security definer set search_path = public, finance as $$
begin if finance._go_live() is not null then perform finance._try_post('finance_payment', new.id::text, new.location_id); end if; return new; end $$;
create trigger post_payment after insert on finance.payments for each row when (new.status = 'successful') execute function finance._auto_post_payment();

/* =====================================================================
   WHAT THE ACCOUNTANT USES
   ===================================================================== */
create function public.finance_posting_preview(p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare tz constant text := 'Africa/Kampala'; v_live date := finance._go_live(); v_from date; v_locs bigint[]; v_days jsonb := '[]'::jsonb; r record; s jsonb; l jsonb;
        v_src jsonb := '{}'::jsonb; v_led jsonb; v_unposted jsonb; v_errs jsonb;
begin
  if not finance.is_finance_user() then raise exception 'Not authorised'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > 93 then raise exception 'Choose at most about three months at a time'; end if;
  select coalesce(array_agg(x.id), '{}') into v_locs from public.locations x where x.active and finance.can_access_branch(x.id) and (p_location is null or x.id = p_location);
  v_from := greatest(p_from, coalesce(v_live, p_from));
  if v_live is not null and v_from <= p_to then
    for r in select distinct a.loc, a.d from (
               select o.location_id as loc, (o.completed_at at time zone tz)::date as d from public.orders o where o.status = 'completed' and o.completed_at is not null
               union select o.location_id, (p.created_at at time zone tz)::date from public.payments p join public.orders o on o.id = p.order_id
               union select o.location_id, (rf.created_at at time zone tz)::date from public.refunds rf join public.orders o on o.id = rf.order_id) a
             where a.loc = any (v_locs) and a.d between v_from and p_to order by a.d, a.loc loop
      s := (finance._pos_day(r.loc, r.d))->'stats'; l := finance._pos_day_lines(r.loc, r.d);
      v_days := v_days || jsonb_build_array(s || jsonb_build_object('location_id', r.loc, 'branch', (select name from public.locations where id = r.loc), 'date', r.d, 'pending', jsonb_array_length(l) > 0));
    end loop;
  end if;
  -- source totals for the range, and what the posted summary journals carry for the same days
  select jsonb_build_object('sales', coalesce(sum((d->>'sales')::numeric), 0), 'delivery', coalesce(sum((d->>'delivery')::numeric), 0), 'payments', coalesce(sum((d->>'payments')::numeric), 0),
                            'refunds', coalesce(sum((d->>'refunds')::numeric), 0), 'cogs', coalesce(sum((d->>'cogs')::numeric), 0)) into v_src from jsonb_array_elements(v_days) d;
  select jsonb_build_object('sales', coalesce(-sum(l2.debit - l2.credit) filter (where a.system_key = 'sales_revenue'), 0), 'delivery', coalesce(-sum(l2.debit - l2.credit) filter (where a.system_key = 'delivery_revenue'), 0),
                            'refunds', coalesce(sum(l2.debit - l2.credit) filter (where a.system_key = 'sales_refunds'), 0), 'cogs', coalesce(sum(l2.debit - l2.credit) filter (where a.system_key = 'cogs'), 0)) into v_led
    from finance.journal_lines l2 join finance.journal_entries e on e.id = l2.entry_id and e.status = 'posted' and e.source_type = 'pos_day'
    join finance.chart_of_accounts a on a.id = l2.account_id where e.entry_date between v_from and p_to and l2.location_id = any (v_locs);
  select jsonb_build_object(
    'cash_sessions', (select count(*) from public.cash_sessions s2 where s2.status = 'closed' and coalesce(s2.variance, 0) <> 0 and s2.location_id = any (v_locs) and (s2.closed_at at time zone tz)::date between v_from and p_to and not finance._posted('cash_session', s2.id::text)),
    'cash_movements', (select count(*) from public.cash_movements m join public.cash_sessions s2 on s2.id = m.session_id where s2.location_id = any (v_locs) and (m.created_at at time zone tz)::date between v_from and p_to and not finance._posted('cash_move', m.id::text)),
    'purchases', (select count(*) from public.purchases pu where pu.total > 0 and finance._purchase_loc(pu.id) = any (v_locs) and (pu.created_at at time zone tz)::date between v_from and p_to and not finance._posted('purchase', pu.id::text)),
    'purchase_payments', (select count(*) from public.purchase_payments pp where finance._purchase_loc(pp.purchase_id) = any (v_locs) and (pp.created_at at time zone tz)::date between v_from and p_to and not finance._posted('purchase_pay', pp.id::text)),
    'invoices', (select count(*) from finance.supplier_invoices i where i.location_id = any (v_locs) and i.status in ('verified', 'partially_paid', 'paid') and i.invoice_date between v_from and p_to and not finance._posted('supplier_invoice', i.id::text)),
    'payments', (select count(*) from finance.payments p where p.location_id = any (v_locs) and p.status = 'successful' and p.payment_date between v_from and p_to and not finance._posted('finance_payment', p.id::text))) into v_unposted;
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'source_type', e.source_type, 'source_id', e.source_id, 'error', e.error, 'created_at', e.created_at) order by e.created_at desc), '[]'::jsonb) into v_errs
    from (select * from finance.posting_errors where resolved_at is null and (location_id is null or location_id = any (v_locs)) order by created_at desc limit 25) e;
  return jsonb_build_object('go_live', v_live, 'effective_from', case when v_live is null then null else v_from end, 'days', v_days, 'source', v_src, 'ledger', v_led, 'unposted', v_unposted, 'errors', v_errs);
end $$;

create function public.finance_post_range(p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare tz constant text := 'Africa/Kampala'; v_live date := finance._go_live(); v_from date; v_locs bigint[]; r record;
        n_days int := 0; n_cash int := 0; n_pur int := 0; n_inv int := 0; n_pay int := 0; n_err int := 0; res int;
begin
  select coalesce(array_agg(x.id), '{}') into v_locs from public.locations x where x.active and finance._accountant_at(x.id) and (p_location is null or x.id = p_location);
  if cardinality(v_locs) = 0 then raise exception 'Only the Accountant can post to the ledger, and only for their own branches'; end if;
  if v_live is null then raise exception 'The Owner must set the ledger go-live date first'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > 93 then raise exception 'Choose at most about three months at a time'; end if;
  v_from := greatest(p_from, v_live);
  if v_from > p_to then return jsonb_build_object('pos_days', 0, 'cash', 0, 'purchases', 0, 'invoices', 0, 'payments', 0, 'errors', 0, 'note', 'Nothing before the go-live date is posted'); end if;

  for r in select distinct a.loc, a.d from (
             select o.location_id as loc, (o.completed_at at time zone tz)::date as d from public.orders o where o.status = 'completed' and o.completed_at is not null
             union select o.location_id, (p.created_at at time zone tz)::date from public.payments p join public.orders o on o.id = p.order_id
             union select o.location_id, (rf.created_at at time zone tz)::date from public.refunds rf join public.orders o on o.id = rf.order_id) a
           where a.loc = any (v_locs) and a.d between v_from and p_to order by a.d, a.loc loop
    res := finance._try_post('pos_day', r.loc || ':' || r.d, r.loc); if res = 1 then n_days := n_days + 1; elsif res = -1 then n_err := n_err + 1; end if;
  end loop;
  for r in select s.id, s.location_id from public.cash_sessions s where s.status = 'closed' and coalesce(s.variance, 0) <> 0 and s.location_id = any (v_locs) and (s.closed_at at time zone tz)::date between v_from and p_to loop
    res := finance._try_post('cash_session', r.id::text, r.location_id); if res = 1 then n_cash := n_cash + 1; elsif res = -1 then n_err := n_err + 1; end if;
  end loop;
  for r in select m.id, s.location_id from public.cash_movements m join public.cash_sessions s on s.id = m.session_id where s.location_id = any (v_locs) and (m.created_at at time zone tz)::date between v_from and p_to loop
    res := finance._try_post('cash_move', r.id::text, r.location_id); if res = 1 then n_cash := n_cash + 1; elsif res = -1 then n_err := n_err + 1; end if;
  end loop;
  for r in select pu.id, finance._purchase_loc(pu.id) as loc from public.purchases pu where pu.total > 0 and finance._purchase_loc(pu.id) = any (v_locs) and (pu.created_at at time zone tz)::date between v_from and p_to loop
    res := finance._try_post('purchase', r.id::text, r.loc); if res = 1 then n_pur := n_pur + 1; elsif res = -1 then n_err := n_err + 1; end if;
  end loop;
  for r in select pp.id, finance._purchase_loc(pp.purchase_id) as loc from public.purchase_payments pp where finance._purchase_loc(pp.purchase_id) = any (v_locs) and (pp.created_at at time zone tz)::date between v_from and p_to loop
    res := finance._try_post('purchase_pay', r.id::text, r.loc); if res = 1 then n_pur := n_pur + 1; elsif res = -1 then n_err := n_err + 1; end if;
  end loop;
  for r in select i.id, i.location_id from finance.supplier_invoices i where i.location_id = any (v_locs) and i.status in ('verified', 'partially_paid', 'paid') and i.invoice_date between v_from and p_to loop
    res := finance._try_post('supplier_invoice', r.id::text, r.location_id); if res = 1 then n_inv := n_inv + 1; elsif res = -1 then n_err := n_err + 1; end if;
  end loop;
  for r in select p.id, p.location_id from finance.payments p where p.location_id = any (v_locs) and p.status = 'successful' and p.payment_date between v_from and p_to loop
    res := finance._try_post('finance_payment', r.id::text, r.location_id); if res = 1 then n_pay := n_pay + 1; elsif res = -1 then n_err := n_err + 1; end if;
  end loop;
  return jsonb_build_object('pos_days', n_days, 'cash', n_cash, 'purchases', n_pur, 'invoices', n_inv, 'payments', n_pay, 'errors', n_err, 'from', v_from, 'to', p_to);
end $$;

create function public.finance_retry_postings() returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare r record; n_ok int := 0; n_fail int := 0; res int;
begin
  if not finance.is_accountant() then raise exception 'Only the Accountant can retry postings'; end if;
  for r in select source_type, source_id, location_id from finance.posting_errors where resolved_at is null and (location_id is null or finance._accountant_at(location_id)) loop
    res := finance._try_post(r.source_type, r.source_id, r.location_id); if res >= 0 then n_ok := n_ok + 1; else n_fail := n_fail + 1; end if;
  end loop;
  return jsonb_build_object('cleared', n_ok, 'still_failing', n_fail);
end $$;

/* ---------- inter-branch stock transfers (by value: stock itself is not counted per branch) ---------- */
create function public.finance_inter_branch_transfer(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_from bigint := nullif(p->>'from_location_id', '')::bigint; v_to bigint := nullif(p->>'to_location_id', '')::bigint; v_amt numeric := nullif(p->>'amount', '')::numeric;
        v_date date := coalesce(nullif(p->>'transfer_date', '')::date, public.cafe_today()); v_desc text := trim(coalesce(p->>'description', '')); v_id uuid; v_num text; v_out uuid; v_in uuid;
begin
  if v_from is null or v_to is null or v_from = v_to then raise exception 'Choose two different branches'; end if;
  if not (finance._accountant_at(v_from) and finance._accountant_at(v_to)) then raise exception 'Only an Accountant with access to both branches can record a transfer'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'Enter the value of the stock moved'; end if;
  if v_desc = '' then raise exception 'Say what was moved'; end if;
  insert into finance.inter_branch_transfers (from_location_id, to_location_id, amount, transfer_date, description, created_by) values (v_from, v_to, v_amt, v_date, v_desc, auth.uid()) returning id, number into v_id, v_num;
  v_out := finance._post_source('ibt', v_id || ':out', v_date, v_from, 'adjustment', v_num, 'Stock sent: ' || v_desc,
    jsonb_build_array(jsonb_build_object('key', 'interbranch_clearing', 'debit', v_amt), jsonb_build_object('key', 'inventory', 'credit', v_amt)));
  v_in := finance._post_source('ibt', v_id || ':in', v_date, v_to, 'adjustment', v_num, 'Stock received: ' || v_desc,
    jsonb_build_array(jsonb_build_object('key', 'inventory', 'debit', v_amt), jsonb_build_object('key', 'interbranch_clearing', 'credit', v_amt)));
  update finance.inter_branch_transfers set journal_out = v_out, journal_in = v_in where id = v_id;
  return v_id;
end $$;

create function public.finance_transfer_list(p_limit integer default 20, p_offset integer default 0) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select jsonb_build_object('total', coalesce(max(x.total), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total' order by x.transfer_date desc, x.number desc), '[]'::jsonb)) from (
    select t.id, t.number, t.transfer_date, t.amount, t.description, (select name from public.locations where id = t.from_location_id) as from_branch,
           (select name from public.locations where id = t.to_location_id) as to_branch, count(*) over () as total
      from finance.inter_branch_transfers t order by t.transfer_date desc, t.number desc limit least(greatest(coalesce(p_limit, 20), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x
$$;

/* ---------- execute privileges ---------- */
revoke execute on all functions in schema finance from public, anon;
grant execute on all functions in schema finance to authenticated;
revoke execute on function finance._owners(), finance._accountants(bigint), finance._grantees(text, bigint), finance._notify(uuid[], text, text, text, uuid, bigint),
  finance._budget_pos(uuid, uuid), finance._budget_exceeded(uuid), finance.next_number(text), finance._progress_requisition(uuid), finance._match_invoice(uuid),
  finance._post_source(text, text, date, bigint, text, text, text, jsonb), finance._ledger_balance(uuid, bigint, date),
  finance._go_live(), finance._purchase_loc(bigint), finance._posted(text, text), finance._pos_day(bigint, date), finance._pos_day_lines(bigint, date),
  finance._post_pos_day(bigint, date), finance._post_cash_session(bigint), finance._post_cash_move(bigint), finance._post_purchase(bigint), finance._post_purchase_pay(bigint),
  finance._post_invoice(uuid), finance._post_finance_payment(uuid), finance._post_one(text, text), finance._try_post(text, text, bigint) from authenticated;
do $g$ declare f text; begin
  foreach f in array array['finance_set_setting(text, text)', 'finance_posting_preview(date, date, bigint)', 'finance_post_range(date, date, bigint)', 'finance_retry_postings()',
                           'finance_inter_branch_transfer(jsonb)', 'finance_transfer_list(integer, integer)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $g$;
