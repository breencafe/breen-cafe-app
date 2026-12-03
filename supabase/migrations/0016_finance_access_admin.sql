-- Breen Cafe · Finance · owner-only listing of who has which finance access (feeds the "Finance access" screen).
-- Run after 0015.
create function public.finance_list_access() returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  perform finance.require_owner();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'email', p.email, 'role', p.role,
      'grants', coalesce((select jsonb_agg(r.role order by r.role) from finance.user_roles r where r.user_id = p.id and r.revoked_at is null), '[]'::jsonb),
      'branches', coalesce((select jsonb_agg(b.location_id order by b.location_id) from finance.user_branch_access b where b.user_id = p.id), '[]'::jsonb)
    ) order by p.name)
    from public.profiles p where p.active and p.role <> 'client'), '[]'::jsonb);
end $$;
revoke all on function public.finance_list_access() from public, anon;
grant execute on function public.finance_list_access() to authenticated;
