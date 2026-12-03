-- Breen Cafe V4 · Security, RLS, Idempotency & Reporting Consistency Hardening
-- Run after 0029_scale_5000_users_hardening.sql.
-- Backward-compatible, non-destructive migration.

/* =====================================================================
   1. PREVENT PRIVILEGE ESCALATION ON public.profiles (Fixes 0028)
   ===================================================================== */
drop policy if exists profiles_manager_update on public.profiles;
create policy profiles_manager_update on public.profiles for update to authenticated
  using (
    public.my_role() = 'manager'
    and id <> auth.uid()
    and role not in ('owner', 'accountant')
  )
  with check (
    public.my_role() = 'manager'
    and id <> auth.uid()
    and role not in ('owner', 'accountant')
  );

create or replace function public.guard_profile_privilege_escalation() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_actor_role text;
begin
  -- Service-role / SQL migrations (auth.uid() is null) are allowed
  if v_actor is null then
    return new;
  end if;

  select role into v_actor_role from public.profiles where id = v_actor and active;

  -- Only active owners may modify owner/accountant roles or change anyone's role to owner/accountant
  if v_actor_role is distinct from 'owner' then
    if old.id = v_actor and (new.role is distinct from old.role or new.active is distinct from old.active) then
      raise exception 'You cannot change your own role or active status';
    end if;
    if old.role in ('owner', 'accountant') then
      raise exception 'Only the owner can modify owner or accountant accounts';
    end if;
    if new.role in ('owner', 'accountant') then
      raise exception 'Only the owner can assign owner or accountant roles';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_profile_privilege_escalation on public.profiles;
create trigger trg_guard_profile_privilege_escalation
  before update on public.profiles
  for each row execute function public.guard_profile_privilege_escalation();

/* =====================================================================
   2. FIX MISSING search_path ON finance._period_guard (Fixes 0015)
   ===================================================================== */
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'finance' and p.proname = '_period_guard'
  ) then
    execute 'alter function finance._period_guard() set search_path = public, finance';
  end if;
end $$;

/* =====================================================================
   3. RACE-SAFE IDEMPOTENCY IN create_order_idem (Hardens 0011)
   ===================================================================== */
