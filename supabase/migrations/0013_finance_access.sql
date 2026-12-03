-- Breen Cafe · Finance 1/3 · schema, roles, access helpers, audit log.
-- Run after 0012.  Additive: the only existing object changed is profiles_role_check (adds 'accountant').
-- Finance tables live in their own schema (`finance`) because public.payments / suppliers / audit_log already exist.
-- DO NOT create accountant users until the Phase 3 app update is deployed (older app builds do not know the role).

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('owner','manager','cashier','waiter','kitchen','client','accountant'));

create schema if not exists finance;
revoke all on schema finance from public, anon;
grant usage on schema finance to authenticated;

/* ---------- who may do what ----------
   Owner (= CEO) and Accountant are finance users by their profile role.
   Everyone else gets NOTHING unless the owner grants a separate, revocable permission in finance.user_roles. */
create table finance.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('finance_access','requester','procurement_officer','payment_operator')),
  granted_by uuid references public.profiles(id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_id, role)
);
create index user_roles_user_idx on finance.user_roles (user_id) where revoked_at is null;

create table finance.user_branch_access (
  user_id uuid not null references public.profiles(id) on delete cascade,
  location_id bigint not null references public.locations(id),
  granted_by uuid references public.profiles(id),
  granted_at timestamptz not null default now(),
  primary key (user_id, location_id)
);

create function finance.is_owner() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(public.my_role() = 'owner', false) $$;

create function finance.is_accountant() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(public.my_role() = 'accountant', false) $$;

create function finance.has_grant(p_role text) returns boolean
language sql stable security definer set search_path = public, finance as $$
  select coalesce(public.my_role() not in ('client'), false) and exists (
    select 1 from finance.user_roles where user_id = auth.uid() and role = p_role and revoked_at is null)
$$;

create function finance.is_finance_user() returns boolean
language sql stable security definer set search_path = public, finance as $$
  select finance.is_owner() or finance.is_accountant() or finance.has_grant('finance_access')
$$;

-- Owner sees every branch. Everyone else only the branches the owner assigned (explicit: no rows = no branches).
create function finance.can_access_branch(p_loc bigint) returns boolean
language sql stable security definer set search_path = public, finance as $$
  select finance.is_owner() or (public.my_role() is not null and p_loc is not null and exists (
    select 1 from finance.user_branch_access where user_id = auth.uid() and location_id = p_loc))
$$;

create function finance.can_read(p_loc bigint) returns boolean
language sql stable security definer set search_path = public, finance as $$
  select finance.is_finance_user() and finance.can_access_branch(p_loc)
$$;

-- Used at the top of every sensitive function (Phase 3+).
create function finance.require_finance_user() returns text
language plpgsql stable security definer set search_path = public, finance as $$
begin
  if public.my_role() is null then raise exception 'Please sign in again'; end if;
  if not finance.is_finance_user() then raise exception 'Finance access is not authorised for your account'; end if;
  return public.my_role();
end $$;

create function finance.require_owner() returns void
language plpgsql stable security definer set search_path = public, finance as $$
begin
  if not finance.is_owner() then raise exception 'Only the owner (CEO) can do that'; end if;
end $$;

/* ---------- audit log (permanent: no update, delete or truncate, for anyone) ---------- */
create table finance.audit_logs (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  user_id uuid,
  action text not null,
  entity text not null,
  record_id text not null default '',
  old_values jsonb,
  new_values jsonb,
  location_id bigint
);
create index audit_logs_at_idx on finance.audit_logs (at desc);
create index audit_logs_entity_idx on finance.audit_logs (entity, record_id);
create index audit_logs_loc_idx on finance.audit_logs (location_id);

create function finance._audit_immutable() returns trigger language plpgsql as $$
begin raise exception 'The finance audit trail cannot be changed'; end $$;
create trigger audit_logs_no_change before update or delete on finance.audit_logs
  for each row execute function finance._audit_immutable();
create trigger audit_logs_no_truncate before truncate on finance.audit_logs
  for each statement execute function finance._audit_immutable();

create function finance._audit_row() returns trigger
language plpgsql security definer set search_path = public, finance as $$
declare v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
        v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
        v_row jsonb;
begin
  v_row := coalesce(v_new, v_old);
  if tg_op = 'UPDATE' and v_old = v_new then return new; end if;
  insert into finance.audit_logs (user_id, action, entity, record_id, old_values, new_values, location_id)
  values (auth.uid(), lower(tg_op), tg_table_name, coalesce(v_row->>'id', ''), v_old, v_new, nullif(v_row->>'location_id', '')::bigint);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create trigger audit_user_roles after insert or update or delete on finance.user_roles for each row execute function finance._audit_row();
create trigger audit_user_branch_access after insert or update or delete on finance.user_branch_access for each row execute function finance._audit_row();

/* ---------- owner-only permission management (callable from the app) ---------- */
create function public.finance_grant_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public, finance as $$
begin
  perform finance.require_owner();
  if not exists (select 1 from public.profiles where id = p_user and active and role <> 'client') then
    raise exception 'That person is not an active staff member'; end if;
  insert into finance.user_roles (user_id, role, granted_by) values (p_user, p_role, auth.uid())
  on conflict (user_id, role) do update set revoked_at = null, granted_by = auth.uid(), granted_at = now();
end $$;

create function public.finance_revoke_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public, finance as $$
begin
  perform finance.require_owner();
  update finance.user_roles set revoked_at = now() where user_id = p_user and role = p_role and revoked_at is null;
end $$;

create function public.finance_set_branch_access(p_user uuid, p_locations bigint[]) returns void
language plpgsql security definer set search_path = public, finance as $$
begin
  perform finance.require_owner();
  if not exists (select 1 from public.profiles where id = p_user and active and role <> 'client') then
    raise exception 'That person is not an active staff member'; end if;
  delete from finance.user_branch_access where user_id = p_user and location_id <> all (coalesce(p_locations, '{}'));
  insert into finance.user_branch_access (user_id, location_id, granted_by)
  select p_user, l, auth.uid() from unnest(coalesce(p_locations, '{}')) l
  on conflict do nothing;
end $$;

-- What the app asks at start-up to decide whether to show Finance. The database still re-checks on every call.
create function public.finance_me() returns jsonb
language sql stable security definer set search_path = public, finance as $$
  select jsonb_build_object(
    'allowed', finance.is_finance_user(),
    'role', public.my_role(),
    'is_ceo', finance.is_owner(),
    'grants', coalesce((select jsonb_agg(role) from finance.user_roles where user_id = auth.uid() and revoked_at is null), '[]'),
    'branches', case when finance.is_owner() then (select coalesce(jsonb_agg(id), '[]') from public.locations where active)
                     else coalesce((select jsonb_agg(location_id) from finance.user_branch_access where user_id = auth.uid()), '[]') end)
$$;

revoke all on function public.finance_grant_role(uuid, text), public.finance_revoke_role(uuid, text),
  public.finance_set_branch_access(uuid, bigint[]), public.finance_me() from public, anon;
grant execute on function public.finance_grant_role(uuid, text), public.finance_revoke_role(uuid, text),
  public.finance_set_branch_access(uuid, bigint[]), public.finance_me() to authenticated;
revoke all on all functions in schema finance from public, anon;
grant execute on all functions in schema finance to authenticated;   -- helpers are read-only checks used inside RLS
