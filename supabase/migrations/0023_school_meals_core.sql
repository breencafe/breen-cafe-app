-- Breen Cafe · School Meals Management System: Core Schema, Members, Programmes, Cards & Indexes
-- Run after 0022_finance_posting.sql. Preserves all existing meal_classes, meal_logs, meal_members, meal_serves, locations.

/* =====================================================================
   1. SCHOOLS & BRANCH CONFIGURATION
   ===================================================================== */
create table if not exists public.schools (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null,
  timezone text not null default 'Africa/Kampala',
  academic_year_start_month integer not null default 2 check (academic_year_start_month between 1 and 12),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.schools (code, name, timezone, academic_year_start_month)
values ('BREEN-SCH', 'Breen Cafe Partner Schools', 'Africa/Kampala', 2)
on conflict (code) do nothing;

alter table public.locations
  add column if not exists school_id bigint references public.schools(id),
  add column if not exists timezone text not null default 'Africa/Kampala';

update public.locations
set school_id = (select id from public.schools order by id limit 1)
where school_id is null;

/* =====================================================================
   2. CLASSES, STREAMS, DEPARTMENTS, PROGRAMMES & MEAL TYPES
   ===================================================================== */
alter table public.meal_classes
  add column if not exists location_id bigint references public.locations(id),
  add column if not exists academic_year text not null default to_char(now(), 'YYYY');

create table if not exists public.meal_streams (
  id bigint generated always as identity primary key,
  class_id bigint references public.meal_classes(id) on delete cascade,
  name text not null,
  active boolean not null default true,
  unique (class_id, name)
);

create table if not exists public.meal_departments (
  id bigint generated always as identity primary key,
  name text not null unique,
  sort integer not null default 0,
  active boolean not null default true
);

insert into public.meal_departments (name, sort) values
  ('Teaching', 1),
  ('Administration', 2),
  ('Kitchen & Catering', 3),
  ('Support Staff', 4),
  ('Security', 5)
on conflict (name) do nothing;

create table if not exists public.meal_programmes (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null,
  includes_breakfast boolean not null default true,
  includes_lunch boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.meal_programmes (code, name, includes_breakfast, includes_lunch) values
  ('FULL', 'Full Board (Breakfast & Lunch)', true, true),
  ('LUNCH', 'Lunch Only', false, true),
  ('BREAKFAST', 'Breakfast Only', true, false),
  ('STAFF', 'Staff Meal Plan', true, true)
on conflict (code) do nothing;

create table if not exists public.meal_types (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null,
  cost_ugx bigint not null default 0,
  price_ugx bigint not null default 0,
  active boolean not null default true,
  sort integer not null default 0
);

insert into public.meal_types (code, name, sort) values
  ('breakfast', 'Breakfast', 1),
  ('lunch', 'Lunch', 2),
  ('supper', 'Supper', 3),
  ('snack', 'Snack', 4)
on conflict (code) do nothing;

create table if not exists public.meal_serving_periods (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null,
  meal_type_code text not null references public.meal_types(code),
  start_time time not null default '06:00',
  end_time time not null default '16:00',
  active boolean not null default true
);

insert into public.meal_serving_periods (code, name, meal_type_code, start_time, end_time) values
  ('morning_breakfast', 'Morning Breakfast', 'breakfast', '06:00', '10:30'),
  ('midday_lunch', 'Midday Lunch', 'lunch', '12:00', '15:30'),
  ('evening_supper', 'Evening Supper', 'supper', '17:30', '20:30')
on conflict (code) do nothing;

/* =====================================================================
   3. EXTEND MEAL_MEMBERS FOR FULL STUDENT & STAFF REGISTRY
   ===================================================================== */
alter table public.meal_members
  add column if not exists member_no text not null default '',
  add column if not exists first_name text not null default '',
  add column if not exists middle_name text not null default '',
  add column if not exists last_name text not null default '',
  add column if not exists normalised_name text not null default '',
  add column if not exists gender text not null default '' check (gender in ('male', 'female', 'other', '')),
  add column if not exists stream text not null default '',
  add column if not exists department text not null default '',
  add column if not exists designation text not null default '',
  add column if not exists academic_year text not null default '',
  add column if not exists contact text not null default '',
  add column if not exists programme_id bigint references public.meal_programmes(id),
  add column if not exists photo_url text not null default '',
  add column if not exists status text not null default 'active' check (status in ('active', 'inactive', 'suspended', 'archived')),
  add column if not exists updated_at timestamptz not null default now();

-- Backfill normalised_name, first_name, last_name, status for existing records
update public.meal_members
set
  normalised_name = lower(regexp_replace(btrim(full_name), '\s+', ' ', 'g')),
  first_name = case when first_name = '' then split_part(btrim(full_name), ' ', 1) else first_name end,
  last_name = case when last_name = '' and position(' ' in btrim(full_name)) > 0
                   then regexp_replace(btrim(full_name), '^.*\s+', '') else last_name end,
  status = case when active then 'active' else 'inactive' end
where normalised_name = '' or first_name = '';

-- Unique member_no per location + holder_type when provided (non-empty)
create unique index if not exists meal_members_member_no_uniq
  on public.meal_members (location_id, holder_type, upper(member_no))
  where member_no <> '';

create index if not exists meal_members_norm_name_idx
  on public.meal_members (normalised_name text_pattern_ops);
create index if not exists meal_members_card_upper_idx
  on public.meal_members (upper(card_no));
create index if not exists meal_members_class_stream_idx
  on public.meal_members (location_id, holder_type, class_name, stream, department, status);

-- Keep active boolean and status synced
create or replace function public._sync_meal_member_fields() returns trigger
language plpgsql as $$
begin
  if new.full_name is null or btrim(new.full_name) = '' then
    new.full_name := btrim(concat_ws(' ', nullif(btrim(new.first_name), ''), nullif(btrim(new.middle_name), ''), nullif(btrim(new.last_name), '')));
  end if;
  new.full_name := left(regexp_replace(btrim(coalesce(new.full_name, '')), '\s+', ' ', 'g'), 80);
  new.normalised_name := lower(new.full_name);
  if new.status is distinct from old.status then
    new.active := (new.status = 'active');
  elsif new.active is distinct from old.active then
    new.status := case when new.active then 'active' else 'inactive' end;
  else
    new.active := (new.status = 'active');
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_sync_meal_member_fields on public.meal_members;
create trigger trg_sync_meal_member_fields
  before insert or update on public.meal_members
  for each row execute function public._sync_meal_member_fields();

/* =====================================================================
   4. CARD HISTORY & QR PAYLOADS
   ===================================================================== */
create table if not exists public.meal_member_cards (
  id bigint generated always as identity primary key,
  member_id bigint not null references public.meal_members(id) on delete cascade,
  card_no text not null unique,
  qr_payload text not null default '',
  status text not null default 'active' check (status in ('active', 'replaced', 'deactivated', 'lost')),
  issued_by uuid references public.profiles(id),
  issued_at timestamptz not null default now(),
  deactivated_at timestamptz,
  reason text not null default ''
);

create index if not exists meal_member_cards_member_idx on public.meal_member_cards (member_id, status);

-- Backfill card history for existing meal_members
insert into public.meal_member_cards (member_id, card_no, qr_payload, status, issued_by, issued_at)
select m.id, m.card_no, 'BREEN:' || m.card_no || ':' || m.id,
       case when m.active then 'active' else 'deactivated' end,
       m.created_by, m.created_at
from public.meal_members m
where not exists (select 1 from public.meal_member_cards c where c.card_no = m.card_no);

/* =====================================================================
   5. RLS POLICIES FOR NEW TABLES
   ===================================================================== */
alter table public.schools enable row level security;
alter table public.meal_streams enable row level security;
alter table public.meal_departments enable row level security;
alter table public.meal_programmes enable row level security;
alter table public.meal_types enable row level security;
alter table public.meal_serving_periods enable row level security;
alter table public.meal_member_cards enable row level security;

create policy schools_read on public.schools for select to authenticated using (true);
create policy schools_manage on public.schools for all to authenticated
  using (public.my_role() in ('owner', 'manager')) with check (public.my_role() in ('owner', 'manager'));

create policy meal_streams_read on public.meal_streams for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'cashier', 'kitchen', 'accountant'));
create policy meal_streams_manage on public.meal_streams for all to authenticated
  using (public.my_role() in ('owner', 'manager')) with check (public.my_role() in ('owner', 'manager'));

