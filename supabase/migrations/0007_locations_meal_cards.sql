-- Breen Cafe · three locations (Naalya, Gayaza, Jinja) and numbered meal cards for students and staff.
-- Run after 0006. Existing orders, shifts and school-meal counts are assigned to the FIRST location (Naalya).
-- If your existing data belongs to another branch, change the order of the three rows inserted below before running.

/* =====================================================================
   1. LOCATIONS
   ===================================================================== */
create table public.locations (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^[A-Z]{3}$'),     -- prefix on meal card numbers
  name text not null unique,
  sort integer not null default 0,
  active boolean not null default true
);
insert into public.locations (code, name, sort) values ('NAA', 'Naalya', 1), ('GAY', 'Gayaza', 2), ('JIN', 'Jinja', 3);

alter table public.locations enable row level security;
create policy locations_read on public.locations for select to authenticated using (true);    -- customers pick a branch too
create policy locations_owner on public.locations for all to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');

create function public.default_location() returns bigint
language sql stable security definer set search_path = public as $$
  select id from public.locations where active order by sort, id limit 1
$$;

-- each person's "working location": staff are assigned by the owner, managers and the owner can switch, customers choose a branch
alter table public.profiles add column location_id bigint references public.locations(id) default public.default_location();

create function public.my_location() returns bigint
language sql stable security definer set search_path = public as $$
  select location_id from public.profiles where id = auth.uid() and active
$$;

create function public.cafe_today() returns date
language sql stable as $$ select (now() at time zone 'Africa/Kampala')::date $$;

create function public.set_my_location(p_location bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text;
begin
  select role into v_role from public.profiles where id = auth.uid() and active;
  if v_role is null then raise exception 'Please sign in again'; end if;
  if v_role not in ('owner', 'manager', 'client') then raise exception 'Ask the owner to change your location'; end if;
  select name into v_name from public.locations where id = p_location and active;
  if v_name is null then raise exception 'Unknown location'; end if;
  update public.profiles set location_id = p_location where id = auth.uid();
  if v_role <> 'client' then
    perform public._audit('staff.location', 'profile', auth.uid()::text, 'Switched working location to ' || v_name, jsonb_build_object('location', p_location));
  end if;
end $$;

/* ---- orders belong to the location where they were rung up ---- */
alter table public.orders add column location_id bigint references public.locations(id);
update public.orders set location_id = public.default_location() where location_id is null;
alter table public.orders alter column location_id set not null;
create index orders_location_idx on public.orders (location_id, created_at);

create function public._orders_set_location() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.location_id is null then
    new.location_id := coalesce((select location_id from public.profiles where id = coalesce(new.created_by, auth.uid())), public.default_location());
  end if;
  return new;
end $$;
create trigger orders_set_location before insert on public.orders
  for each row execute function public._orders_set_location();

-- Cashiers, waiters and kitchen staff only see their own location. Owner and managers see all; customers see their own orders.
create policy orders_location_scope on public.orders as restrictive for select to authenticated
  using (public.my_role() in ('owner', 'manager') or customer_id = auth.uid() or location_id = public.my_location());
create policy order_items_location_scope on public.order_items as restrictive for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_items.order_id));
create policy payments_location_scope on public.payments as restrictive for select to authenticated
  using (exists (select 1 from public.orders o where o.id = payments.order_id));
create policy refunds_location_scope on public.refunds as restrictive for select to authenticated
  using (exists (select 1 from public.orders o where o.id = refunds.order_id));

/* ---- staff location changes are audited (re-create the profile audit trigger) ---- */
drop trigger if exists audit_profiles on public.profiles;
create or replace function public._audit_profiles() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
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
  if new.location_id is distinct from old.location_id and new.role <> 'client' then
    perform public._audit('staff.location', 'profile', new.id::text,
      new.name || ' moved to ' || coalesce((select name from public.locations where id = new.location_id), 'no location'),
      jsonb_build_object('from', old.location_id, 'to', new.location_id));
  end if;
  return null;
end $$;
create trigger audit_profiles after update of role, active, location_id on public.profiles
  for each row when (old.role is distinct from new.role or old.active is distinct from new.active
                     or (old.location_id is distinct from new.location_id and new.role <> 'client'))
  execute function public._audit_profiles();

