-- Breen Cafe · Finance · requisition workflow, notifications, dashboard and read functions.
-- Run after 0016.  Every function below checks who is calling, their branch and the record's status.

/* ---------- permissions: operations reviewer is a separate, owner-granted permission ---------- */
alter table finance.user_roles drop constraint if exists user_roles_role_check;
alter table finance.user_roles add constraint user_roles_role_check
  check (role in ('finance_access','requester','operations_reviewer','procurement_officer','payment_operator'));
alter table finance.requisitions add column if not exists hold_from text;
insert into finance.settings (key, value) values ('operations_review_required', 'true') on conflict (key) do nothing;

-- what the app asks at start-up. 'limited' = may only use the requisition screens (requester / operations reviewer).
create or replace function public.finance_me() returns jsonb
language sql stable security definer set search_path = public, finance as $$
  select jsonb_build_object(
    'allowed', finance.is_finance_user(),
    'limited', (not finance.is_finance_user()) and (finance.has_grant('requester') or finance.has_grant('operations_reviewer')),
    'role', public.my_role(),
    'is_ceo', finance.is_owner(),
    'grants', coalesce((select jsonb_agg(role) from finance.user_roles where user_id = auth.uid() and revoked_at is null), '[]'),
    'branches', case when finance.is_owner() then (select coalesce(jsonb_agg(id), '[]') from public.locations where active)
                     else coalesce((select jsonb_agg(location_id) from finance.user_branch_access where user_id = auth.uid()), '[]') end)
$$;

/* ---------- RLS additions ---------- */
create policy ops_review_read on finance.requisitions for select to authenticated
  using (finance.has_grant('operations_reviewer') and finance.can_access_branch(location_id));
create policy ops_review_items on finance.requisition_items for select to authenticated
  using (exists (select 1 from finance.requisitions r where r.id = requisition_id
                 and finance.has_grant('operations_reviewer') and finance.can_access_branch(r.location_id)));
-- anyone who can see a requisition can see its decision history
create policy approvals_via_requisition on finance.approvals for select to authenticated
  using (entity in ('requisition', 'budget_exception') and exists (select 1 from finance.requisitions r where r.id = entity_id));
-- non-sensitive reference data the requisition form needs
create policy grantee_read on finance.departments for select to authenticated
  using (finance.has_grant('requester') or finance.has_grant('operations_reviewer'));
create policy grantee_read on finance.expense_categories for select to authenticated
  using (finance.has_grant('requester') or finance.has_grant('operations_reviewer'));

/* ---------- notifications (in-app) ---------- */
create table finance.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null default '',
  entity text,
  entity_id uuid,
  location_id bigint,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_idx on finance.notifications (user_id, created_at desc);
alter table finance.notifications enable row level security;
create policy own_notifications on finance.notifications for select to authenticated using (user_id = auth.uid());
grant select on finance.notifications to authenticated;

/* ---------- internal helpers (not callable from the app) ---------- */
create function finance._owners() returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(id), '{}') from public.profiles where role = 'owner' and active $$;
create function finance._accountants(p_loc bigint) returns uuid[] language sql stable security definer set search_path = public, finance as $$
  select coalesce(array_agg(p.id), '{}') from public.profiles p where p.role = 'accountant' and p.active
    and exists (select 1 from finance.user_branch_access a where a.user_id = p.id and a.location_id = p_loc) $$;
create function finance._grantees(p_role text, p_loc bigint) returns uuid[] language sql stable security definer set search_path = public, finance as $$
  select coalesce(array_agg(distinct p.id), '{}') from public.profiles p
    join finance.user_roles r on r.user_id = p.id and r.role = p_role and r.revoked_at is null
   where p.active and p.role <> 'client'
     and exists (select 1 from finance.user_branch_access a where a.user_id = p.id and a.location_id = p_loc) $$;
create function finance._notify(p_users uuid[], p_title text, p_body text, p_entity text, p_id uuid, p_loc bigint) returns void
language sql security definer set search_path = finance as $$
  insert into finance.notifications (user_id, title, body, entity, entity_id, location_id)
  select distinct u, p_title, p_body, p_entity, p_id, p_loc from unnest(p_users) u where u is not null and u is distinct from auth.uid() $$;

