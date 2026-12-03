-- Finance phase 4 checks: requisition workflow, CEO approval, dashboard access. Run on STAGING after 0013-0017. Rolled back at the end.
begin;
create function pg_temp.must_fail(p_sql text, p_label text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then return; end; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', p_label; end $$;
create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin execute 'reset role';
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; end $$;

do $t$
declare
  v_owner uuid; v_req uuid := gen_random_uuid(); v_ops uuid := gen_random_uuid(); v_acc uuid := gen_random_uuid(); v_plain uuid := gen_random_uuid();
  v_loc bigint; v_id uuid; v_id2 uuid; v_status text; v_rev int; v_n int; v_payload jsonb; j jsonb;
begin
  select id into v_owner from public.profiles where role = 'owner' and active limit 1;
  select id into v_loc from public.locations order by sort, id limit 1;
  insert into auth.users (id, email) values (v_req, 'req4@test.local'), (v_ops, 'ops4@test.local'), (v_acc, 'acc4@test.local'), (v_plain, 'plain4@test.local');
  update public.profiles set role = 'manager' where id in (v_req, v_ops, v_plain);
  update public.profiles set role = 'accountant' where id = v_acc;

  perform pg_temp.act_as(v_owner);
  perform public.finance_grant_role(v_req, 'requester'); perform public.finance_grant_role(v_ops, 'operations_reviewer');
  perform public.finance_set_branch_access(v_req, array[v_loc]); perform public.finance_set_branch_access(v_ops, array[v_loc]); perform public.finance_set_branch_access(v_acc, array[v_loc]);

  v_payload := jsonb_build_object('location_id', v_loc, 'purpose', 'Flour', 'items', jsonb_build_array(jsonb_build_object('description', 'Flour 50kg', 'quantity', 4, 'unit_price', 150000)));

  -- someone with no finance permission gets nothing and errors
  perform pg_temp.act_as(v_plain);
  assert (public.finance_requisition_list()->>'total')::int = 0, 'plain manager sees no requisitions';
  perform pg_temp.must_fail('select public.finance_dashboard(current_date, current_date, null)', 'plain manager dashboard');
  perform pg_temp.must_fail('select public.finance_form_lookups(' || v_loc || ')', 'plain manager lookups');
  perform pg_temp.must_fail('select public.finance_save_requisition(''' || v_payload::text || ''')', 'plain manager raises requisition');

  -- requester raises and submits
  perform pg_temp.act_as(v_req);
  v_id := public.finance_save_requisition(v_payload);
  assert (select estimated_total from finance.requisitions where id = v_id) = 600000, 'total computed by the database';
  perform public.submit_requisition(v_id);
  select status into v_status from finance.requisitions where id = v_id; assert v_status = 'submitted', 'submitted';
  perform pg_temp.must_fail('select public.finance_save_requisition(jsonb_set(''' || v_payload::text || '''::jsonb, ''{id}'', to_jsonb(''' || v_id || '''::text)))', 'edit after submit');
  perform pg_temp.must_fail('select public.review_requisition(''' || v_id || ''', ''pass'', '''')', 'requester reviews own request');

  -- accountant cannot skip the operations step; ops reviewer cannot do the accountant step
  perform pg_temp.act_as(v_acc);
  perform pg_temp.must_fail('select public.review_requisition(''' || v_id || ''', ''pass'', '''')', 'accountant skips operations review');
  assert (select count(*) from finance.notifications where user_id = v_acc and entity_id = v_id) >= 1, 'accountant notified of submission';
  perform pg_temp.act_as(v_ops);
  perform public.review_requisition(v_id, 'pass', 'Looks right');
  perform pg_temp.must_fail('select public.review_requisition(''' || v_id || ''', ''pass'', '''')', 'ops reviewer does the accountant step');

  -- accountant verifies; has no CEO authority
  perform pg_temp.act_as(v_acc);
  perform public.review_requisition(v_id, 'pass', 'Budget checked');
  select status into v_status from finance.requisitions where id = v_id; assert v_status = 'ceo_approval', 'with the CEO';
  assert (select budget_exception from finance.requisitions where id = v_id), 'no budget line = budget exception';
  perform pg_temp.must_fail('select public.approve_requisition(''' || v_id || ''', ''approve'', ''ok'')', 'accountant approves');

  -- CEO: exception needs a reason; reject needs a comment
  perform pg_temp.act_as(v_owner);
  assert (select count(*) from finance.notifications where user_id = v_owner and title = 'Budget exception') >= 1, 'CEO notified of exception';
  perform pg_temp.must_fail('select public.approve_requisition(''' || v_id || ''', ''approve'', '''')', 'approve exception without reason');
  perform public.approve_requisition(v_id, 'approve', 'Urgent stock, approved over budget');
  select status into v_status from finance.requisitions where id = v_id; assert v_status = 'approved', 'approved';
  assert (select count(*) from finance.approvals where entity = 'budget_exception' and entity_id = v_id) = 1, 'exception decision recorded';

  -- a material change after approval needs approval again
  perform pg_temp.act_as(v_req);
  perform public.finance_revise_requisition(v_id, 'Price went up', jsonb_build_array(jsonb_build_object('description', 'Flour 50kg', 'quantity', 4, 'unit_price', 170000)));
  select status, revision into v_status, v_rev from finance.requisitions where id = v_id;
  assert v_status = 'ceo_approval' and v_rev = 2, 'revision goes back to the CEO';
  perform pg_temp.act_as(v_owner);
  perform pg_temp.must_fail('select public.approve_requisition(''' || v_id || ''', ''reject'', '''')', 'reject without comment');
  perform public.approve_requisition(v_id, 'reject', 'Too expensive');
  perform pg_temp.act_as(v_req);
  assert (select status from finance.requisitions where id = v_id) = 'rejected', 'rejected stays rejected';
  perform pg_temp.must_fail('select public.submit_requisition(''' || v_id || ''')', 'resubmit a rejected requisition');

  -- the CEO cannot approve their own request
  perform pg_temp.act_as(v_owner); execute 'reset role';
  insert into finance.requisitions (location_id, requester_id, purpose, estimated_total) values (v_loc, v_owner, 'CEO request', 1000) returning id into v_id2;
  update finance.requisitions set status = 'submitted' where id = v_id2; update finance.requisitions set status = 'operations_review' where id = v_id2;
  update finance.requisitions set status = 'accountant_verification' where id = v_id2; update finance.requisitions set status = 'ceo_approval' where id = v_id2;
  perform pg_temp.act_as(v_owner);
  perform pg_temp.must_fail('select public.approve_requisition(''' || v_id2 || ''', ''approve'', ''x'')', 'CEO approves own request');

  -- requester only sees their own; accountant sees the branch; dashboard returns real totals
  perform pg_temp.act_as(v_req);
  assert (select count(*) from jsonb_array_elements(public.finance_requisition_list()->'rows') r where r->>'requester_id' <> v_req::text) = 0, 'requester sees only their own';
  perform pg_temp.act_as(v_acc);
  j := public.finance_dashboard(current_date - 30, current_date, null);
  assert j ? 'totals' and (j->'totals') ? 'revenue', 'dashboard returns totals';
  perform pg_temp.must_fail('select public.finance_dashboard(current_date, current_date - 1, null)', 'bad date range');
  raise notice 'Finance phase 4 checks: ALL PASSED';
end $t$;
rollback;
