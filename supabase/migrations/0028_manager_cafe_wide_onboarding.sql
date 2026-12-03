-- Breen Cafe · Manager oversees all cafe branches (below CEO, above Accountant) + Staff Onboarding
-- Run after 0027_finance_manager_approval_flow.sql.

-- 1. Manager has access to ALL active branches across the entire cafe (same branch scope as Owner & Accountant)
create or replace function finance.can_access_branch(p_loc bigint) returns boolean
language sql stable security definer set search_path = public, finance as $$
  select finance.is_owner()
      or finance.is_manager_approver()
      or finance.is_accountant()
      or (public.my_role() is not null and p_loc is not null and exists (
        select 1 from finance.user_branch_access where user_id = auth.uid() and location_id = p_loc))
$$;

-- 2. Notify all active managers (cafe-wide) plus any branch-scoped manager_approver grantees
create or replace function finance._managers(p_loc bigint) returns uuid[]
language sql stable security definer set search_path = public, finance as $$
  select coalesce(array_agg(distinct p.id), '{}')
  from public.profiles p
  where p.active
    and (
      p.role = 'manager'
      or (
        exists (select 1 from finance.user_roles r where r.user_id = p.id and r.role = 'manager_approver' and r.revoked_at is null)
        and (p.location_id = p_loc or exists (select 1 from finance.user_branch_access a where a.user_id = p.id and a.location_id = p_loc))
      )
    )
$$;

-- 3. finance_me() returns all active branches for Owner, Manager, and Accountant
create or replace function public.finance_me() returns jsonb
language sql stable security definer set search_path = public, finance as $$
  select jsonb_build_object(
    'allowed', finance.is_finance_user(),
    'limited', (not finance.is_finance_user()) and (
      finance.has_grant('requester')
      or finance.has_grant('operations_reviewer')
      or finance.is_manager_approver()
      or finance.has_grant('procurement_officer')
      or finance.has_grant('payment_operator')
    ),
    'role', public.my_role(),
    'is_ceo', finance.is_owner(),
    'grants', coalesce((select jsonb_agg(role) from finance.user_roles where user_id = auth.uid() and revoked_at is null), '[]'),
    'branches', case
      when finance.is_owner() or public.my_role() = 'manager' or finance.is_accountant()
        then (select coalesce(jsonb_agg(id order by id), '[]') from public.locations where active)
      else coalesce((select jsonb_agg(location_id order by location_id) from finance.user_branch_access where user_id = auth.uid()), '[]')
    end
  )
$$;

-- 4. finance_list_access() shows all active branches for Owner, Manager, and Accountant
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
        when p.role in ('owner', 'manager', 'accountant')
          then (select coalesce(jsonb_agg(loc.id order by loc.id), '[]'::jsonb) from public.locations loc where loc.active)
        else coalesce((select jsonb_agg(b.location_id order by b.location_id) from finance.user_branch_access b where b.user_id = p.id), '[]'::jsonb)
      end
    ) order by p.name)
    from public.profiles p
    left join public.locations l on l.id = p.location_id
    where p.active and p.role <> 'client'
  ), '[]'::jsonb);
end $$;

-- 5. Manager can onboard & manage non-owner staff profiles (below CEO, above Accountant)
drop policy if exists profiles_manager_read on public.profiles;
create policy profiles_manager_read on public.profiles for select to authenticated
  using (public.my_role() = 'manager');

drop policy if exists profiles_manager_update on public.profiles;
create policy profiles_manager_update on public.profiles for update to authenticated
  using (public.my_role() = 'manager' and role <> 'owner')
  with check (public.my_role() = 'manager' and role <> 'owner');