create function finance._need_branch(p_loc bigint) returns void language plpgsql stable security definer set search_path = public, finance as $$
begin if not finance.can_access_branch(p_loc) then raise exception 'You do not have access to that branch'; end if; end $$;

-- budget position of a line. spent = completed requisitions until the ledger carries real actuals (Phase 6/8).
create function finance._budget_pos(p_line uuid, p_exclude uuid default null) returns jsonb
language sql stable security definer set search_path = finance as $$
  select jsonb_build_object('original', l.original_amount, 'budget', l.revised_amount,
    'committed', coalesce((select sum(r.estimated_total) from finance.requisitions r where r.budget_line_id = l.id and r.id is distinct from p_exclude
                           and r.status in ('approved','procurement','goods_received','invoice_verified','payment')), 0),
    'spent', coalesce((select sum(r.estimated_total) from finance.requisitions r where r.budget_line_id = l.id and r.id is distinct from p_exclude
                       and r.status = 'completed'), 0))
  from finance.budget_lines l where l.id = p_line $$;

-- true when the request needs an explicit CEO budget decision (no budget line, or not enough left)
create function finance._budget_exceeded(p_req uuid) returns boolean
language plpgsql stable security definer set search_path = finance as $$
declare r finance.requisitions%rowtype; pos jsonb;
begin
  if coalesce((select value from finance.settings where key = 'budget_control'), 'flag') = 'off' then return false; end if;
  select * into r from finance.requisitions where id = p_req;
  if r.budget_line_id is null then return true; end if;
  pos := finance._budget_pos(r.budget_line_id, r.id);
  return r.estimated_total > (pos->>'budget')::numeric - (pos->>'committed')::numeric - (pos->>'spent')::numeric;
end $$;

/* =====================================================================
   WORKFLOW FUNCTIONS
   ===================================================================== */
create function public.finance_save_requisition(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_uid uuid := auth.uid(); v_id uuid := nullif(p->>'id', '')::uuid; v_loc bigint := nullif(p->>'location_id', '')::bigint;
        v_bl uuid := nullif(p->>'budget_line_id', '')::uuid; r finance.requisitions%rowtype; n integer := 0; v_total numeric := 0; it jsonb;
begin
  if public.my_role() is null or public.my_role() = 'client' then raise exception 'Please sign in again'; end if;
  if not finance.has_grant('requester') then raise exception 'You are not authorised to raise requisitions'; end if;
  if length(trim(coalesce(p->>'purpose', ''))) = 0 then raise exception 'Purpose is required'; end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Add at least one item'; end if;

  if v_id is not null then
    select * into r from finance.requisitions where id = v_id for update;
    if not found or r.requester_id <> v_uid then raise exception 'Requisition not found'; end if;
    if r.status not in ('draft', 'returned') then raise exception 'Only a draft or returned requisition can be edited'; end if;
    v_loc := r.location_id;
  end if;
  if v_loc is null then raise exception 'Choose a branch'; end if;
  perform finance._need_branch(v_loc);
  if v_bl is not null and not exists (select 1 from finance.budget_lines bl join finance.budgets b on b.id = bl.budget_id
        where bl.id = v_bl and b.location_id = v_loc and b.status = 'active') then
    raise exception 'That budget line does not belong to this branch'; end if;

  if v_id is null then
    insert into finance.requisitions (location_id, department_id, requester_id, required_by, purpose, justification, expense_category_id, budget_line_id, preferred_supplier_id)
    values (v_loc, nullif(p->>'department_id', '')::uuid, v_uid, nullif(p->>'required_by', '')::date, trim(p->>'purpose'), coalesce(p->>'justification', ''),
            nullif(p->>'expense_category_id', '')::uuid, v_bl, nullif(p->>'preferred_supplier_id', '')::bigint) returning id into v_id;
  else
    update finance.requisitions set department_id = nullif(p->>'department_id', '')::uuid, required_by = nullif(p->>'required_by', '')::date,
      purpose = trim(p->>'purpose'), justification = coalesce(p->>'justification', ''), expense_category_id = nullif(p->>'expense_category_id', '')::uuid,
      budget_line_id = v_bl, preferred_supplier_id = nullif(p->>'preferred_supplier_id', '')::bigint where id = v_id;
    delete from finance.requisition_items where requisition_id = v_id;
  end if;

  for it in select value from jsonb_array_elements(p->'items') loop
    n := n + 1;
    insert into finance.requisition_items (requisition_id, line_no, description, quantity, unit_price)
    values (v_id, n, trim(it->>'description'), (it->>'quantity')::numeric, (it->>'unit_price')::numeric);
    v_total := v_total + round((it->>'quantity')::numeric * (it->>'unit_price')::numeric, 2);
  end loop;
  update finance.requisitions set estimated_total = v_total where id = v_id;
  return v_id;
end $$;

create function public.submit_requisition(p_id uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype; v_uid uuid := auth.uid(); v_ops boolean;
begin
  select * into r from finance.requisitions where id = p_id for update;
  if not found or r.requester_id <> v_uid then raise exception 'Requisition not found'; end if;
  if not finance.has_grant('requester') then raise exception 'You are not authorised to raise requisitions'; end if;
  perform finance._need_branch(r.location_id);
  if r.status not in ('draft', 'returned') then raise exception 'This requisition has already been submitted'; end if;
  if r.estimated_total <= 0 or not exists (select 1 from finance.requisition_items where requisition_id = p_id) then raise exception 'Add at least one priced item first'; end if;

  if r.status = 'returned' then update finance.requisitions set status = 'draft', revision = revision + 1 where id = p_id; end if;
  update finance.requisitions set status = 'submitted', hold_from = null, budget_exception = finance._budget_exceeded(p_id) where id = p_id;
  insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, 'requester', 'submit', v_uid, '');

  v_ops := coalesce((select value from finance.settings where key = 'operations_review_required'), 'true') <> 'false';
  if not v_ops then
    update finance.requisitions set status = 'operations_review' where id = p_id;
    update finance.requisitions set status = 'accountant_verification' where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments)
    values ('requisition', p_id, r.location_id, 'operations', 'submit', v_uid, 'Operations review not required by policy');
  else
    perform finance._notify(finance._grantees('operations_reviewer', r.location_id), 'Requisition to review', r.number || ': ' || r.purpose, 'requisition', p_id, r.location_id);
  end if;
  perform finance._notify(finance._accountants(r.location_id), 'Requisition submitted', r.number || ': ' || r.purpose, 'requisition', p_id, r.location_id);
