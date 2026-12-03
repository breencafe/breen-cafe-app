-- Breen Cafe · Finance: Manager Final Requisition Approval + CEO Payment & Disbursement Approval
-- Process: Branch Requester -> Accountant -> Manager (Final Requisition Approver) -> Accountant -> CEO (Approves Pay & Disbursement) -> Payment Operator
-- Run after 0026_finance_accountant_all_branches.sql.

-- 1. Allow 'manager_approver' grant in finance.user_roles
alter table finance.user_roles drop constraint if exists user_roles_role_check;
alter table finance.user_roles add constraint user_roles_role_check
  check (role in ('finance_access','requester','operations_reviewer','manager_approver','procurement_officer','payment_operator'));

-- Default operations review to false so Branch Requester goes directly to Accountant -> Manager
insert into finance.settings (key, value) values ('operations_review_required', 'false')
on conflict (key) do update set value = 'false';

-- 2. Manager approver helper & notification helper
create or replace function finance.is_manager_approver() returns boolean
language sql stable security definer set search_path = public, finance as $$
  select coalesce(public.my_role() = 'manager', false) or finance.has_grant('manager_approver')
$$;

create or replace function finance._managers(p_loc bigint) returns uuid[]
language sql stable security definer set search_path = public, finance as $$
  select coalesce(array_agg(distinct p.id), '{}')
  from public.profiles p
  where p.active
    and (
      p.role = 'manager'
      or exists (select 1 from finance.user_roles r where r.user_id = p.id and r.role = 'manager_approver' and r.revoked_at is null)
    )
    and (
      p.location_id = p_loc
      or exists (select 1 from finance.user_branch_access a where a.user_id = p.id and a.location_id = p_loc)
    )
$$;

-- 3. Update finance_me() so managers / manager_approvers get limited access to Approvals & Requisitions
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
      when finance.is_owner() or finance.is_accountant()
        then (select coalesce(jsonb_agg(id order by id), '[]') from public.locations where active)
      else coalesce((
        select jsonb_agg(distinct loc_id order by loc_id)
        from (
          select location_id as loc_id from finance.user_branch_access where user_id = auth.uid()
          union
          select location_id as loc_id from public.profiles where id = auth.uid() and role = 'manager' and location_id is not null
        ) x
      ), '[]')
    end
  )
$$;

-- 4. Allow Manager Approver to read requisitions & items for their branch(es)
drop policy if exists req_manager_read on finance.requisitions;
create policy req_manager_read on finance.requisitions for select to authenticated
  using (finance.is_manager_approver() and (finance.can_access_branch(location_id) or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'manager' and p.location_id = location_id)));

drop policy if exists req_items_manager_read on finance.requisition_items;
create policy req_items_manager_read on finance.requisition_items for select to authenticated
  using (exists (select 1 from finance.requisitions r where r.id = requisition_id and finance.is_manager_approver()));

-- 5. Update review_requisition: Accountant sends to Manager Approval (status 'ceo_approval') and notifies Managers
create or replace function public.review_requisition(p_id uuid, p_action text, p_comments text default '') returns void
language plpgsql security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype; v_uid uuid := auth.uid(); v_step text; v_c text := trim(coalesce(p_comments, ''));
begin
  select * into r from finance.requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found'; end if;
  v_step := case when r.status in ('submitted', 'operations_review') then 'operations'
                 when r.status = 'accountant_verification' then 'accountant'
                 when r.status = 'on_hold' and r.hold_from = 'operations_review' then 'operations'
                 when r.status = 'on_hold' and r.hold_from = 'accountant_verification' then 'accountant' end;
  if v_step is null then raise exception 'This requisition is not waiting for review'; end if;
  if v_step = 'operations' and not (finance.has_grant('operations_reviewer') and finance.can_access_branch(r.location_id)) then
    raise exception 'You are not authorised to do the operations review'; end if;
  if v_step = 'accountant' and not (finance.is_accountant() and finance.can_access_branch(r.location_id)) then
    raise exception 'Only the Accountant can verify a requisition'; end if;
  if r.requester_id = v_uid then raise exception 'You cannot review your own requisition'; end if;
  if p_action not in ('pass', 'return', 'reject', 'hold', 'resume') then raise exception 'Unknown action'; end if;
  if p_action in ('return', 'reject') and v_c = '' then raise exception 'A comment is required'; end if;
  if (r.status = 'on_hold') <> (p_action = 'resume') then raise exception 'Use Resume for a requisition on hold, and nothing else'; end if;

  if r.status = 'submitted' then update finance.requisitions set status = 'operations_review' where id = p_id; r.status := 'operations_review'; end if;

  if p_action = 'pass' and v_step = 'operations' then
    update finance.requisitions set status = 'accountant_verification' where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, 'operations', 'review', v_uid, v_c);
  elsif p_action = 'pass' then
    update finance.requisitions set status = 'ceo_approval', budget_exception = finance._budget_exceeded(p_id) where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, 'accountant', 'verify', v_uid, v_c);
    perform finance._notify(finance._managers(r.location_id) || finance._owners(), 'Ready for Manager approval', r.number || ': ' || r.purpose, 'requisition', p_id, r.location_id);
    if (select budget_exception from finance.requisitions where id = p_id) then
      perform finance._notify(finance._managers(r.location_id) || finance._owners(), 'Budget exception', r.number || ' is outside its budget and needs approval decision', 'requisition', p_id, r.location_id);
    end if;
  elsif p_action in ('return', 'reject') then
    update finance.requisitions set status = case p_action when 'return' then 'returned' else 'rejected' end, hold_from = null where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, p_action, v_uid, v_c);
    perform finance._notify(array[r.requester_id], case p_action when 'return' then 'Requisition returned' else 'Requisition rejected' end, r.number || ': ' || v_c, 'requisition', p_id, r.location_id);
  elsif p_action = 'hold' then
    update finance.requisitions set status = 'on_hold', hold_from = r.status where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, 'hold', v_uid, v_c);
  else
    update finance.requisitions set status = r.hold_from, hold_from = null where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, 'release', v_uid, 'Resumed. ' || v_c);
  end if;
