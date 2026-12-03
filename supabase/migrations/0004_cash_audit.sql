-- Breen Cafe · cash drawer shifts, end-of-day report and tamper-proof audit log.
-- Run after 0001, 0002 and 0003.  Amounts are whole UGX (bigint).

/* =====================================================================
   1. AUDIT LOG  (append-only: nobody can edit or delete rows, not even the owner)
   ===================================================================== */
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  user_name text not null default '',
  action text not null,          -- e.g. 'menu.price', 'refund.create', 'cash.close'
  entity text not null,          -- e.g. 'menu_item', 'order', 'cash_session'
  entity_id text not null default '',
  summary text not null default '',
  detail jsonb not null default '{}'
);
create index audit_at_idx on public.audit_log (at desc);
create index audit_action_idx on public.audit_log (action);

alter table public.audit_log enable row level security;
create policy audit_read on public.audit_log for select to authenticated
  using (public.my_role() in ('owner','manager'));
-- no insert / update / delete policies: rows are written only by the trigger functions below

create function public._audit_immutable() returns trigger language plpgsql as $$
begin raise exception 'The activity log cannot be changed'; end $$;
create trigger audit_log_immutable before update or delete on public.audit_log
  for each row execute function public._audit_immutable();

create function public._audit(p_action text, p_entity text, p_id text, p_summary text, p_detail jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select name into v_name from public.profiles where id = auth.uid();
  insert into public.audit_log (user_id, user_name, action, entity, entity_id, summary, detail)
  values (auth.uid(), coalesce(v_name, 'System'), p_action, p_entity, coalesce(p_id, ''), p_summary, coalesce(p_detail, '{}'));
end $$;

/* ---- menu: new items, deletions, price / cost / availability changes ---- */
create function public._audit_menu() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public._audit('menu.create', 'menu_item', new.id::text, 'Added ' || new.name || ' at UGX ' || new.price,
      jsonb_build_object('price', new.price, 'cost', new.cost));
  elsif tg_op = 'DELETE' then
    perform public._audit('menu.delete', 'menu_item', old.id::text, 'Deleted ' || old.name, jsonb_build_object('price', old.price));
  else
    if new.price <> old.price then
      perform public._audit('menu.price', 'menu_item', new.id::text, new.name || ' price UGX ' || old.price || ' to ' || new.price,
        jsonb_build_object('from', old.price, 'to', new.price));
    end if;
    if new.cost <> old.cost then
      perform public._audit('menu.cost', 'menu_item', new.id::text, new.name || ' cost UGX ' || old.cost || ' to ' || new.cost,
        jsonb_build_object('from', old.cost, 'to', new.cost));
    end if;
    if new.available <> old.available then
      perform public._audit('menu.availability', 'menu_item', new.id::text,
        new.name || case when new.available then ' put back on the menu' else ' hidden from the menu' end, '{}');
    end if;
  end if;
  return null;
end $$;
create trigger audit_menu after insert or update or delete on public.menu_items
  for each row execute function public._audit_menu();

/* ---- staff: role and active changes ---- */
create function public._audit_profiles() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    -- set up by the create-staff function (service role)
    perform public._audit('staff.create', 'profile', new.id::text, 'Staff account set up: ' || new.name || ' as ' || new.role,
      jsonb_build_object('role', new.role));
    return null;
  end if;
  if new.role is distinct from old.role then
    perform public._audit('staff.role', 'profile', new.id::text, new.name || ' changed from ' || old.role || ' to ' || new.role,
      jsonb_build_object('from', old.role, 'to', new.role));
  end if;
  if new.active is distinct from old.active then
    perform public._audit('staff.active', 'profile', new.id::text,
      new.name || case when new.active then ' reactivated' else ' deactivated' end, '{}');
  end if;
  return null;
end $$;
create trigger audit_profiles after update of role, active on public.profiles
  for each row when (old.role is distinct from new.role or old.active is distinct from new.active)
  execute function public._audit_profiles();

/* ---- settings ---- */
create function public._audit_settings() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.value is not distinct from old.value then return null; end if;
  perform public._audit('settings.update', 'setting', new.key, 'Changed ' || replace(new.key, '_', ' '),
    jsonb_build_object('from', case when tg_op = 'UPDATE' then old.value end, 'to', new.value));
  return null;
end $$;
create trigger audit_settings after insert or update on public.settings
  for each row execute function public._audit_settings();

/* ---- orders: discounts and cancellations ---- */
create function public._audit_orders() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.discount_amount > 0 then
      perform public._audit('order.discount', 'order', new.id::text,
        'Discount of UGX ' || new.discount_amount || ' on ' || new.number,
        jsonb_build_object('amount', new.discount_amount, 'type', new.discount_type, 'value', new.discount_value, 'reason', new.discount_reason));
    end if;
  else
    if new.status = 'cancelled' and old.status <> 'cancelled' then
      perform public._audit('order.cancel', 'order', new.id::text, 'Cancelled ' || new.number || ' (UGX ' || new.total || ')',
        jsonb_build_object('total', new.total));
    end if;
    if new.discount_amount <> old.discount_amount then
      perform public._audit('order.discount', 'order', new.id::text,
        'Discount on ' || new.number || ' changed from UGX ' || old.discount_amount || ' to ' || new.discount_amount,
        jsonb_build_object('from', old.discount_amount, 'to', new.discount_amount, 'reason', new.discount_reason));
    end if;
  end if;
  return null;
end $$;
create trigger audit_orders after insert or update on public.orders
  for each row execute function public._audit_orders();

/* ---- refunds ---- */
create function public._audit_refunds() returns trigger language plpgsql security definer set search_path = public as $$
declare v_num text;
begin
  select number into v_num from public.orders where id = new.order_id;
  perform public._audit('refund.create', 'order', new.order_id::text,
    'Refunded UGX ' || new.amount || ' (' || new.method || ') on ' || coalesce(v_num, 'an order'),
    jsonb_build_object('amount', new.amount, 'method', new.method, 'reason', new.reason));
  return null;
end $$;
create trigger audit_refunds after insert on public.refunds
  for each row execute function public._audit_refunds();

/* ---- stock counts / adjustments, supplier purchases and payments ---- */
create function public._audit_inventory() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public._audit('inventory.adjust', 'inventory', new.id::text,
    new.name || ' stock ' || old.current || ' to ' || new.current || ' ' || new.unit,
    jsonb_build_object('from', old.current, 'to', new.current));
  return null;
end $$;
create trigger audit_inventory after update of current on public.inventory
  for each row when (old.current is distinct from new.current)
  execute function public._audit_inventory();

create function public._audit_purchases() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public._audit('purchase.create', 'purchase', new.id::text, 'Recorded a supplier purchase of UGX ' || new.total,
    jsonb_build_object('total', new.total, 'paid', new.paid));
  return null;
end $$;
create trigger audit_purchases after insert on public.purchases
  for each row execute function public._audit_purchases();

create function public._audit_purchase_payments() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public._audit('purchase.payment', 'purchase', new.purchase_id::text, 'Paid a supplier UGX ' || new.amount,
    jsonb_build_object('amount', new.amount));
  return null;
end $$;
create trigger audit_purchase_payments after insert on public.purchase_payments
  for each row execute function public._audit_purchase_payments();

/* =====================================================================
   2. CASH DRAWER SHIFTS
   One shift is open at a time (one till). Expected cash =
   opening float + cash sales - cash refunds + pay-ins - pay-outs.
   Cash payments are already stored net of change, so the till balances.
   ===================================================================== */
create table public.cash_sessions (
  id bigint generated always as identity primary key,
  status text not null default 'open' check (status in ('open','closed')),
  opened_by uuid not null references public.profiles(id),
  opened_at timestamptz not null default now(),
  opening_float bigint not null default 0 check (opening_float >= 0),
  closed_by uuid references public.profiles(id),
  closed_at timestamptz,
  expected_cash bigint,
  counted_cash bigint,
  variance bigint,
  note text not null default ''
);
create unique index cash_one_open_shift on public.cash_sessions ((status)) where status = 'open';

create table public.cash_movements (
  id bigint generated always as identity primary key,
  session_id bigint not null references public.cash_sessions(id) on delete cascade,
  kind text not null check (kind in ('pay_in','pay_out')),
  amount bigint not null check (amount > 0),
  reason text not null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create index cash_movements_session_idx on public.cash_movements (session_id);

alter table public.cash_sessions enable row level security;
alter table public.cash_movements enable row level security;
create policy cash_sessions_read on public.cash_sessions for select to authenticated
  using (public.my_role() in ('owner','manager','cashier'));
create policy cash_movements_read on public.cash_movements for select to authenticated
  using (public.my_role() in ('owner','manager','cashier'));
-- all changes go through the functions below

/* Full numbers for one shift (live while open, frozen once closed). */
create function public._cash_report(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  s public.cash_sessions%rowtype; v_end timestamptz;
  v_cash_in bigint; v_cash_ref bigint; v_pin bigint; v_pout bigint; v_expected bigint;
begin
  select * into s from public.cash_sessions where id = p_id;
  if not found then raise exception 'Shift not found'; end if;
  v_end := coalesce(s.closed_at, now());

  select coalesce(sum(amount), 0) into v_cash_in from public.payments
    where method = 'cash' and created_at >= s.opened_at and created_at <= v_end;
  select coalesce(sum(amount), 0) into v_cash_ref from public.refunds
    where method = 'cash' and created_at >= s.opened_at and created_at <= v_end;
  select coalesce(sum(amount) filter (where kind = 'pay_in'), 0), coalesce(sum(amount) filter (where kind = 'pay_out'), 0)
    into v_pin, v_pout from public.cash_movements where session_id = s.id;
  v_expected := s.opening_float + v_cash_in - v_cash_ref + v_pin - v_pout;

  return jsonb_build_object(
    'id', s.id, 'status', s.status, 'opened_at', s.opened_at, 'closed_at', s.closed_at,
    'opened_by', (select name from public.profiles where id = s.opened_by),
    'closed_by', (select name from public.profiles where id = s.closed_by),
    'opening_float', s.opening_float, 'cash_sales', v_cash_in, 'cash_refunds', v_cash_ref,
    'pay_ins', v_pin, 'pay_outs', v_pout,
    'expected_cash', case when s.status = 'closed' then s.expected_cash else v_expected end,
    'counted_cash', s.counted_cash, 'variance', s.variance, 'note', s.note,
    'by_method', coalesce((
      select jsonb_agg(jsonb_build_object('method', method, 'count', n, 'collected', c) order by method)
      from (select method, count(*) n, sum(amount) c from public.payments
            where created_at >= s.opened_at and created_at <= v_end group by method) x), '[]'::jsonb),
    'refunds_by_method', coalesce((
      select jsonb_agg(jsonb_build_object('method', method, 'count', n, 'amount', c) order by method)
      from (select method, count(*) n, sum(amount) c from public.refunds
            where created_at >= s.opened_at and created_at <= v_end group by method) x), '[]'::jsonb),
    'orders', (select count(*) from public.orders where created_at >= s.opened_at and created_at <= v_end and status <> 'cancelled'),
    'gross_sales', (select coalesce(sum(total), 0) from public.orders where created_at >= s.opened_at and created_at <= v_end and status <> 'cancelled'),
    'discounts', (select coalesce(sum(discount_amount), 0) from public.orders where created_at >= s.opened_at and created_at <= v_end and status <> 'cancelled'),
    'movements', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'amount', m.amount, 'reason', m.reason, 'at', m.created_at, 'by', p.name) order by m.id)
      from public.cash_movements m join public.profiles p on p.id = m.created_by where m.session_id = s.id), '[]'::jsonb)
  );