end $$;

create function public.review_requisition(p_id uuid, p_action text, p_comments text default '') returns void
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
    perform finance._notify(finance._owners(), 'Ready for your approval', r.number || ': ' || r.purpose, 'requisition', p_id, r.location_id);
    if (select budget_exception from finance.requisitions where id = p_id) then
      perform finance._notify(finance._owners(), 'Budget exception', r.number || ' is outside its budget and needs your decision', 'requisition', p_id, r.location_id);
    end if;
  elsif p_action in ('return', 'reject') then
    update finance.requisitions set status = case p_action when 'return' then 'returned' else 'rejected' end, hold_from = null where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, p_action, v_uid, v_c);
    perform finance._notify(array[r.requester_id], case p_action when 'return' then 'Requisition returned' else 'Requisition rejected' end, r.number || ': ' || v_c, 'requisition', p_id, r.location_id);
  elsif p_action = 'hold' then
    update finance.requisitions set status = 'on_hold', hold_from = r.status where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, 'hold', v_uid, v_c);
  else  -- resume
    update finance.requisitions set status = r.hold_from, hold_from = null where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, v_step, 'release', v_uid, 'Resumed. ' || v_c);
  end if;
end $$;

create function public.approve_requisition(p_id uuid, p_action text, p_comments text default '') returns void
language plpgsql security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype; v_uid uuid := auth.uid(); v_c text := trim(coalesce(p_comments, '')); v_exc boolean;
begin
  perform finance.require_owner();
  select * into r from finance.requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found'; end if;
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
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, 'ceo', 'approve', v_uid, v_c);
    if v_exc then insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('budget_exception', p_id, r.location_id, 'ceo', 'approve', v_uid, v_c); end if;
    perform finance._notify(finance._accountants(r.location_id), 'Requisition approved', r.number || ': ' || r.purpose, 'requisition', p_id, r.location_id);
    perform finance._notify(finance._grantees('procurement_officer', r.location_id), 'Procurement authorised', r.number || ': ' || r.purpose, 'requisition', p_id, r.location_id);
  elsif p_action in ('return', 'reject') then
    update finance.requisitions set status = case p_action when 'return' then 'returned' else 'rejected' end, hold_from = null where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, 'ceo', p_action, v_uid, v_c);
    perform finance._notify(array[r.requester_id], case p_action when 'return' then 'Requisition returned' else 'Requisition rejected' end, r.number || ': ' || v_c, 'requisition', p_id, r.location_id);
  elsif p_action = 'hold' then
    update finance.requisitions set status = 'on_hold', hold_from = r.status where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, 'ceo', 'hold', v_uid, v_c);
  else
    update finance.requisitions set status = r.hold_from, hold_from = null where id = p_id;
    insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, 'ceo', 'release', v_uid, 'Resumed. ' || v_c);
  end if;
