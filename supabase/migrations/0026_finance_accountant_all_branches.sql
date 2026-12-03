-- Breen Cafe · Finance: Accountant covers entire cafe (all branches) + branch employee right assignment helpers
-- Run after 0025_school_meals_reports.sql.

-- 1. Accountant can access all branches across the entire cafe (same branch scope as Owner).
create or replace function finance.can_access_branch(p_loc bigint) returns boolean
language sql stable security definer set search_path = public, finance as $$
  select finance.is_owner()
      or finance.is_accountant()
      or (public.my_role() is not null and p_loc is not null and exists (
        select 1 from finance.user_branch_access where user_id = auth.uid() and location_id = p_loc))
$$;

-- 2. All active accountants receive branch notifications across the entire cafe.
create or replace function finance._accountants(p_loc bigint) returns uuid[]
language sql stable security definer set search_path = public, finance as $$
  select coalesce(array_agg(p.id), '{}')
  from public.profiles p
  where p.active and p.role = 'accountant'
$$;

-- 3. finance_me() returns all active branches for both Owner and Accountant.
create or replace function public.finance_me() returns jsonb
language sql stable security definer set search_path = public, finance as $$
  select jsonb_build_object(
    'allowed', finance.is_finance_user(),
    'limited', (not finance.is_finance_user()) and (
      finance.has_grant('requester')
      or finance.has_grant('operations_reviewer')
      or finance.has_grant('procurement_officer')
      or finance.has_grant('payment_operator')
    ),
    'role', public.my_role(),
    'is_ceo', finance.is_owner(),
    'grants', coalesce((select jsonb_agg(role) from finance.user_roles where user_id = auth.uid() and revoked_at is null), '[]'),
    'branches', case
      when finance.is_owner() or finance.is_accountant()
        then (select coalesce(jsonb_agg(id order by id), '[]') from public.locations where active)
      else coalesce((select jsonb_agg(location_id order by location_id) from finance.user_branch_access where user_id = auth.uid()), '[]')
    end
  )
$$;

-- 4. finance_list_access() includes each employee's home branch so the Owner can filter and assign branch rights easily.
create or replace function public.finance_list_access() returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  perform finance.require_owner();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'name', p.name,
      'email', p.email,
      'role', p.role,
      'home_location_id', p.location_id,
      'home_location_name', l.name,
      'grants', coalesce((select jsonb_agg(r.role order by r.role) from finance.user_roles r where r.user_id = p.id and r.revoked_at is null), '[]'::jsonb),
      'branches', case
        when p.role in ('owner', 'accountant')
          then (select coalesce(jsonb_agg(loc.id order by loc.id), '[]'::jsonb) from public.locations loc where loc.active)
        else coalesce((select jsonb_agg(b.location_id order by b.location_id) from finance.user_branch_access b where b.user_id = p.id), '[]'::jsonb)
      end
    ) order by p.name)
    from public.profiles p
    left join public.locations l on l.id = p.location_id
    where p.active and p.role <> 'client'
  ), '[]'::jsonb);
end $$;

-- 5. When the Owner grants a finance right to a branch employee who has no finance branch access yet,
--    automatically include their assigned home branch so the right works immediately at their branch.
create or replace function public.finance_grant_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public, finance as $$
declare
  v_home_loc bigint;
  v_role text;
begin
  perform finance.require_owner();
  select location_id, role into v_home_loc, v_role
  from public.profiles
  where id = p_user and active and role <> 'client';
  if not found then
    raise exception 'That person is not an active staff member';
  end if;

  insert into finance.user_roles (user_id, role, granted_by)
  values (p_user, p_role, auth.uid())
  on conflict (user_id, role) do update set revoked_at = null, granted_by = auth.uid(), granted_at = now();

  if v_role not in ('owner', 'accountant')
     and v_home_loc is not null
     and not exists (select 1 from finance.user_branch_access where user_id = p_user) then
    insert into finance.user_branch_access (user_id, location_id, granted_by)
    values (p_user, v_home_loc, auth.uid())
    on conflict do nothing;
  end if;
end $$;

-- 6. Fix missing p_user in finance_set_branch_access (was selecting only l, auth.uid()).
create or replace function public.finance_set_branch_access(p_user uuid, p_locations bigint[]) returns void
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

-- 7. Backfill home branch access for any employee who already has active finance rights but no branch rows yet.
insert into finance.user_branch_access (user_id, location_id, granted_by)
select distinct p.id, p.location_id, p.id
from public.profiles p
join finance.user_roles r on r.user_id = p.id and r.revoked_at is null
where p.active
  and p.role not in ('owner', 'accountant', 'client')
  and p.location_id is not null
  and not exists (select 1 from finance.user_branch_access b where b.user_id = p.id)
on conflict do nothing;