end $$;

-- 6. Update approve_requisition: Manager (below CEO) is final requisition approver (CEO also permitted as fallback).
--    Note: approve_payment_voucher remains strictly CEO-only (finance.require_owner()) for pay & disbursement!
create or replace function public.approve_requisition(p_id uuid, p_action text, p_comments text default '') returns void
language plpgsql security definer set search_path = public, finance as $$
declare
  r finance.requisitions%rowtype;
  v_uid uuid := auth.uid();
  v_c text := trim(coalesce(p_comments, ''));
  v_exc boolean;
  v_step text := case when finance.is_owner() then 'ceo' else 'manager' end;
  v_mgr_ok boolean;
begin
  select * into r from finance.requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found'; end if;

  v_mgr_ok := finance.is_manager_approver() and (
    finance.can_access_branch(r.location_id)
    or exists (select 1 from public.profiles p where p.id = v_uid and p.role = 'manager' and p.location_id = r.location_id)
  );
  if not (finance.is_owner() or v_mgr_ok) then
    raise exception 'Only a Manager or the Owner (CEO) can give final requisition approval';
  end if;

  if r.requester_id = v_uid then raise exception 'You cannot approve your own requisition'; end if;
  if p_action not in ('approve', 'return', 'reject', 'hold', 'resume') then raise exception 'Unknown action'; end if;
  if p_action in ('return', 'reject') and v_c = '' then raise exception 'A comment is required'; end if;
  if not ((r.status = 'ceo_approval' and p_action in ('approve', 'return', 'reject', 'hold'))
       or (r.status = 'approved' and p_action = 'hold')
       or (r.status = 'on_hold' and r.hold_from in ('ceo_approval', 'approved') and p_action = 'resume')) then
    raise exception 'That action is not available for a requisition that is %', replace(r.status, '_', ' '); end if;

  if p_action = 'approve' then
    v_exc := finance._budget_exceeded(p_id);
    if v_exc and v_c = '' then raise exception 'This request is outside its budget. Record your reason to approve it anyway'; end if;
    update finance.requisitions set status = 'approved', budget_exception = v_exc where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, 'approve', v_uid, v_c);
    if v_exc then insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('budget_exception', p_id, r.location_id, v_step, 'approve', v_uid, v_c); end if;
    perform finance._notify(array[r.requester_id] || finance._accountants(r.location_id) || finance._grantees('procurement_officer', r.location_id),
      'Requisition approved by Manager', r.number || ': ' || r.purpose, 'requisition', p_id, r.location_id);
  elsif p_action in ('return', 'reject') then
    update finance.requisitions set status = case p_action when 'return' then 'returned' else 'rejected' end, hold_from = null where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, p_action, v_uid, v_c);
    perform finance._notify(array[r.requester_id], case p_action when 'return' then 'Requisition returned' else 'Requisition rejected' end, r.number || ': ' || v_c, 'requisition', p_id, r.location_id);
  elsif p_action = 'hold' then
    update finance.requisitions set status = 'on_hold', hold_from = r.status where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, 'hold', v_uid, v_c);
  else
    update finance.requisitions set status = r.hold_from, hold_from = null where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, 'release', v_uid, 'Resumed. ' || v_c);
  end if;
end $$;