end $$;

create function public.finance_cancel_requisition(p_id uuid, p_comments text default '') returns void
language plpgsql security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype; v_uid uuid := auth.uid(); v_c text := trim(coalesce(p_comments, ''));
begin
  select * into r from finance.requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found'; end if;
  if r.requester_id = v_uid and r.status in ('draft', 'returned') then null;
  elsif finance.is_owner() and r.status in ('approved', 'on_hold') then
    if v_c = '' then raise exception 'A comment is required to cancel an approved requisition'; end if;
    if exists (select 1 from finance.purchase_orders where requisition_id = p_id and status <> 'cancelled') then raise exception 'Cancel its purchase orders first'; end if;
  else raise exception 'You cannot cancel this requisition'; end if;
  update finance.requisitions set status = 'cancelled', hold_from = null where id = p_id;
  insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments) values ('requisition', p_id, r.location_id, 'cancel', 'cancel', v_uid, v_c);
end $$;

-- any change to an approved requisition sends it back to the CEO
create function public.finance_revise_requisition(p_id uuid, p_reason text, p_items jsonb) returns void
language plpgsql security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype; v_uid uuid := auth.uid(); n integer := 0; v_total numeric := 0; it jsonb;
begin
  select * into r from finance.requisitions where id = p_id for update;
  if not found or r.requester_id <> v_uid then raise exception 'Requisition not found'; end if;
  if not finance.has_grant('requester') then raise exception 'You are not authorised to raise requisitions'; end if;
  perform finance._need_branch(r.location_id);
  if r.status not in ('approved', 'procurement') then raise exception 'Only an approved requisition needs re-approval'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Explain why the request is changing'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item'; end if;
  if exists (select 1 from finance.purchase_orders where requisition_id = p_id and status <> 'cancelled') then raise exception 'Cancel the purchase orders before changing the request'; end if;

  perform set_config('finance.bypass_lock', 'on', true);
  delete from finance.requisition_items where requisition_id = p_id;
  for it in select value from jsonb_array_elements(p_items) loop
    n := n + 1;
    insert into finance.requisition_items (requisition_id, line_no, description, quantity, unit_price)
    values (p_id, n, trim(it->>'description'), (it->>'quantity')::numeric, (it->>'unit_price')::numeric);
    v_total := v_total + round((it->>'quantity')::numeric * (it->>'unit_price')::numeric, 2);
  end loop;
  perform set_config('finance.bypass_lock', 'off', true);

  update finance.requisitions set estimated_total = v_total, revision = revision + 1, status = 'ceo_approval', budget_exception = finance._budget_exceeded(p_id) where id = p_id;
  insert into finance.approvals (entity, entity_id, location_id, step, action, actor_id, comments)
  values ('requisition', p_id, r.location_id, 'revision', 'submit', v_uid, 'Revised after approval: ' || trim(p_reason));
  perform finance._notify(finance._owners(), 'Re-approval needed', r.number || ' was changed after approval', 'requisition', p_id, r.location_id);
end $$;

/* =====================================================================
   READ FUNCTIONS (run as the caller, so row level security decides what comes back)
   ===================================================================== */