/* ---- sales by location (owner and managers) ---- */
create function public.location_sales(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_from timestamptz; v_to timestamptz;
begin
  perform public.require_role('owner', 'manager');
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  v_from := p_from::timestamp at time zone 'Africa/Kampala';
  v_to := (p_to + 1)::timestamp at time zone 'Africa/Kampala';
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'location_id', l.id, 'name', l.name,
      'orders', coalesce(o.n, 0), 'gross', coalesce(o.gross, 0), 'refunds', coalesce(r.refunds, 0),
      'net', coalesce(o.gross, 0) - coalesce(r.refunds, 0)) order by l.sort, l.id)
    from public.locations l
    left join (select location_id, count(*) n, sum(total) gross from public.orders
               where status <> 'cancelled' and created_at >= v_from and created_at < v_to group by location_id) o on o.location_id = l.id
    left join (select ord.location_id, sum(rf.amount) refunds from public.refunds rf join public.orders ord on ord.id = rf.order_id
               where rf.created_at >= v_from and rf.created_at < v_to group by ord.location_id) r on r.location_id = l.id
    where l.active
  ), '[]'::jsonb);
end $$;

/* =====================================================================
   2. CASH DRAWER: one open shift per location
   ===================================================================== */
alter table public.cash_sessions add column location_id bigint references public.locations(id);
update public.cash_sessions set location_id = public.default_location() where location_id is null;
alter table public.cash_sessions alter column location_id set not null;
drop index if exists public.cash_one_open_shift;
create unique index cash_one_open_shift on public.cash_sessions (location_id) where status = 'open';

create or replace function public._cash_report(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  s public.cash_sessions%rowtype; v_end timestamptz;
  v_cash_in bigint; v_cash_ref bigint; v_pin bigint; v_pout bigint; v_expected bigint;
begin
  select * into s from public.cash_sessions where id = p_id;
  if not found then raise exception 'Shift not found'; end if;
  v_end := coalesce(s.closed_at, now());

  select coalesce(sum(p.amount), 0) into v_cash_in from public.payments p join public.orders o on o.id = p.order_id
    where p.method = 'cash' and o.location_id = s.location_id and p.created_at >= s.opened_at and p.created_at <= v_end;
  select coalesce(sum(r.amount), 0) into v_cash_ref from public.refunds r join public.orders o on o.id = r.order_id
    where r.method = 'cash' and o.location_id = s.location_id and r.created_at >= s.opened_at and r.created_at <= v_end;
  select coalesce(sum(amount) filter (where kind = 'pay_in'), 0), coalesce(sum(amount) filter (where kind = 'pay_out'), 0)
    into v_pin, v_pout from public.cash_movements where session_id = s.id;
  v_expected := s.opening_float + v_cash_in - v_cash_ref + v_pin - v_pout;

  return jsonb_build_object(
    'id', s.id, 'status', s.status, 'opened_at', s.opened_at, 'closed_at', s.closed_at,
    'location_id', s.location_id, 'location', (select name from public.locations where id = s.location_id),
    'opened_by', (select name from public.profiles where id = s.opened_by),
    'closed_by', (select name from public.profiles where id = s.closed_by),
    'opening_float', s.opening_float, 'cash_sales', v_cash_in, 'cash_refunds', v_cash_ref,
    'pay_ins', v_pin, 'pay_outs', v_pout,
    'expected_cash', case when s.status = 'closed' then s.expected_cash else v_expected end,
    'counted_cash', s.counted_cash, 'variance', s.variance, 'note', s.note,
    'by_method', coalesce((
      select jsonb_agg(jsonb_build_object('method', x.method, 'count', x.n, 'collected', x.c) order by x.method)
      from (select p.method, count(*) n, sum(p.amount) c from public.payments p join public.orders o on o.id = p.order_id
            where o.location_id = s.location_id and p.created_at >= s.opened_at and p.created_at <= v_end group by p.method) x), '[]'::jsonb),
    'refunds_by_method', coalesce((
      select jsonb_agg(jsonb_build_object('method', x.method, 'count', x.n, 'amount', x.c) order by x.method)
      from (select r.method, count(*) n, sum(r.amount) c from public.refunds r join public.orders o on o.id = r.order_id
            where o.location_id = s.location_id and r.created_at >= s.opened_at and r.created_at <= v_end group by r.method) x), '[]'::jsonb),
    'orders', (select count(*) from public.orders where location_id = s.location_id and created_at >= s.opened_at and created_at <= v_end and status <> 'cancelled'),
    'gross_sales', (select coalesce(sum(total), 0) from public.orders where location_id = s.location_id and created_at >= s.opened_at and created_at <= v_end and status <> 'cancelled'),
    'discounts', (select coalesce(sum(discount_amount), 0) from public.orders where location_id = s.location_id and created_at >= s.opened_at and created_at <= v_end and status <> 'cancelled'),
    'movements', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'amount', m.amount, 'reason', m.reason, 'at', m.created_at, 'by', p.name) order by m.id)
      from public.cash_movements m join public.profiles p on p.id = m.created_by where m.session_id = s.id), '[]'::jsonb)
  );
