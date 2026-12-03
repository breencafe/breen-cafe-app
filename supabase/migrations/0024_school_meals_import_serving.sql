-- Breen Cafe · School Meals: Bulk Import Batches, Searchable Serving Desk, Transactions & Reversals
-- Run after 0023_school_meals_core.sql.

/* =====================================================================
   1. BULK IMPORT BATCHES & ROW AUDIT
   ===================================================================== */
create table if not exists public.meal_import_batches (
  id bigint generated always as identity primary key,
  location_id bigint not null references public.locations(id),
  holder_type text not null check (holder_type in ('student', 'staff')),
  file_name text not null default '',
  file_type text not null default 'csv' check (file_type in ('xlsx', 'csv', 'paste')),
  total_rows integer not null default 0,
  created_count integer not null default 0,
  updated_count integer not null default 0,
  skipped_count integer not null default 0,
  error_count integer not null default 0,
  status text not null default 'completed' check (status in ('pending', 'processing', 'completed', 'failed')),
  column_mapping jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.meal_import_rows (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.meal_import_batches(id) on delete cascade,
  row_number integer not null,
  raw_data jsonb not null default '{}'::jsonb,
  normalised_data jsonb not null default '{}'::jsonb,
  action text not null check (action in ('created', 'updated', 'skipped', 'error')),
  duplicate_member_id bigint references public.meal_members(id),
  member_id bigint references public.meal_members(id),
  error_message text not null default ''
);

create index if not exists meal_import_batches_loc_idx on public.meal_import_batches (location_id, created_at desc);
create index if not exists meal_import_rows_batch_idx on public.meal_import_rows (batch_id, row_number);

alter table public.meal_import_batches enable row level security;
alter table public.meal_import_rows enable row level security;

create policy meal_import_batches_read on public.meal_import_batches for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'accountant'));
create policy meal_import_rows_read on public.meal_import_rows for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'accountant'));

/* =====================================================================
   2. EXTEND MEAL_SERVES FOR REVERSALS, PERIODS & TX REFERENCES
   ===================================================================== */
alter table public.meal_serves
  add column if not exists tx_ref text,
  add column if not exists serving_period text not null default 'standard',
  add column if not exists status text not null default 'completed' check (status in ('completed', 'reversed', 'cancelled')),
  add column if not exists repeat_authorised boolean not null default false,
  add column if not exists reversed_at timestamptz,
  add column if not exists reversed_by uuid references public.profiles(id),
  add column if not exists reversal_reason text not null default '';

-- Allow configurable meal types beyond breakfast/lunch
do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.meal_serves'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%breakfast%';
  if c is not null then execute format('alter table public.meal_serves drop constraint %I', c); end if;
end $$;

-- Backfill tx_ref for existing rows
update public.meal_serves
set tx_ref = 'SRV-' || to_char(serve_date, 'YYYYMMDD') || '-' || lpad(id::text, 6, '0')
where tx_ref is null;

create unique index if not exists meal_serves_tx_ref_uniq on public.meal_serves (tx_ref) where tx_ref is not null;

-- Replace old unique(member_id, serve_date, meal) with partial unique index on completed non-repeat servings
do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.meal_serves'::regclass and contype = 'u';
  if c is not null then execute format('alter table public.meal_serves drop constraint %I', c); end if;
end $$;

create unique index if not exists meal_serves_active_uniq
  on public.meal_serves (member_id, serve_date, meal, serving_period)
  where status = 'completed' and not repeat_authorised;

create index if not exists meal_serves_status_date_idx
  on public.meal_serves (location_id, serve_date, status, meal);

create table if not exists public.meal_serving_reversals (
  id bigint generated always as identity primary key,
  serve_id bigint not null references public.meal_serves(id),
  member_id bigint not null references public.meal_members(id),
  location_id bigint not null references public.locations(id),
  meal text not null,
  serve_date date not null,
  reversed_by uuid not null references public.profiles(id),
  reversed_at timestamptz not null default now(),
  reason text not null
);

alter table public.meal_serving_reversals enable row level security;
create policy meal_serving_reversals_read on public.meal_serving_reversals for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'accountant'));

/* =====================================================================
   3. MEMBER REGISTRATION & UPDATE RPC
   ===================================================================== */