create function public.finance_requisition_list(p_statuses text[] default null, p_location bigint default null, p_search text default null,
                                                p_mine boolean default false, p_limit integer default 20, p_offset integer default 0) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select jsonb_build_object('total', coalesce(max(x.total), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total' order by x.created_at desc), '[]'::jsonb))
  from (
    select r.id, r.number, r.location_id, l.name as location_name, r.requester_id, p.name as requester_name, d.name as department, r.purpose, r.status,
           r.estimated_total, r.budget_exception, r.required_by, r.requisition_date, r.created_at, r.revision, count(*) over () as total
    from finance.requisitions r
    join public.locations l on l.id = r.location_id
    left join public.profiles p on p.id = r.requester_id
    left join finance.departments d on d.id = r.department_id
    where (p_statuses is null or r.status = any (p_statuses))
      and (p_location is null or r.location_id = p_location)
      and (not coalesce(p_mine, false) or r.requester_id = auth.uid())
      and (coalesce(p_search, '') = '' or strpos(lower(r.number || ' ' || r.purpose), lower(p_search)) > 0)
    order by r.created_at desc
    limit least(greatest(coalesce(p_limit, 20), 1), 100) offset greatest(coalesce(p_offset, 0), 0)
  ) x
$$;

create function public.finance_requisition_get(p_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare v jsonb;
begin
  select to_jsonb(r) || jsonb_build_object('location_name', l.name, 'requester_name', p.name, 'department', d.name, 'category', c.name, 'supplier', s.name)
    into v
    from finance.requisitions r
    join public.locations l on l.id = r.location_id
    left join public.profiles p on p.id = r.requester_id
    left join finance.departments d on d.id = r.department_id
    left join finance.expense_categories c on c.id = r.expense_category_id
    left join public.suppliers s on s.id = r.preferred_supplier_id
   where r.id = p_id;
  if v is null then raise exception 'Requisition not found'; end if;
  return v || jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.line_no) from finance.requisition_items i where i.requisition_id = p_id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'entity', a.entity, 'step', a.step, 'action', a.action, 'comments', a.comments,
                                                              'created_at', a.created_at, 'actor', pr.name) order by a.created_at)
                           from finance.approvals a left join public.profiles pr on pr.id = a.actor_id
                          where a.entity in ('requisition', 'budget_exception') and a.entity_id = p_id), '[]'::jsonb));
end $$;

-- budget position for one requisition: finance users only
create function public.finance_requisition_budget(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare r finance.requisitions%rowtype;
begin
  perform finance.require_finance_user();
  select * into r from finance.requisitions where id = p_id;
  if not found or not finance.can_read(r.location_id) then raise exception 'Requisition not found'; end if;
  if r.budget_line_id is null then return jsonb_build_object('has_line', false); end if;
  return finance._budget_pos(r.budget_line_id, r.id) || jsonb_build_object('has_line', true);
end $$;

create function public.finance_form_lookups(p_location bigint) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
begin
  if not (finance.has_grant('requester') or finance.has_grant('operations_reviewer') or finance.is_finance_user()) then raise exception 'Not authorised'; end if;
  perform finance._need_branch(p_location);
  return jsonb_build_object(
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name) from finance.departments where active), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name) from finance.expense_categories where active), '[]'::jsonb),
    'budget_lines', coalesce((select jsonb_agg(jsonb_build_object('id', bl.id, 'label', b.name || coalesce(' · ' || d.name, '') || coalesce(' · ' || c.name, ''),
                                'department_id', bl.department_id, 'expense_category_id', bl.expense_category_id) order by b.name, d.name, c.name)
                              from finance.budget_lines bl join finance.budgets b on b.id = bl.budget_id and b.status = 'active' and b.location_id = p_location
                              left join finance.departments d on d.id = bl.department_id left join finance.expense_categories c on c.id = bl.expense_category_id), '[]'::jsonb),
    'suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name) from public.suppliers where active), '[]'::jsonb));
end $$;