end $$;

create or replace function public.cash_current() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_id bigint;
begin
  perform public.require_role('owner','manager','cashier');
  select id into v_id from public.cash_sessions where status = 'open' and location_id = public.my_location();
  if v_id is null then return null; end if;
  return public._cash_report(v_id);
end $$;

create or replace function public.cash_open(p_float bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_float bigint := coalesce(p_float, 0); v_loc bigint := public.my_location(); v_name text;
begin
  perform public.require_role('owner','manager','cashier');
  if v_loc is null then raise exception 'Your account has no location. Ask the owner to assign one.'; end if;
  if v_float < 0 then raise exception 'The opening float cannot be negative'; end if;
  if exists (select 1 from public.cash_sessions where status = 'open' and location_id = v_loc) then raise exception 'A shift is already open at this location'; end if;
  select name into v_name from public.locations where id = v_loc;
  insert into public.cash_sessions (opened_by, opening_float, location_id) values (auth.uid(), v_float, v_loc) returning id into v_id;
  perform public._audit('cash.open', 'cash_session', v_id::text, 'Opened the ' || v_name || ' drawer with UGX ' || v_float, jsonb_build_object('float', v_float, 'location', v_loc));
  return public._cash_report(v_id);
end $$;

create or replace function public.cash_move(p_kind text, p_amount bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.cash_sessions%rowtype; r jsonb;
begin
  perform public.require_role('owner','manager','cashier');
  if p_kind not in ('pay_in','pay_out') then raise exception 'Unknown cash movement'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter an amount'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Say what the money is for'; end if;
  select * into s from public.cash_sessions where status = 'open' and location_id = public.my_location() for update;
  if not found then raise exception 'Open the drawer first'; end if;
  r := public._cash_report(s.id);
  if p_kind = 'pay_out' and p_amount > (r->>'expected_cash')::bigint then
    raise exception 'There is only UGX % in the drawer', (r->>'expected_cash');
  end if;
  insert into public.cash_movements (session_id, kind, amount, reason, created_by)
    values (s.id, p_kind, p_amount, btrim(p_reason), auth.uid());
  perform public._audit('cash.' || p_kind, 'cash_session', s.id::text,
    case when p_kind = 'pay_in' then 'Put UGX ' else 'Took out UGX ' end || p_amount || ' ' ||
    case when p_kind = 'pay_in' then 'into' else 'from' end || ' the ' || (r->>'location') || ' drawer: ' || btrim(p_reason),
    jsonb_build_object('amount', p_amount, 'reason', btrim(p_reason)));
  return public._cash_report(s.id);
end $$;

create or replace function public.cash_close(p_counted bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.cash_sessions%rowtype; r jsonb; v_exp bigint; v_var bigint;
begin
  perform public.require_role('owner','manager','cashier');
  if p_counted is null or p_counted < 0 then raise exception 'Enter the cash you counted'; end if;
  select * into s from public.cash_sessions where status = 'open' and location_id = public.my_location() for update;
  if not found then raise exception 'There is no open shift to close at this location'; end if;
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
    'Closed the ' || (r->>'location') || ' drawer: counted UGX ' || p_counted || case when v_var = 0 then ' (balanced)' else ' (' || case when v_var > 0 then 'over' else 'short' end || ' by UGX ' || abs(v_var) || ')' end,
    jsonb_build_object('expected', v_exp, 'counted', p_counted, 'variance', v_var, 'note', btrim(coalesce(p_note, ''))));
  return public._cash_report(s.id);
end $$;

drop function if exists public.cash_history(integer);
create function public.cash_history(p_limit integer default 30, p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('owner','manager');
  return coalesce((
    select jsonb_agg(public._cash_report(x.id) order by x.id desc)
    from (select id from public.cash_sessions
          where status = 'closed' and (p_location is null or location_id = p_location)
          order by id desc limit least(coalesce(p_limit, 30), 100)) x
  ), '[]'::jsonb);
end $$;

/* =====================================================================
   3. SCHOOL MEALS BY LOCATION
   ===================================================================== */
alter table public.meal_logs add column location_id bigint references public.locations(id);
update public.meal_logs set location_id = public.default_location() where location_id is null;
alter table public.meal_logs alter column location_id set not null;
do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.meal_logs'::regclass and contype = 'u';
  if c is not null then execute format('alter table public.meal_logs drop constraint %I', c); end if;
end $$;
alter table public.meal_logs add constraint meal_logs_location_date_meal_class_key unique (location_id, serve_date, meal, class_name);
create policy meal_logs_location_scope on public.meal_logs as restrictive for select to authenticated
  using (public.my_role() in ('owner', 'manager') or location_id = public.my_location());

/* =====================================================================
   4. MEAL CARDS: every student and staff member gets a unique number (e.g. NAA-S0007, NAA-T0003)
   ===================================================================== */
create table public.meal_members (
  id bigint generated always as identity primary key,
  card_no text not null unique,
  location_id bigint not null references public.locations(id),
  holder_type text not null check (holder_type in ('student', 'staff')),
  full_name text not null check (char_length(btrim(full_name)) between 1 and 80),
  class_name text not null default '' check (char_length(class_name) <= 30),       -- students only
  has_breakfast boolean not null default true,
  has_lunch boolean not null default true,
  active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index meal_members_lookup_idx on public.meal_members (location_id, holder_type, active);

create table public.meal_card_counters (
  location_id bigint not null references public.locations(id),
  holder_type text not null check (holder_type in ('student', 'staff')),
  last integer not null default 0,
  primary key (location_id, holder_type)
);
alter table public.meal_card_counters enable row level security;     -- no policies: only the functions below touch it

create table public.meal_serves (
  id bigint generated always as identity primary key,
  member_id bigint not null references public.meal_members(id),
  location_id bigint not null references public.locations(id),
  serve_date date not null,
  meal text not null check (meal in ('breakfast', 'lunch')),
  served_by uuid not null references public.profiles(id),
  served_at timestamptz not null default now(),
  unique (member_id, serve_date, meal)                                  -- one breakfast and one lunch per person per day
);
create index meal_serves_day_idx on public.meal_serves (location_id, serve_date, meal);

alter table public.meal_members enable row level security;
alter table public.meal_serves enable row level security;
create policy meal_members_read on public.meal_members for select to authenticated
  using (public.my_role() in ('owner','manager','cashier','kitchen'));
create policy meal_members_scope on public.meal_members as restrictive for select to authenticated
  using (public.my_role() in ('owner','manager') or location_id = public.my_location());
create policy meal_members_update on public.meal_members for update to authenticated
  using (public.my_role() in ('owner','manager')) with check (public.my_role() in ('owner','manager'));
create policy meal_serves_read on public.meal_serves for select to authenticated
  using (public.my_role() in ('owner','manager','cashier','kitchen'));
create policy meal_serves_scope on public.meal_serves as restrictive for select to authenticated
  using (public.my_role() in ('owner','manager') or location_id = public.my_location());
-- cards are created by function (so numbers can never clash) and only certain columns can be edited directly
revoke insert, update, delete on public.meal_members from authenticated, anon;
grant update (full_name, class_name, has_breakfast, has_lunch, active, location_id) on public.meal_members to authenticated;
revoke insert, update, delete on public.meal_serves from authenticated, anon;

create function public._next_card_no(p_location bigint, p_type text) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text; v_n integer;
begin
  select code into v_code from public.locations where id = p_location;
  if v_code is null then raise exception 'Unknown location'; end if;
  insert into public.meal_card_counters (location_id, holder_type, last) values (p_location, p_type, 1)
    on conflict (location_id, holder_type) do update set last = public.meal_card_counters.last + 1
    returning last into v_n;
  return v_code || '-' || case p_type when 'student' then 'S' else 'T' end || lpad(v_n::text, 4, '0');
end $$;

create function public._meal_card_insert(p_location bigint, p_type text, p_name text, p_class text, p_breakfast boolean, p_lunch boolean)
returns public.meal_members language plpgsql security definer set search_path = public as $$
declare m public.meal_members;
begin
  if p_type not in ('student', 'staff') then raise exception 'Choose student or staff'; end if;
  if btrim(coalesce(p_name, '')) = '' then raise exception 'Enter the name'; end if;
  if not exists (select 1 from public.locations where id = p_location and active) then raise exception 'Choose a location'; end if;
  insert into public.meal_members (card_no, location_id, holder_type, full_name, class_name, has_breakfast, has_lunch, created_by)
  values (public._next_card_no(p_location, p_type), p_location, p_type, left(btrim(p_name), 80),
          case when p_type = 'student' then left(btrim(coalesce(p_class, '')), 30) else '' end,
          coalesce(p_breakfast, true), coalesce(p_lunch, true), auth.uid())
  returning * into m;
  return m;
end $$;

create function public.meal_card_create(p_location bigint, p_type text, p_name text, p_class text, p_breakfast boolean default true, p_lunch boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.meal_members;
begin
  perform public.require_role('owner', 'manager');
  m := public._meal_card_insert(coalesce(p_location, public.my_location()), p_type, p_name, p_class, p_breakfast, p_lunch);
  perform public._audit('meals.card', 'meal_card', m.id::text, 'Issued meal card ' || m.card_no || ' to ' || m.full_name, jsonb_build_object('type', m.holder_type));
  return to_jsonb(m);
end $$;

/* Many cards at once. p_rows = [{"name":"Aisha Nakato","class":"P2"}, ...]. Already-existing active people are skipped. */
create function public.meal_cards_bulk(p_location bigint, p_type text, p_rows jsonb, p_breakfast boolean default true, p_lunch boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_loc bigint; e jsonb; v_name text; v_class text; m public.meal_members; v_cards jsonb := '[]'::jsonb; v_skipped integer := 0;
begin
  perform public.require_role('owner', 'manager');
  v_loc := coalesce(p_location, public.my_location());
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to add'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'Add at most 500 people at a time'; end if;
  for e in select value from jsonb_array_elements(p_rows) loop
    v_name := btrim(coalesce(e->>'name', ''));
    v_class := case when p_type = 'student' then btrim(coalesce(e->>'class', '')) else '' end;
    continue when v_name = '';
    if exists (select 1 from public.meal_members where location_id = v_loc and holder_type = p_type and active
                 and lower(full_name) = lower(v_name) and class_name = left(v_class, 30)) then
      v_skipped := v_skipped + 1; continue;
    end if;
    m := public._meal_card_insert(v_loc, p_type, v_name, v_class, p_breakfast, p_lunch);
    v_cards := v_cards || to_jsonb(m);
  end loop;
  perform public._audit('meals.card', 'meal_card', '', 'Issued ' || jsonb_array_length(v_cards) || ' meal cards in bulk at ' ||
    (select name from public.locations where id = v_loc), jsonb_build_object('created', jsonb_array_length(v_cards), 'skipped', v_skipped, 'type', p_type));
  return jsonb_build_object('created', v_cards, 'skipped', v_skipped);
end $$;

/* A lost or damaged card gets a new number; the old number stops working and the history stays with the person. */
create function public.meal_card_reissue(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.meal_members; v_old text;
begin
  perform public.require_role('owner', 'manager');
  select * into m from public.meal_members where id = p_id for update;
  if not found then raise exception 'Card not found'; end if;
  v_old := m.card_no;
  update public.meal_members set card_no = public._next_card_no(m.location_id, m.holder_type) where id = p_id returning * into m;
  perform public._audit('meals.card', 'meal_card', m.id::text, 'Reissued meal card for ' || m.full_name || ': ' || v_old || ' replaced by ' || m.card_no,
    jsonb_build_object('old', v_old, 'new', m.card_no));
  return to_jsonb(m);
end $$;

create function public._audit_meal_members() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.active is distinct from old.active then
    perform public._audit('meals.card', 'meal_card', new.id::text, 'Meal card ' || new.card_no || ' (' || new.full_name || ')' ||
      case when new.active then ' reactivated' else ' deactivated' end, '{}');
  end if;
  if new.full_name is distinct from old.full_name or new.class_name is distinct from old.class_name
     or new.location_id is distinct from old.location_id or new.has_breakfast is distinct from old.has_breakfast
     or new.has_lunch is distinct from old.has_lunch then
    perform public._audit('meals.card', 'meal_card', new.id::text, 'Updated meal card ' || new.card_no || ' (' || new.full_name || ')',
      jsonb_build_object('class', new.class_name, 'breakfast', new.has_breakfast, 'lunch', new.has_lunch, 'location', new.location_id));
  end if;
  return null;
end $$;
create trigger audit_meal_members after update on public.meal_members
  for each row execute function public._audit_meal_members();

/* ---- serving a meal: the card number is checked, and nobody can be served the same meal twice in a day ---- */
create function public.meal_serve(p_card text, p_meal text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_loc bigint := public.my_location(); m public.meal_members; sv public.meal_serves; v_id bigint; v_today date := public.cafe_today();
  v_info jsonb;
begin
  perform public.require_role('owner', 'manager', 'cashier', 'kitchen');
  if p_meal is null or p_meal not in ('breakfast', 'lunch') then raise exception 'Choose breakfast or lunch'; end if;
  select * into m from public.meal_members where upper(card_no) = upper(btrim(coalesce(p_card, '')));
  if not found then raise exception 'No meal card with number %', btrim(coalesce(p_card, '')); end if;
  if not m.active then raise exception 'Card % (%) is switched off', m.card_no, m.full_name; end if;
  if v_loc is null or m.location_id <> v_loc then
    raise exception 'This card belongs to %. You are serving at %.',
      (select name from public.locations where id = m.location_id), coalesce((select name from public.locations where id = v_loc), 'no location');
  end if;
  if p_meal = 'breakfast' and not m.has_breakfast then raise exception '% does not include breakfast', m.full_name; end if;
  if p_meal = 'lunch' and not m.has_lunch then raise exception '% does not include lunch', m.full_name; end if;
  v_info := jsonb_build_object('member_id', m.id, 'card_no', m.card_no, 'full_name', m.full_name, 'holder_type', m.holder_type, 'class_name', m.class_name);
  begin
    insert into public.meal_serves (member_id, location_id, serve_date, meal, served_by)
      values (m.id, v_loc, v_today, p_meal, auth.uid()) returning id into v_id;
  exception when unique_violation then
    select * into sv from public.meal_serves where member_id = m.id and serve_date = v_today and meal = p_meal;
    return jsonb_build_object('status', 'duplicate', 'id', sv.id, 'served_at', sv.served_at, 'meal', p_meal, 'card', v_info);
  end;
  return jsonb_build_object('status', 'served', 'id', v_id, 'served_at', now(), 'meal', p_meal, 'card', v_info);
end $$;

/* Undo a mistake: the person who served can undo within 15 minutes, managers any time. */
create function public.meal_unserve(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_role text := public.require_role('owner', 'manager', 'cashier', 'kitchen'); sv public.meal_serves; m public.meal_members;
begin
  select * into sv from public.meal_serves where id = p_id;
  if not found then raise exception 'That serving was already removed'; end if;
  if v_role not in ('owner', 'manager') and not (sv.served_by = auth.uid() and sv.served_at > now() - interval '15 minutes') then
    raise exception 'You can only undo your own servings from the last 15 minutes';
  end if;
  if v_role not in ('owner', 'manager') and sv.location_id is distinct from public.my_location() then raise exception 'That serving is at another location'; end if;
  select * into m from public.meal_members where id = sv.member_id;
  delete from public.meal_serves where id = p_id;
  perform public._audit('meals.unserve', 'meal_card', sv.member_id::text, 'Removed ' || sv.meal || ' served to ' || m.full_name || ' (' || m.card_no || ') on ' || sv.serve_date,
    jsonb_build_object('meal', sv.meal, 'date', sv.serve_date));
end $$;

/* Card servings for one day, by class (staff have class ''). Used on the daily count screen. */
create function public.meal_card_counts(p_date date, p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_role text := public.require_role('owner', 'manager', 'cashier', 'kitchen'); v_loc bigint;
begin
  v_loc := case when v_role in ('owner', 'manager') then coalesce(p_location, public.my_location()) else public.my_location() end;
  return coalesce((
    select jsonb_agg(jsonb_build_object('meal', x.meal, 'class', x.cn, 'holder', x.holder, 'n', x.n))
    from (select s.meal, case when m.holder_type = 'staff' then '' else m.class_name end cn, m.holder_type holder, count(*) n
          from public.meal_serves s join public.meal_members m on m.id = s.member_id
          where s.serve_date = p_date and s.location_id = v_loc group by 1, 2, 3) x), '[]'::jsonb);
end $$;

/* Attendance list for export (owner and managers). */
create function public.meal_serves_list(p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('owner', 'manager');
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > 366 then raise exception 'Choose a range of one year or less'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('date', x.serve_date, 'served_at', x.served_at, 'meal', x.meal, 'location', x.loc, 'card_no', x.card_no,
      'name', x.full_name, 'type', x.holder_type, 'class', x.class_name, 'served_by', x.by) order by x.served_at)
    from (select s.serve_date, s.served_at, s.meal, l.name loc, m.card_no, m.full_name, m.holder_type, m.class_name, p.name by
          from public.meal_serves s join public.meal_members m on m.id = s.member_id join public.locations l on l.id = s.location_id
               join public.profiles p on p.id = s.served_by
          where s.serve_date between p_from and p_to and (p_location is null or s.location_id = p_location)
          order by s.served_at limit 20000) x), '[]'::jsonb);
end $$;

/* ---- manual counts and report now work per location and include card servings ---- */
drop function if exists public.meal_save_day(date, jsonb);
create function public.meal_save_day(p_date date, p_entries jsonb, p_location bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner','manager','cashier','kitchen');
  v_today date := public.cafe_today();
  v_loc bigint := case when public.my_role() in ('owner','manager') then coalesce(p_location, public.my_location()) else public.my_location() end;
  e jsonb; v_meal text; v_class text; v_qty integer; v_b bigint; v_l bigint;
begin
  if v_loc is null then raise exception 'Your account has no location. Ask the owner to assign one.'; end if;
  if p_date is null then raise exception 'Choose a date'; end if;
  if p_date > v_today then raise exception 'You cannot record meals for a future date'; end if;
  if v_role not in ('owner','manager') and p_date < v_today - 3 then
    raise exception 'Only a manager can change meals older than 3 days';
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then raise exception 'Nothing to save'; end if;

  for e in select value from jsonb_array_elements(p_entries) loop
    v_meal := e->>'meal';
    v_class := btrim(coalesce(e->>'class', ''));
    v_qty := coalesce((e->>'qty')::integer, 0);
    if v_meal is null or v_meal not in ('breakfast','lunch') then raise exception 'Unknown meal'; end if;
    if v_qty < 0 or v_qty > 5000 then raise exception 'Quantities must be between 0 and 5000'; end if;
    if v_qty = 0 then
      delete from public.meal_logs where location_id = v_loc and serve_date = p_date and meal = v_meal and class_name = v_class;
    else
      insert into public.meal_logs (location_id, serve_date, meal, class_name, quantity, updated_by)
        values (v_loc, p_date, v_meal, v_class, v_qty, auth.uid())
        on conflict (location_id, serve_date, meal, class_name)
        do update set quantity = excluded.quantity, updated_by = auth.uid(), updated_at = now();
    end if;
  end loop;

  select coalesce(sum(quantity) filter (where meal = 'breakfast'), 0), coalesce(sum(quantity) filter (where meal = 'lunch'), 0)
    into v_b, v_l from public.meal_logs where location_id = v_loc and serve_date = p_date;
  perform public._audit('meals.save', 'school_meals', p_date::text,
    'Recorded school meals at ' || (select name from public.locations where id = v_loc) || ' for ' || p_date || ': ' || v_b || ' breakfast, ' || v_l || ' lunch counted by hand',
    jsonb_build_object('breakfast', v_b, 'lunch', v_l, 'location', v_loc));
  return jsonb_build_object('breakfast', v_b, 'lunch', v_l);
end $$;

drop function if exists public.meal_report(date, date, text);
create function public.meal_report(p_from date, p_to date, p_meal text default null, p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('owner','manager');
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > 366 then raise exception 'Choose a range of one year or less'; end if;
  if p_meal is not null and p_meal not in ('breakfast','lunch') then raise exception 'Unknown meal'; end if;

  return (
    with src as (
      select ml.serve_date d, ml.meal, ml.class_name cn, ml.quantity::bigint q, 'manual'::text holder, ml.location_id loc
        from public.meal_logs ml
        where ml.serve_date between p_from and p_to and (p_meal is null or ml.meal = p_meal) and (p_location is null or ml.location_id = p_location)
      union all
      select s.serve_date, s.meal, case when m.holder_type = 'staff' then 'Staff' else m.class_name end, 1::bigint, m.holder_type, s.location_id
        from public.meal_serves s join public.meal_members m on m.id = s.member_id
        where s.serve_date between p_from and p_to and (p_meal is null or s.meal = p_meal) and (p_location is null or s.location_id = p_location)
    )
    select jsonb_build_object(
      'from', p_from, 'to', p_to,
      'breakfast', coalesce(sum(q) filter (where meal = 'breakfast'), 0),
      'lunch', coalesce(sum(q) filter (where meal = 'lunch'), 0),
      'plates', coalesce(sum(q), 0),
      'serving_days', count(distinct d),
      'daily', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'breakfast', t.b, 'lunch', t.l) order by t.d)
        from (select d, coalesce(sum(q) filter (where meal = 'breakfast'), 0) b, coalesce(sum(q) filter (where meal = 'lunch'), 0) l from src group by d) t), '[]'::jsonb),
      'by_class', coalesce((select jsonb_agg(jsonb_build_object('class', t.cn, 'breakfast', t.b, 'lunch', t.l, 'plates', t.b + t.l) order by t.b + t.l desc, t.cn)
        from (select cn, coalesce(sum(q) filter (where meal = 'breakfast'), 0) b, coalesce(sum(q) filter (where meal = 'lunch'), 0) l from src group by cn) t), '[]'::jsonb),
      'by_holder', coalesce((select jsonb_agg(jsonb_build_object('holder', t.holder, 'breakfast', t.b, 'lunch', t.l, 'plates', t.b + t.l) order by t.holder)
        from (select holder, coalesce(sum(q) filter (where meal = 'breakfast'), 0) b, coalesce(sum(q) filter (where meal = 'lunch'), 0) l from src group by holder) t), '[]'::jsonb),
      'by_location', coalesce((select jsonb_agg(jsonb_build_object('location_id', t.loc, 'name', lc.name, 'breakfast', t.b, 'lunch', t.l, 'plates', t.b + t.l) order by lc.sort, lc.id)
        from (select loc, coalesce(sum(q) filter (where meal = 'breakfast'), 0) b, coalesce(sum(q) filter (where meal = 'lunch'), 0) l from src group by loc) t
        join public.locations lc on lc.id = t.loc), '[]'::jsonb)
    ) from src
  );
end $$;

/* =====================================================================
   5. WHO MAY CALL WHAT
   ===================================================================== */
revoke all on function
  public._next_card_no(bigint, text), public._meal_card_insert(bigint, text, text, text, boolean, boolean),
  public.set_my_location(bigint), public.location_sales(date, date),
  public.cash_history(integer, bigint),
  public.meal_card_create(bigint, text, text, text, boolean, boolean), public.meal_cards_bulk(bigint, text, jsonb, boolean, boolean),
  public.meal_card_reissue(bigint), public.meal_serve(text, text), public.meal_unserve(bigint),
  public.meal_card_counts(date, bigint), public.meal_serves_list(date, date, bigint),
  public.meal_save_day(date, jsonb, bigint), public.meal_report(date, date, text, bigint)
  from public, anon, authenticated;
grant execute on function
  public.set_my_location(bigint), public.location_sales(date, date), public.cash_history(integer, bigint),
  public.meal_card_create(bigint, text, text, text, boolean, boolean), public.meal_cards_bulk(bigint, text, jsonb, boolean, boolean),
  public.meal_card_reissue(bigint), public.meal_serve(text, text), public.meal_unserve(bigint),
  public.meal_card_counts(date, bigint), public.meal_serves_list(date, date, bigint),
  public.meal_save_day(date, jsonb, bigint), public.meal_report(date, date, text, bigint)
  to authenticated;