create or replace function public.meal_member_upsert(
  p_id bigint default null,
  p_location bigint default null,
  p_holder_type text default 'student',
  p_member_no text default '',
  p_first_name text default '',
  p_middle_name text default '',
  p_last_name text default '',
  p_full_name text default '',
  p_gender text default '',
  p_class_name text default '',
  p_stream text default '',
  p_department text default '',
  p_designation text default '',
  p_academic_year text default '',
  p_contact text default '',
  p_programme_id bigint default null,
  p_has_breakfast boolean default true,
  p_has_lunch boolean default true,
  p_status text default 'active'
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_loc bigint := coalesce(p_location, public.my_location());
  v_name text;
  v_card text;
  m public.meal_members;
begin
  perform public.require_role('owner', 'manager');
  if p_holder_type not in ('student', 'staff') then raise exception 'Choose student or staff'; end if;
  if v_loc is null or not exists (select 1 from public.locations where id = v_loc and active) then
    raise exception 'Choose an active branch';
  end if;
  if p_status not in ('active', 'inactive', 'suspended', 'archived') then
    raise exception 'Invalid member status';
  end if;

  v_name := btrim(coalesce(nullif(btrim(p_full_name), ''), concat_ws(' ', nullif(btrim(p_first_name), ''), nullif(btrim(p_middle_name), ''), nullif(btrim(p_last_name), ''))));
  if v_name = '' then raise exception 'Enter member name'; end if;

  if p_id is null then
    v_card := public._next_card_no(v_loc, p_holder_type);
    insert into public.meal_members (
      card_no, location_id, holder_type, member_no, first_name, middle_name, last_name, full_name,
      gender, class_name, stream, department, designation, academic_year, contact, programme_id,
      has_breakfast, has_lunch, status, active, created_by
    ) values (
      v_card, v_loc, p_holder_type, left(btrim(coalesce(p_member_no, '')), 40),
      left(btrim(coalesce(p_first_name, '')), 40), left(btrim(coalesce(p_middle_name, '')), 40), left(btrim(coalesce(p_last_name, '')), 40),
      left(v_name, 80), coalesce(nullif(lower(btrim(p_gender)), ''), ''),
      case when p_holder_type = 'student' then left(btrim(coalesce(p_class_name, '')), 30) else '' end,
      case when p_holder_type = 'student' then left(btrim(coalesce(p_stream, '')), 30) else '' end,
      case when p_holder_type = 'staff' then left(btrim(coalesce(p_department, '')), 50) else '' end,
      case when p_holder_type = 'staff' then left(btrim(coalesce(p_designation, '')), 50) else '' end,
      left(btrim(coalesce(p_academic_year, '')), 20),
      left(btrim(coalesce(p_contact, '')), 60),
      p_programme_id,
      coalesce(p_has_breakfast, true), coalesce(p_has_lunch, true),
      p_status, (p_status = 'active'), auth.uid()
    ) returning * into m;

    insert into public.meal_member_cards (member_id, card_no, qr_payload, status, issued_by)
    values (m.id, m.card_no, 'BREEN:' || m.card_no || ':' || m.id, case when m.active then 'active' else 'deactivated' end, auth.uid());

    perform public._audit('meals.member.create', 'meal_member', m.id::text,
      'Registered ' || m.holder_type || ' ' || m.full_name || ' (' || m.card_no || ')',
      jsonb_build_object('member_no', m.member_no, 'location', m.location_id));
  else
    update public.meal_members set
      location_id = v_loc,
      member_no = left(btrim(coalesce(p_member_no, '')), 40),
      first_name = left(btrim(coalesce(p_first_name, '')), 40),
      middle_name = left(btrim(coalesce(p_middle_name, '')), 40),
      last_name = left(btrim(coalesce(p_last_name, '')), 40),
      full_name = left(v_name, 80),
      gender = coalesce(nullif(lower(btrim(p_gender)), ''), ''),
      class_name = case when holder_type = 'student' then left(btrim(coalesce(p_class_name, '')), 30) else '' end,
      stream = case when holder_type = 'student' then left(btrim(coalesce(p_stream, '')), 30) else '' end,
      department = case when holder_type = 'staff' then left(btrim(coalesce(p_department, '')), 50) else '' end,
      designation = case when holder_type = 'staff' then left(btrim(coalesce(p_designation, '')), 50) else '' end,
      academic_year = left(btrim(coalesce(p_academic_year, '')), 20),
      contact = left(btrim(coalesce(p_contact, '')), 60),
      programme_id = p_programme_id,
      has_breakfast = coalesce(p_has_breakfast, has_breakfast),
      has_lunch = coalesce(p_has_lunch, has_lunch),
      status = p_status,
      active = (p_status = 'active')
    where id = p_id
    returning * into m;
    if not found then raise exception 'Member not found'; end if;

    perform public._audit('meals.member.update', 'meal_member', m.id::text,
      'Updated ' || m.holder_type || ' ' || m.full_name || ' (' || m.card_no || ')',
      jsonb_build_object('status', m.status, 'location', m.location_id));
  end if;
  return to_jsonb(m);
end $$;

/* =====================================================================
   4. FAST SERVER-SIDE SEARCH WITH PAGINATION & MULTI-WORD MATCHING
   ===================================================================== */
create or replace function public.meal_members_search(
  p_query text default '',
  p_location bigint default null,
  p_holder_type text default null,
  p_class text default null,
  p_stream text default null,
  p_department text default null,
  p_status text default null,
  p_limit integer default 40,
  p_offset integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'cashier', 'kitchen');
  v_loc bigint := case when v_role in ('owner', 'manager') then p_location else public.my_location() end;
  v_q text := lower(regexp_replace(btrim(coalesce(p_query, '')), '\s+', ' ', 'g'));
  v_tokens text[];
  v_total bigint;
  v_rows jsonb;
begin
  if v_q <> '' then
    v_tokens := string_to_array(v_q, ' ');
  else
    v_tokens := array[]::text[];
  end if;

  with filtered as (
    select m.*, l.name as location_name,
      exists(select 1 from public.meal_serves s where s.member_id = m.id and s.serve_date = public.cafe_today() and s.meal = 'breakfast' and s.status = 'completed') as served_breakfast_today,
      exists(select 1 from public.meal_serves s where s.member_id = m.id and s.serve_date = public.cafe_today() and s.meal = 'lunch' and s.status = 'completed') as served_lunch_today
    from public.meal_members m
    join public.locations l on l.id = m.location_id
    where (v_loc is null or m.location_id = v_loc)
      and (p_holder_type is null or p_holder_type = '' or m.holder_type = p_holder_type)
      and (p_class is null or p_class = '' or m.class_name = p_class)
      and (p_stream is null or p_stream = '' or m.stream = p_stream)
      and (p_department is null or p_department = '' or m.department = p_department)
      and (p_status is null or p_status = '' or m.status = p_status)
      and (
        array_length(v_tokens, 1) is null
        or not exists (
          select 1 from unnest(v_tokens) t
          where not (
            m.normalised_name like '%' || t || '%'
            or lower(m.card_no) like '%' || t || '%'
            or lower(m.member_no) like '%' || t || '%'
            or lower(m.class_name) like '%' || t || '%'
            or lower(m.stream) like '%' || t || '%'
            or lower(m.department) like '%' || t || '%'
          )
        )
      )
  )
  select count(*), coalesce((
    select jsonb_agg(to_jsonb(x))
    from (select * from filtered order by full_name, id limit least(coalesce(p_limit, 40), 200) offset greatest(coalesce(p_offset, 0), 0)) x
  ), '[]'::jsonb)
  into v_total, v_rows
  from filtered;

  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

/* =====================================================================
   5. BULK IMPORT WITH DUPLICATE DETECTION & BATCH LOGGING
   ===================================================================== */
create or replace function public.meal_bulk_check_duplicates(
  p_location bigint,
  p_holder_type text,
  p_rows jsonb
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_loc bigint := coalesce(p_location, public.my_location());
  e jsonb;
  v_idx integer := 0;
  v_mno text;
  v_name text;
  v_cls text;
  v_match public.meal_members;
  v_out jsonb := '[]'::jsonb;
begin
  perform public.require_role('owner', 'manager');
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then return '[]'::jsonb; end if;

  for e in select value from jsonb_array_elements(p_rows) loop
    v_idx := v_idx + 1;
    v_mno := upper(btrim(coalesce(e->>'member_no', '')));
    v_name := lower(regexp_replace(btrim(coalesce(e->>'full_name', '')), '\s+', ' ', 'g'));
    v_cls := lower(btrim(coalesce(e->>'class_name', e->>'department', '')));
    v_match := null;

    if v_mno <> '' then
      select * into v_match from public.meal_members
      where location_id = v_loc and holder_type = p_holder_type and upper(member_no) = v_mno
      limit 1;
    end if;

    if v_match.id is null and v_name <> '' then
      select * into v_match from public.meal_members
      where location_id = v_loc and holder_type = p_holder_type and normalised_name = v_name
        and (v_cls = '' or lower(coalesce(nullif(class_name, ''), department)) = v_cls)
      limit 1;
    end if;

    if v_match.id is not null then
      v_out := v_out || jsonb_build_object(
        'row_index', v_idx,
        'existing_id', v_match.id,
        'existing_card_no', v_match.card_no,
        'existing_member_no', v_match.member_no,
        'existing_name', v_match.full_name,
        'existing_class', coalesce(nullif(v_match.class_name, ''), v_match.department)
      );
    end if;
  end loop;
  return v_out;
end $$;

create or replace function public.meal_bulk_import(
  p_location bigint,
  p_holder_type text,
  p_file_name text,
  p_file_type text,
  p_column_mapping jsonb,
  p_rows jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_loc bigint := coalesce(p_location, public.my_location());
  v_batch_id bigint;
  e jsonb;
  v_row_num integer;
  v_mode text;
  v_mno text;
  v_fn text; v_mn text; v_ln text; v_full text;
  v_gender text; v_cls text; v_stream text; v_dept text; v_desig text; v_ay text; v_contact text;
  v_hb boolean; v_hl boolean; v_status text;
  v_existing public.meal_members;
  v_new public.meal_members;
  v_created integer := 0; v_updated integer := 0; v_skipped integer := 0; v_errors integer := 0;
  v_err text;
begin
  perform public.require_role('owner', 'manager');
  if p_holder_type not in ('student', 'staff') then raise exception 'Choose student or staff'; end if;
  if v_loc is null or not exists (select 1 from public.locations where id = v_loc and active) then
    raise exception 'Choose an active branch';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'No rows provided'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Import at most 2000 rows per batch'; end if;

  insert into public.meal_import_batches (location_id, holder_type, file_name, file_type, total_rows, status, column_mapping, created_by)
  values (v_loc, p_holder_type, coalesce(p_file_name, ''), coalesce(p_file_type, 'csv'), jsonb_array_length(p_rows), 'processing', coalesce(p_column_mapping, '{}'::jsonb), auth.uid())
  returning id into v_batch_id;

  for e in select value from jsonb_array_elements(p_rows) loop
    v_row_num := coalesce((e->>'row_number')::integer, 0);
    v_mode := coalesce(e->>'resolution', 'create'); -- create | update | skip
    v_mno := left(btrim(coalesce(e->>'member_no', '')), 40);
    v_fn := left(btrim(coalesce(e->>'first_name', '')), 40);
    v_mn := left(btrim(coalesce(e->>'middle_name', '')), 40);
    v_ln := left(btrim(coalesce(e->>'last_name', '')), 40);
    v_full := left(regexp_replace(btrim(coalesce(nullif(btrim(e->>'full_name'), ''), concat_ws(' ', nullif(v_fn, ''), nullif(v_mn, ''), nullif(v_ln, '')))), '\s+', ' ', 'g'), 80);
    v_gender := coalesce(nullif(lower(btrim(coalesce(e->>'gender', ''))), ''), '');
    if v_gender not in ('male', 'female', 'other', '') then v_gender := ''; end if;
    v_cls := case when p_holder_type = 'student' then left(btrim(coalesce(e->>'class_name', '')), 30) else '' end;
    v_stream := case when p_holder_type = 'student' then left(btrim(coalesce(e->>'stream', '')), 30) else '' end;
    v_dept := case when p_holder_type = 'staff' then left(btrim(coalesce(e->>'department', '')), 50) else '' end;
    v_desig := case when p_holder_type = 'staff' then left(btrim(coalesce(e->>'designation', '')), 50) else '' end;
    v_ay := left(btrim(coalesce(e->>'academic_year', '')), 20);
    v_contact := left(btrim(coalesce(e->>'contact', '')), 60);
    v_hb := coalesce((e->>'has_breakfast')::boolean, true);
    v_hl := coalesce((e->>'has_lunch')::boolean, true);
    v_status := coalesce(nullif(lower(btrim(coalesce(e->>'status', 'active'))), ''), 'active');
    if v_status not in ('active', 'inactive', 'suspended', 'archived') then v_status := 'active'; end if;

    if v_full = '' then
      v_errors := v_errors + 1;
      insert into public.meal_import_rows (batch_id, row_number, raw_data, action, error_message)
      values (v_batch_id, v_row_num, e, 'error', 'Missing full name');
      continue;
    end if;

    v_existing := null;
    if v_mno <> '' then
      select * into v_existing from public.meal_members
      where location_id = v_loc and holder_type = p_holder_type and upper(member_no) = upper(v_mno) limit 1;
    end if;
    if v_existing.id is null then
      select * into v_existing from public.meal_members
      where location_id = v_loc and holder_type = p_holder_type and normalised_name = lower(v_full)
        and (coalesce(nullif(v_cls, ''), v_dept) = '' or lower(coalesce(nullif(class_name, ''), department)) = lower(coalesce(nullif(v_cls, ''), v_dept)))
      limit 1;
    end if;

    if v_existing.id is not null then
      if v_mode = 'update' then
        update public.meal_members set
          member_no = coalesce(nullif(v_mno, ''), member_no),
          first_name = coalesce(nullif(v_fn, ''), first_name),
          middle_name = coalesce(nullif(v_mn, ''), middle_name),
          last_name = coalesce(nullif(v_ln, ''), last_name),
          full_name = v_full,
          gender = coalesce(nullif(v_gender, ''), gender),
          class_name = coalesce(nullif(v_cls, ''), class_name),
          stream = coalesce(nullif(v_stream, ''), stream),
          department = coalesce(nullif(v_dept, ''), department),
          designation = coalesce(nullif(v_desig, ''), designation),
          academic_year = coalesce(nullif(v_ay, ''), academic_year),
          contact = coalesce(nullif(v_contact, ''), contact),
          has_breakfast = v_hb,
          has_lunch = v_hl,
          status = v_status,
          active = (v_status = 'active')
        where id = v_existing.id;
        v_updated := v_updated + 1;
        insert into public.meal_import_rows (batch_id, row_number, raw_data, action, duplicate_member_id, member_id)
        values (v_batch_id, v_row_num, e, 'updated', v_existing.id, v_existing.id);
      else
        v_skipped := v_skipped + 1;
        insert into public.meal_import_rows (batch_id, row_number, raw_data, action, duplicate_member_id)
        values (v_batch_id, v_row_num, e, 'skipped', v_existing.id);
      end if;
      continue;
    end if;

    begin
      insert into public.meal_members (
        card_no, location_id, holder_type, member_no, first_name, middle_name, last_name, full_name,
        gender, class_name, stream, department, designation, academic_year, contact,
        has_breakfast, has_lunch, status, active, created_by
      ) values (
        public._next_card_no(v_loc, p_holder_type), v_loc, p_holder_type, v_mno, v_fn, v_mn, v_ln, v_full,
        v_gender, v_cls, v_stream, v_dept, v_desig, v_ay, v_contact,
        v_hb, v_hl, v_status, (v_status = 'active'), auth.uid()
      ) returning * into v_new;

      insert into public.meal_member_cards (member_id, card_no, qr_payload, status, issued_by)
      values (v_new.id, v_new.card_no, 'BREEN:' || v_new.card_no || ':' || v_new.id, case when v_new.active then 'active' else 'deactivated' end, auth.uid());

      v_created := v_created + 1;
      insert into public.meal_import_rows (batch_id, row_number, raw_data, action, member_id)
      values (v_batch_id, v_row_num, e, 'created', v_new.id);
    exception when others then
      v_err := sqlerrm;
      v_errors := v_errors + 1;
      insert into public.meal_import_rows (batch_id, row_number, raw_data, action, error_message)
      values (v_batch_id, v_row_num, e, 'error', left(v_err, 200));
    end;
  end loop;

  update public.meal_import_batches set
    created_count = v_created, updated_count = v_updated, skipped_count = v_skipped, error_count = v_errors,
    status = 'completed', completed_at = now()
  where id = v_batch_id;

  perform public._audit('meals.bulk_import', 'meal_import_batch', v_batch_id::text,
    'Imported ' || v_created || ' created, ' || v_updated || ' updated, ' || v_skipped || ' skipped, ' || v_errors || ' errors',
    jsonb_build_object('batch_id', v_batch_id, 'location', v_loc, 'holder_type', p_holder_type));

  return jsonb_build_object(
    'batch_id', v_batch_id,
    'total', jsonb_array_length(p_rows),
    'created', v_created,
    'updated', v_updated,
    'skipped', v_skipped,
    'errors', v_errors
  );
end $$;

/* =====================================================================
   6. ENHANCED SERVING ENGINE (meal_serve_v2 & meal_reverse_serve)
   ===================================================================== */
create or replace function public.meal_serve_v2(
  p_member_id bigint default null,
  p_card_no text default null,
  p_meal text default 'lunch',
  p_period text default 'standard',
  p_repeat_authorised boolean default false
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'cashier', 'kitchen');
  v_loc bigint := public.my_location();
  v_today date := public.cafe_today();
  m public.meal_members;
  sv public.meal_serves;
  v_id bigint;
  v_tx text;
  v_info jsonb;
begin
  if p_meal is null or btrim(p_meal) = '' then raise exception 'Choose a meal type'; end if;
  if p_repeat_authorised and v_role not in ('owner', 'manager') then
    raise exception 'Only a manager or owner can authorise a repeat serving';
  end if;

  if p_member_id is not null then
    select * into m from public.meal_members where id = p_member_id;
  else
    select * into m from public.meal_members where upper(card_no) = upper(btrim(coalesce(p_card_no, '')));
  end if;

  if not found then raise exception 'Member or card not found'; end if;
  if m.status <> 'active' or not m.active then
    raise exception 'Member % (%) is %', m.full_name, m.card_no, m.status;
  end if;
  if v_loc is null or m.location_id <> v_loc then
    raise exception 'This member belongs to %. You are serving at %.',
      (select name from public.locations where id = m.location_id),
      coalesce((select name from public.locations where id = v_loc), 'no location');
  end if;
  if p_meal = 'breakfast' and not m.has_breakfast then raise exception '% is not eligible for breakfast', m.full_name; end if;
  if p_meal = 'lunch' and not m.has_lunch then raise exception '% is not eligible for lunch', m.full_name; end if;

  v_info := jsonb_build_object(
    'member_id', m.id, 'card_no', m.card_no, 'member_no', m.member_no, 'full_name', m.full_name,
    'holder_type', m.holder_type, 'class_name', m.class_name, 'stream', m.stream, 'department', m.department
  );

  begin
    insert into public.meal_serves (member_id, location_id, serve_date, meal, serving_period, status, repeat_authorised, served_by)
    values (m.id, v_loc, v_today, p_meal, coalesce(nullif(btrim(p_period), ''), 'standard'), 'completed', p_repeat_authorised, auth.uid())
    returning id into v_id;

    v_tx := 'SRV-' || to_char(v_today, 'YYYYMMDD') || '-' || lpad(v_id::text, 6, '0');
    update public.meal_serves set tx_ref = v_tx where id = v_id;
  exception when unique_violation then
    select * into sv from public.meal_serves
    where member_id = m.id and serve_date = v_today and meal = p_meal
      and serving_period = coalesce(nullif(btrim(p_period), ''), 'standard')
      and status = 'completed'
    order by id desc limit 1;
    return jsonb_build_object('status', 'duplicate', 'id', sv.id, 'tx_ref', sv.tx_ref, 'served_at', sv.served_at, 'meal', p_meal, 'card', v_info);
  end;

  return jsonb_build_object('status', 'served', 'id', v_id, 'tx_ref', v_tx, 'served_at', now(), 'meal', p_meal, 'card', v_info);
end $$;

create or replace function public.meal_reverse_serve(p_serve_id bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.require_role('owner', 'manager', 'cashier', 'kitchen');
  sv public.meal_serves;
  m public.meal_members;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_reason = '' then raise exception 'Enter a reason for reversing this serving'; end if;
  select * into sv from public.meal_serves where id = p_serve_id for update;
  if not found then raise exception 'Serving record not found'; end if;
  if sv.status <> 'completed' then raise exception 'Serving is already %', sv.status; end if;

  if v_role not in ('owner', 'manager') and not (sv.served_by = auth.uid() and sv.served_at > now() - interval '15 minutes') then
    raise exception 'Only a manager can reverse servings older than 15 minutes';
  end if;

  select * into m from public.meal_members where id = sv.member_id;

  update public.meal_serves
  set status = 'reversed', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = left(v_reason, 200)
  where id = p_serve_id;

  insert into public.meal_serving_reversals (serve_id, member_id, location_id, meal, serve_date, reversed_by, reason)
  values (sv.id, sv.member_id, sv.location_id, sv.meal, sv.serve_date, auth.uid(), left(v_reason, 200));

  perform public._audit('meals.reverse', 'meal_serve', sv.id::text,
    'Reversed ' || sv.meal || ' for ' || m.full_name || ' (' || coalesce(sv.tx_ref, sv.id::text) || '): ' || left(v_reason, 120),
    jsonb_build_object('serve_id', sv.id, 'member_id', sv.member_id, 'reason', left(v_reason, 200)));

  return jsonb_build_object('status', 'reversed', 'id', sv.id, 'tx_ref', sv.tx_ref);
end $$;
