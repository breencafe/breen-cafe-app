-- Breen Cafe · production hardening. Run after 0005. Safe to run once.
--  1. School-meal dates follow Kampala time instead of the server's UTC clock
--  2. School-meal prices move out of the all-staff settings table into a manager-only table
--  3. App error reports (crash log) that only the owner can read

/* =====================================================================
   1. KAMPALA DATES  (the server runs on UTC, three hours behind)
   ===================================================================== */
create or replace function public.meal_save_day(p_date date, p_entries jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner','manager','cashier','kitchen');
  v_today date := (now() at time zone 'Africa/Kampala')::date;
  e jsonb; v_meal text; v_class text; v_qty integer; v_b bigint; v_l bigint;
begin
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
      delete from public.meal_logs where serve_date = p_date and meal = v_meal and class_name = v_class;
    else
      insert into public.meal_logs (serve_date, meal, class_name, quantity, updated_by)
        values (p_date, v_meal, v_class, v_qty, auth.uid())
        on conflict (serve_date, meal, class_name)
        do update set quantity = excluded.quantity, updated_by = auth.uid(), updated_at = now();
    end if;
  end loop;

  select coalesce(sum(quantity) filter (where meal = 'breakfast'), 0), coalesce(sum(quantity) filter (where meal = 'lunch'), 0)
    into v_b, v_l from public.meal_logs where serve_date = p_date;
  perform public._audit('meals.save', 'school_meals', p_date::text,
    'Recorded school meals for ' || p_date || ': ' || v_b || ' breakfast, ' || v_l || ' lunch',
    jsonb_build_object('breakfast', v_b, 'lunch', v_l));
  return jsonb_build_object('breakfast', v_b, 'lunch', v_l);
end $$;

/* =====================================================================
   2. MEAL PRICES: managers and owner only
   ===================================================================== */
create table public.meal_rates (
  key text primary key check (key in ('cost_breakfast','cost_lunch','price_breakfast','price_lunch')),
  value text not null default '0' check (value ~ '^[0-9]{1,9}$')
);
alter table public.meal_rates enable row level security;
create policy meal_rates_manage on public.meal_rates for all to authenticated
  using (public.my_role() in ('owner','manager')) with check (public.my_role() in ('owner','manager'));

-- carry over anything already saved, then remove it from the table every staff member can read
insert into public.meal_rates (key, value)
  select replace(replace(key, 'meal_cost_', 'cost_'), 'meal_price_', 'price_'), regexp_replace(value, '[^0-9]', '', 'g')
  from public.settings
  where key in ('meal_cost_breakfast','meal_cost_lunch','meal_price_breakfast','meal_price_lunch')
    and regexp_replace(value, '[^0-9]', '', 'g') ~ '^[0-9]{1,9}$'
  on conflict (key) do nothing;
delete from public.settings where key in ('meal_cost_breakfast','meal_cost_lunch','meal_price_breakfast','meal_price_lunch');
insert into public.meal_rates (key, value) values ('cost_breakfast','0'), ('cost_lunch','0'), ('price_breakfast','0'), ('price_lunch','0')
  on conflict (key) do nothing;

create function public._audit_meal_rates() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.value is not distinct from old.value then return null; end if;
  perform public._audit('meals.rates', 'meal_rates', new.key,
    'Changed school meal ' || replace(new.key, '_', ' ') || case when tg_op = 'UPDATE' then ' from UGX ' || old.value || ' to UGX ' || new.value else ' to UGX ' || new.value end,
    jsonb_build_object('from', case when tg_op = 'UPDATE' then old.value end, 'to', new.value));
  return null;
end $$;
create trigger audit_meal_rates after insert or update on public.meal_rates
  for each row execute function public._audit_meal_rates();

/* =====================================================================
   3. APP ERROR REPORTS  (crash log, no third-party service needed)
   ===================================================================== */
create table public.app_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  message text not null check (char_length(message) <= 500),
  stack text not null default '' check (char_length(stack) <= 4000),
  screen text not null default '' check (char_length(screen) <= 100),
  platform text not null default '' check (char_length(platform) <= 20),
  app_version text not null default '' check (char_length(app_version) <= 20)
);
create index app_errors_at_idx on public.app_errors (at desc);
alter table public.app_errors enable row level security;
create policy app_errors_insert on public.app_errors for insert to authenticated
  with check (user_id = auth.uid());
create policy app_errors_read on public.app_errors for select to authenticated
  using (public.my_role() = 'owner');
-- nobody can update or delete reports through the app