/* ---------- dashboard: real records only ---------- */
create function public.finance_dashboard(p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public, finance as $$
declare tz constant text := 'Africa/Kampala'; v_locs bigint[]; v_branches jsonb; v_tot jsonb; v_banks jsonb; v_inv jsonb; v_bud jsonb; v_pay jsonb; v_today date := public.cafe_today();
begin
  perform finance.require_finance_user();
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > 800 then raise exception 'That date range is too long'; end if;
  select coalesce(array_agg(l.id), '{}') into v_locs from public.locations l where l.active and finance.can_access_branch(l.id);
  if p_location is not null then
    if not (p_location = any (v_locs)) then raise exception 'You do not have access to that branch'; end if;
    v_locs := array[p_location];
  end if;

  with ord as (select o.id, o.location_id, o.total from public.orders o
                where o.status <> 'cancelled' and (o.created_at at time zone tz)::date between p_from and p_to and o.location_id = any (v_locs)),
       rev as (select location_id, count(*) n, coalesce(sum(total), 0) gross from ord group by 1),
       rf as (select o.location_id, coalesce(sum(r.amount), 0) amt from public.refunds r join ord o on o.id = r.order_id group by 1),
       cg as (select o.location_id, coalesce(sum(oi.unit_cost * (oi.quantity - oi.refunded_qty)), 0) c from public.order_items oi join ord o on o.id = oi.order_id group by 1),
       ex as (select location_id, coalesce(sum(amount), 0) amt from finance.payments
               where status = 'successful' and payment_date between p_from and p_to and location_id = any (v_locs) group by 1),
       pq as (select location_id,
                     count(*) filter (where status in ('submitted', 'operations_review', 'accountant_verification')) pending,
                     count(*) filter (where status = 'ceo_approval') ceo,
                     coalesce(sum(estimated_total) filter (where status in ('approved', 'procurement', 'goods_received', 'invoice_verified', 'payment')), 0) committed
                from finance.requisitions where location_id = any (v_locs) group by 1)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'name', l.name, 'orders', coalesce(rev.n, 0),
           'revenue', coalesce(rev.gross, 0) - coalesce(rf.amt, 0), 'cogs', coalesce(cg.c, 0),
           'gross_profit', coalesce(rev.gross, 0) - coalesce(rf.amt, 0) - coalesce(cg.c, 0),
           'expenditure', coalesce(ex.amt, 0),
           'net_profit', coalesce(rev.gross, 0) - coalesce(rf.amt, 0) - coalesce(cg.c, 0) - coalesce(ex.amt, 0),
           'pending_requisitions', coalesce(pq.pending, 0), 'pending_ceo', coalesce(pq.ceo, 0), 'committed', coalesce(pq.committed, 0)
         ) order by l.sort, l.id), '[]'::jsonb)
    into v_branches
    from public.locations l
    left join rev on rev.location_id = l.id left join rf on rf.location_id = l.id left join cg on cg.location_id = l.id
    left join ex on ex.location_id = l.id left join pq on pq.location_id = l.id
   where l.id = any (v_locs);

  select jsonb_build_object(
    'revenue', coalesce(sum((b->>'revenue')::numeric), 0), 'cogs', coalesce(sum((b->>'cogs')::numeric), 0),
    'gross_profit', coalesce(sum((b->>'gross_profit')::numeric), 0), 'expenditure', coalesce(sum((b->>'expenditure')::numeric), 0),
    'net_profit', coalesce(sum((b->>'net_profit')::numeric), 0), 'orders', coalesce(sum((b->>'orders')::numeric), 0),
    'pending_requisitions', coalesce(sum((b->>'pending_requisitions')::numeric), 0), 'pending_ceo', coalesce(sum((b->>'pending_ceo')::numeric), 0),
    'committed', coalesce(sum((b->>'committed')::numeric), 0)) into v_tot from jsonb_array_elements(v_branches) b;

  select coalesce(jsonb_agg(jsonb_build_object('id', ba.id, 'name', ba.name, 'kind', ba.kind, 'location_id', ba.location_id,
           'balance', coalesce((select sum(jl.debit - jl.credit) from finance.journal_lines jl join finance.journal_entries je on je.id = jl.entry_id and je.status in ('posted', 'reversed')
                                 where jl.account_id = ba.account_id and jl.location_id = ba.location_id), 0)) order by ba.name), '[]'::jsonb)
    into v_banks from finance.bank_accounts ba where ba.active and ba.location_id = any (v_locs);

  select jsonb_build_object('count', count(*), 'outstanding', coalesce(sum(total - paid_amount), 0),
           'overdue_count', count(*) filter (where due_date < v_today), 'overdue_amount', coalesce(sum(total - paid_amount) filter (where due_date < v_today), 0))
    into v_inv from finance.supplier_invoices where location_id = any (v_locs) and status not in ('paid', 'cancelled');

  select jsonb_build_object('budget', coalesce(sum(bl.revised_amount), 0), 'committed', coalesce(sum(c.committed), 0), 'spent', coalesce(sum(c.spent), 0))
    into v_bud
    from finance.budget_lines bl
    join finance.budgets b on b.id = bl.budget_id and b.status = 'active' and b.financial_year = extract(year from p_to)::int and b.location_id = any (v_locs)
    left join lateral (select coalesce(sum(r.estimated_total) filter (where r.status in ('approved', 'procurement', 'goods_received', 'invoice_verified', 'payment')), 0) committed,
                              coalesce(sum(r.estimated_total) filter (where r.status = 'completed'), 0) spent
                         from finance.requisitions r where r.budget_line_id = bl.id) c on true;

  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_pay from (
    select p.id, pv.number as voucher, p.amount, p.method, p.status, p.payment_date, p.location_id
      from finance.payments p join finance.payment_vouchers pv on pv.id = p.voucher_id
     where p.location_id = any (v_locs) order by p.created_at desc limit 10) x;

  return jsonb_build_object('from', p_from, 'to', p_to, 'branches', v_branches, 'totals', v_tot, 'banks', v_banks, 'invoices', v_inv, 'budget', v_bud,
                            'payments', v_pay, 'expenditure_basis', 'Payments recorded through Finance. Stock purchases made on the Stock screen join the books in a later phase.');