create policy meal_departments_read on public.meal_departments for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'cashier', 'kitchen', 'accountant'));
create policy meal_departments_manage on public.meal_departments for all to authenticated
  using (public.my_role() in ('owner', 'manager')) with check (public.my_role() in ('owner', 'manager'));

create policy meal_programmes_read on public.meal_programmes for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'cashier', 'kitchen', 'accountant'));
create policy meal_programmes_manage on public.meal_programmes for all to authenticated
  using (public.my_role() in ('owner', 'manager')) with check (public.my_role() in ('owner', 'manager'));

create policy meal_types_read on public.meal_types for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'cashier', 'kitchen', 'accountant'));
create policy meal_types_manage on public.meal_types for all to authenticated
  using (public.my_role() in ('owner', 'manager')) with check (public.my_role() in ('owner', 'manager'));

create policy meal_serving_periods_read on public.meal_serving_periods for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'cashier', 'kitchen', 'accountant'));
create policy meal_serving_periods_manage on public.meal_serving_periods for all to authenticated
  using (public.my_role() in ('owner', 'manager')) with check (public.my_role() in ('owner', 'manager'));

create policy meal_member_cards_read on public.meal_member_cards for select to authenticated
  using (public.my_role() in ('owner', 'manager', 'cashier', 'kitchen'));