end $$;

create function public.cash_current() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_id bigint;
begin
  perform public.require_role('owner','manager','cashier');
  select id into v_id from public.cash_sessions where status = 'open';
  if v_id is null then return null; end if;
  return public._cash_report(v_id);
end $$;

create function public.cash_open(p_float bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_float bigint := coalesce(p_float, 0);
begin
  perform public.require_role('owner','manager','cashier');
  if v_float < 0 then raise exception 'The opening float cannot be negative'; end if;
  if exists (select 1 from public.cash_sessions where status = 'open') then raise exception 'A shift is already open'; end if;
  insert into public.cash_sessions (opened_by, opening_float) values (auth.uid(), v_float) returning id into v_id;
  perform public._audit('cash.open', 'cash_session', v_id::text, 'Opened the drawer with UGX ' || v_float, jsonb_build_object('float', v_float));
  return public._cash_report(v_id);
end $$;

create function public.cash_move(p_kind text, p_amount bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.cash_sessions%rowtype; r jsonb;
begin
  perform public.require_role('owner','manager','cashier');
  if p_kind not in ('pay_in','pay_out') then raise exception 'Unknown cash movement'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter an amount'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Say what the money is for'; end if;
  select * into s from public.cash_sessions where status = 'open' for update;
  if not found then raise exception 'Open the drawer first'; end if;
  r := public._cash_report(s.id);
  if p_kind = 'pay_out' and p_amount > (r->>'expected_cash')::bigint then
    raise exception 'There is only UGX % in the drawer', (r->>'expected_cash');
  end if;
  insert into public.cash_movements (session_id, kind, amount, reason, created_by)
    values (s.id, p_kind, p_amount, btrim(p_reason), auth.uid());
  perform public._audit('cash.' || p_kind, 'cash_session', s.id::text,
    case when p_kind = 'pay_in' then 'Put UGX ' else 'Took out UGX ' end || p_amount || ' ' ||
    case when p_kind = 'pay_in' then 'into' else 'from' end || ' the drawer: ' || btrim(p_reason),
    jsonb_build_object('amount', p_amount, 'reason', btrim(p_reason)));
  return public._cash_report(s.id);
end $$;

create function public.cash_close(p_counted bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.cash_sessions%rowtype; r jsonb; v_exp bigint; v_var bigint;
begin
  perform public.require_role('owner','manager','cashier');
  if p_counted is null or p_counted < 0 then raise exception 'Enter the cash you counted'; end if;
  select * into s from public.cash_sessions where status = 'open' for update;
  if not found then raise exception 'There is no open shift to close'; end if;
  r := public._cash_report(s.id);
  v_exp := (r->>'expected_cash')::bigint;
  v_var := p_counted - v_exp;
  if v_var <> 0 and btrim(coalesce(p_note, '')) = '' then
    raise exception 'Add a note explaining the difference of UGX %', v_var;
  end if;
  update public.cash_sessions
    set status = 'closed', closed_by = auth.uid(), closed_at = now(),
        expected_cash = v_exp, counted_cash = p_counted, variance = v_var, note = btrim(coalesce(p_note, ''))
    where id = s.id;
  perform public._audit('cash.close', 'cash_session', s.id::text,
    'Closed the drawer: counted UGX ' || p_counted || case when v_var = 0 then ' (balanced)' else ' (' || case when v_var > 0 then 'over' else 'short' end || ' by UGX ' || abs(v_var) || ')' end,
    jsonb_build_object('expected', v_exp, 'counted', p_counted, 'variance', v_var, 'note', btrim(coalesce(p_note, ''))));
  return public._cash_report(s.id);
end $$;

create function public.cash_history(p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('owner','manager');
  return coalesce((
    select jsonb_agg(public._cash_report(x.id) order by x.id desc)
    from (select id from public.cash_sessions where status = 'closed' order by id desc limit least(coalesce(p_limit, 30), 100)) x
  ), '[]'::jsonb);
end $$;

/* =====================================================================
   3. WHO MAY CALL WHAT
   ===================================================================== */
revoke all on function
  public._audit(text, text, text, text, jsonb), public._cash_report(bigint),
  public.cash_current(), public.cash_open(bigint), public.cash_move(text, bigint, text),
  public.cash_close(bigint, text), public.cash_history(integer)
  from public, anon, authenticated;
grant execute on function
  public.cash_current(), public.cash_open(bigint), public.cash_move(text, bigint, text),
  public.cash_close(bigint, text), public.cash_history(integer)
  to authenticated;