end $$;

/* ---------- notifications and policy settings ---------- */
create function public.finance_notifications(p_limit integer default 20) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select jsonb_build_object('unread', (select count(*) from finance.notifications where read_at is null),
    'rows', coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at desc)
                        from (select id, title, body, entity, entity_id, created_at, read_at from finance.notifications order by created_at desc
                               limit least(greatest(coalesce(p_limit, 20), 1), 100)) n), '[]'::jsonb))
$$;
create function public.finance_mark_read(p_ids uuid[] default null) returns void
language sql security definer set search_path = finance as $$
  update finance.notifications set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids)) $$;

create function public.finance_settings() returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from finance.settings $$;
create function public.finance_set_setting(p_key text, p_value text) returns void
language plpgsql security definer set search_path = public, finance as $$
begin
  perform finance.require_owner();
  if p_key = 'operations_review_required' and p_value in ('true', 'false') then null;
  elsif p_key = 'budget_control' and p_value in ('flag', 'off') then null;
  elsif p_key = 'vat_rate_pct' and p_value ~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' then null;
  else raise exception 'That setting cannot be changed here'; end if;
  update finance.settings set value = p_value, updated_at = now() where key = p_key;
end $$;

/* ---------- execute privileges ---------- */
revoke execute on all functions in schema finance from public, anon;
grant execute on all functions in schema finance to authenticated;
revoke execute on function finance._owners(), finance._accountants(bigint), finance._grantees(text, bigint),
  finance._notify(uuid[], text, text, text, uuid, bigint), finance._budget_pos(uuid, uuid), finance._budget_exceeded(uuid), finance.next_number(text) from authenticated;

revoke all on function public.finance_save_requisition(jsonb), public.submit_requisition(uuid), public.review_requisition(uuid, text, text),
  public.approve_requisition(uuid, text, text), public.finance_cancel_requisition(uuid, text), public.finance_revise_requisition(uuid, text, jsonb),
  public.finance_requisition_list(text[], bigint, text, boolean, integer, integer), public.finance_requisition_get(uuid), public.finance_requisition_budget(uuid),
  public.finance_form_lookups(bigint), public.finance_dashboard(date, date, bigint), public.finance_notifications(integer), public.finance_mark_read(uuid[]),
  public.finance_settings(), public.finance_set_setting(text, text), public.finance_me() from public, anon;
grant execute on function public.finance_save_requisition(jsonb), public.submit_requisition(uuid), public.review_requisition(uuid, text, text),
  public.approve_requisition(uuid, text, text), public.finance_cancel_requisition(uuid, text), public.finance_revise_requisition(uuid, text, jsonb),
  public.finance_requisition_list(text[], bigint, text, boolean, integer, integer), public.finance_requisition_get(uuid), public.finance_requisition_budget(uuid),
  public.finance_form_lookups(bigint), public.finance_dashboard(date, date, bigint), public.finance_notifications(integer), public.finance_mark_read(uuid[]),
  public.finance_settings(), public.finance_set_setting(text, text), public.finance_me() to authenticated;