create or replace function public.create_order_idem(p jsonb, p_client_ref uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;

  if p_client_ref is not null then
    select id into v_id
    from public.orders
    where created_by = auth.uid() and client_ref = p_client_ref;
    if v_id is not null then
      return v_id;
    end if;
  end if;

  v_id := public.create_order(p);

  if p_client_ref is not null then
    begin
      update public.orders set client_ref = p_client_ref where id = v_id;
    exception when unique_violation then
      select id into v_id
      from public.orders
      where created_by = auth.uid() and client_ref = p_client_ref;
      if v_id is not null then
        return v_id;
      end if;
      raise;
    end;
  end if;

  return v_id;
end $$;

revoke all on function public.create_order_idem(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_order_idem(jsonb, uuid) to authenticated;

/* =====================================================================
   4. FIX reversed_serves FILTER CONSISTENCY IN meal_comprehensive_report
   ===================================================================== */
create or replace function public.meal_comprehensive_report(
  p_from date,
  p_to date,
  p_location bigint default null,
  p_holder_type text default null,
  p_class text default null,
  p_stream text default null,
  p_department text default null,
  p_meal text default null,
  p_period text default null,
  p_status text default null,
  p_tx_limit integer default 500
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'accountant');
  v_loc bigint := p_location;
  v_tx_lim integer := least(greatest(coalesce(p_tx_limit, 500), 1), 2000);
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > 366 then raise exception 'Choose a range of 366 days or less'; end if;

  return (
    with scoped_members as (
      select m.*
      from public.meal_members m
      where (v_loc is null or m.location_id = v_loc)
        and (p_holder_type is null or p_holder_type = '' or m.holder_type = p_holder_type)
        and (p_class is null or p_class = '' or m.class_name = p_class)
        and (p_stream is null or p_stream = '' or m.stream = p_stream)
        and (p_department is null or p_department = '' or m.department = p_department)
        and (p_status is null or p_status = '' or m.status = p_status)
    ),
    completed_serves as (
      select s.id, s.tx_ref, s.member_id, s.location_id, l.name as location_name,
             s.serve_date, s.meal, s.serving_period, s.status, s.served_at, s.served_by,
             p.name as served_by_name,
             m.card_no, m.member_no, m.full_name, m.holder_type,
             m.class_name, m.stream, m.department
      from public.meal_serves s
      join public.meal_members m on m.id = s.member_id
      join public.locations l on l.id = s.location_id
      left join public.profiles p on p.id = s.served_by
      where s.serve_date between p_from and p_to
        and s.status = 'completed'
        and (v_loc is null or s.location_id = v_loc)
        and (p_holder_type is null or p_holder_type = '' or m.holder_type = p_holder_type)
        and (p_class is null or p_class = '' or m.class_name = p_class)
        and (p_stream is null or p_stream = '' or m.stream = p_stream)
        and (p_department is null or p_department = '' or m.department = p_department)
        and (p_meal is null or p_meal = '' or s.meal = p_meal)
        and (p_period is null or p_period = '' or s.serving_period = p_period)
        and (p_status is null or p_status = '' or m.status = p_status)
    ),
    reversed_serves as (
      select s.id, s.tx_ref, s.member_id, s.serve_date, s.meal, s.serving_period,
             s.status, s.reversed_at, s.reversal_reason,
             m.full_name, m.card_no, m.holder_type, m.class_name, m.stream, m.department,
             l.name as location_name
      from public.meal_serves s
      join public.meal_members m on m.id = s.member_id
      join public.locations l on l.id = s.location_id
      where s.serve_date between p_from and p_to
        and s.status in ('reversed', 'cancelled')
        and (v_loc is null or s.location_id = v_loc)
        and (p_holder_type is null or p_holder_type = '' or m.holder_type = p_holder_type)
        and (p_class is null or p_class = '' or m.class_name = p_class)
        and (p_stream is null or p_stream = '' or m.stream = p_stream)
        and (p_department is null or p_department = '' or m.department = p_department)
        and (p_meal is null or p_meal = '' or s.meal = p_meal)
        and (p_period is null or p_period = '' or s.serving_period = p_period)
        and (p_status is null or p_status = '' or m.status = p_status)
    ),
    unserved_members as (
      select m.id, m.card_no, m.member_no, m.full_name, m.holder_type, m.class_name, m.stream, m.department,
             m.has_breakfast, m.has_lunch, l.name as location_name
      from scoped_members m
      join public.locations l on l.id = m.location_id
      where m.status = 'active'
        and not exists (select 1 from completed_serves cs where cs.member_id = m.id)
      order by m.holder_type, m.class_name, m.full_name
      limit 500
    )
    select jsonb_build_object(
      'from', p_from,
      'to', p_to,
      'summary', jsonb_build_object(
        'total_transactions', (select count(*) from completed_serves),
        'unique_members_served', (select count(distinct member_id) from completed_serves),
        'breakfast_count', (select count(*) from completed_serves where meal = 'breakfast'),
        'lunch_count', (select count(*) from completed_serves where meal = 'lunch'),
        'other_count', (select count(*) from completed_serves where meal not in ('breakfast', 'lunch')),
        'student_transactions', (select count(*) from completed_serves where holder_type = 'student'),
        'staff_transactions', (select count(*) from completed_serves where holder_type = 'staff'),
        'student_unique', (select count(distinct member_id) from completed_serves where holder_type = 'student'),
        'staff_unique', (select count(distinct member_id) from completed_serves where holder_type = 'staff'),
        'reversed_count', (select count(*) from reversed_serves where status = 'reversed'),
        'cancelled_count', (select count(*) from reversed_serves where status = 'cancelled'),
        'serving_days', (select count(distinct serve_date) from completed_serves),
        'total_registered_students', (select count(*) from scoped_members where holder_type = 'student'),
        'total_registered_staff', (select count(*) from scoped_members where holder_type = 'staff'),
        'total_active_members', (select count(*) from scoped_members where status = 'active'),
        'members_not_served_count', (select count(*) from scoped_members m where m.status = 'active' and not exists (select 1 from completed_serves cs where cs.member_id = m.id))
      ),
      'daily', coalesce((
        select jsonb_agg(jsonb_build_object(
          'date', d, 'breakfast', b, 'lunch', l, 'other', o, 'total', b + l + o,
          'students', st, 'staff', sf, 'unique_members', um
        ) order by d)
        from (
          select serve_date as d,
                 count(*) filter (where meal = 'breakfast') as b,
                 count(*) filter (where meal = 'lunch') as l,
                 count(*) filter (where meal not in ('breakfast', 'lunch')) as o,
                 count(*) filter (where holder_type = 'student') as st,
                 count(*) filter (where holder_type = 'staff') as sf,
                 count(distinct member_id) as um
          from completed_serves group by serve_date
        ) t
      ), '[]'::jsonb),
      'weekly', coalesce((
        select jsonb_agg(jsonb_build_object(
          'week_start', ws, 'breakfast', b, 'lunch', l, 'other', o, 'total', tot,
          'students', st, 'staff', sf, 'unique_members', um
        ) order by ws)
        from (
          select date_trunc('week', serve_date)::date as ws,
                 count(*) filter (where meal = 'breakfast') as b,
                 count(*) filter (where meal = 'lunch') as l,
                 count(*) filter (where meal not in ('breakfast', 'lunch')) as o,
                 count(*) as tot,
                 count(*) filter (where holder_type = 'student') as st,
                 count(*) filter (where holder_type = 'staff') as sf,
                 count(distinct member_id) as um
          from completed_serves group by 1
        ) t
      ), '[]'::jsonb),
      'monthly', coalesce((
        select jsonb_agg(jsonb_build_object(
          'month', ym, 'breakfast', b, 'lunch', l, 'other', o, 'total', tot,
          'students', st, 'staff', sf, 'unique_members', um
        ) order by ym)
        from (
          select to_char(serve_date, 'YYYY-MM') as ym,
                 count(*) filter (where meal = 'breakfast') as b,
                 count(*) filter (where meal = 'lunch') as l,
                 count(*) filter (where meal not in ('breakfast', 'lunch')) as o,
                 count(*) as tot,
                 count(*) filter (where holder_type = 'student') as st,
                 count(*) filter (where holder_type = 'staff') as sf,
                 count(distinct member_id) as um
          from completed_serves group by 1
        ) t
      ), '[]'::jsonb),
      'by_class', coalesce((
        select jsonb_agg(jsonb_build_object('class', cn, 'breakfast', b, 'lunch', l, 'other', o, 'total', tot, 'unique_members', um) order by tot desc, cn)
        from (
          select coalesce(nullif(class_name, ''), 'Unassigned') as cn,
                 count(*) filter (where meal = 'breakfast') as b,
                 count(*) filter (where meal = 'lunch') as l,
                 count(*) filter (where meal not in ('breakfast', 'lunch')) as o,
                 count(*) as tot,
                 count(distinct member_id) as um
          from completed_serves where holder_type = 'student' group by 1
        ) t
      ), '[]'::jsonb),
      'by_department', coalesce((
        select jsonb_agg(jsonb_build_object('department', dn, 'breakfast', b, 'lunch', l, 'other', o, 'total', tot, 'unique_members', um) order by tot desc, dn)
        from (
          select coalesce(nullif(department, ''), 'General Staff') as dn,
                 count(*) filter (where meal = 'breakfast') as b,
                 count(*) filter (where meal = 'lunch') as l,
                 count(*) filter (where meal not in ('breakfast', 'lunch')) as o,
                 count(*) as tot,
                 count(distinct member_id) as um
          from completed_serves where holder_type = 'staff' group by 1
        ) t
      ), '[]'::jsonb),
      'by_branch', coalesce((
        select jsonb_agg(jsonb_build_object('location_id', loc_id, 'name', loc_name, 'breakfast', b, 'lunch', l, 'other', o, 'total', tot, 'students', st, 'staff', sf, 'unique_members', um) order by tot desc)
        from (
          select location_id as loc_id, location_name as loc_name,
                 count(*) filter (where meal = 'breakfast') as b,
                 count(*) filter (where meal = 'lunch') as l,
                 count(*) filter (where meal not in ('breakfast', 'lunch')) as o,
                 count(*) as tot,
                 count(*) filter (where holder_type = 'student') as st,
                 count(*) filter (where holder_type = 'staff') as sf,
                 count(distinct member_id) as um
          from completed_serves group by 1, 2
        ) t
      ), '[]'::jsonb),
      'unserved', coalesce((select jsonb_agg(to_jsonb(u)) from unserved_members u), '[]'::jsonb),
      'reversed', coalesce((select jsonb_agg(to_jsonb(r) order by r.reversed_at desc) from (select * from reversed_serves order by reversed_at desc limit 500) r), '[]'::jsonb),
      'transactions', coalesce((
        select jsonb_agg(to_jsonb(tx) order by tx.served_at desc)
        from (select * from completed_serves order by served_at desc limit v_tx_lim) tx
      ), '[]'::jsonb)
    )
  );
end $$;

revoke all on function public.meal_comprehensive_report(date, date, bigint, text, text, text, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.meal_comprehensive_report(date, date, bigint, text, text, text, text, text, text, text, integer) to authenticated;
