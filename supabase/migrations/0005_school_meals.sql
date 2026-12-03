-- Breen Cafe · school meals: daily breakfast and lunch plate counts, by class.
-- Run after 0004 (it writes to the audit log). Amounts are whole UGX; quantities are plates.

create table public.meal_classes (
  id bigint generated always as identity primary key,
  name text not null unique,
  sort integer not null default 0,
  active boolean not null default true
);

-- One row per day + meal + class. class_name '' means "no class" (staff, visitors, unassigned).
create table public.meal_logs (
  id bigint generated always as identity primary key,
  serve_date date not null,
  meal text not null check (meal in ('breakfast','lunch')),
  class_name text not null default '',
  quantity integer not null check (quantity > 0),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  unique (serve_date, meal, class_name)
);
create index meal_logs_date_idx on public.meal_logs (serve_date);

alter table public.meal_classes enable row level security;
alter table public.meal_logs enable row level security;
create policy meal_classes_read on public.meal_classes for select to authenticated
  using (public.my_role() in ('owner','manager','cashier','kitchen'));
create policy meal_classes_manage on public.meal_classes for all to authenticated
  using (public.my_role() in ('owner','manager')) with check (public.my_role() in ('owner','manager'));
create policy meal_logs_read on public.meal_logs for select to authenticated
  using (public.my_role() in ('owner','manager','cashier','kitchen'));
-- meal_logs are written only through meal_save_day() below

insert into public.meal_classes (name, sort) values
  ('P1', 1), ('P2', 2), ('P3', 3), ('P4', 4), ('P5', 5), ('P6', 6), ('P7', 7)
  on conflict (name) do nothing;

-- Food cost and what the school is charged, per plate (edited on the School meals screen).
insert into public.settings (key, value) values
  ('school_name', ''),
  ('meal_cost_breakfast', '0'), ('meal_cost_lunch', '0'),
  ('meal_price_breakfast', '0'), ('meal_price_lunch', '0')
  on conflict (key) do nothing;

/* Save a whole day at once. p_entries = [{"meal":"breakfast","class":"P2","qty":138}, ...]
   A quantity of 0 removes that line. Managers can edit any date; everyone else the last 3 days. */
create function public.meal_save_day(p_date date, p_entries jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner','manager','cashier','kitchen');
  e jsonb; v_meal text; v_class text; v_qty integer; v_b bigint; v_l bigint;
begin
  if p_date is null then raise exception 'Choose a date'; end if;
  if p_date > current_date + 1 then raise exception 'You cannot record meals for a future date'; end if;
  if v_role not in ('owner','manager') and p_date < current_date - 3 then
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

/* Totals for a date range, optionally one meal only. */
create function public.meal_report(p_from date, p_to date, p_meal text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_b bigint; v_l bigint; v_days integer;
begin
  perform public.require_role('owner','manager');
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > 366 then raise exception 'Choose a range of one year or less'; end if;
  if p_meal is not null and p_meal not in ('breakfast','lunch') then raise exception 'Unknown meal'; end if;

  select coalesce(sum(quantity) filter (where meal = 'breakfast'), 0),
         coalesce(sum(quantity) filter (where meal = 'lunch'), 0),
         count(distinct serve_date)
    into v_b, v_l, v_days
    from public.meal_logs
    where serve_date between p_from and p_to and (p_meal is null or meal = p_meal);

  return jsonb_build_object(
    'from', p_from, 'to', p_to, 'breakfast', v_b, 'lunch', v_l, 'plates', v_b + v_l, 'serving_days', v_days,
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('date', d, 'breakfast', b, 'lunch', l) order by d)
      from (select serve_date d,
                   coalesce(sum(quantity) filter (where meal = 'breakfast'), 0) b,
                   coalesce(sum(quantity) filter (where meal = 'lunch'), 0) l
            from public.meal_logs
            where serve_date between p_from and p_to and (p_meal is null or meal = p_meal)
            group by serve_date) x), '[]'::jsonb),
    'by_class', coalesce((
      select jsonb_agg(jsonb_build_object('class', cn, 'breakfast', b, 'lunch', l, 'plates', b + l) order by b + l desc, cn)
      from (select class_name cn,
                   coalesce(sum(quantity) filter (where meal = 'breakfast'), 0) b,
                   coalesce(sum(quantity) filter (where meal = 'lunch'), 0) l
            from public.meal_logs
            where serve_date between p_from and p_to and (p_meal is null or meal = p_meal)
            group by class_name) y), '[]'::jsonb)
  );
end $$;

revoke all on function public.meal_save_day(date, jsonb), public.meal_report(date, date, text) from public, anon, authenticated;
grant execute on function public.meal_save_day(date, jsonb), public.meal_report(date, date, text) to authenticated;
