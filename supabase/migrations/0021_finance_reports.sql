-- Breen Cafe · Finance · financial statements, ageing, budgets and the audit viewer.
-- Run after 0020.  Every report is read from the general ledger (posted journals), so it reconciles with the ledger by construction.
-- Reports run as the caller: row level security limits them to the branches that person may see.

/* ---------- income statement ---------- */
create function public.finance_income_statement(p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare v_rows jsonb; v_rev numeric; v_cogs numeric; v_opex numeric;
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('account_id', x.id, 'code', x.code, 'name', x.name, 'account_type', x.account_type, 'amount', x.amount) order by x.code), '[]'::jsonb) into v_rows from (
    select a.id, a.code, a.name, a.account_type,
           case when a.account_type = 'revenue' then sum(l.credit - l.debit) else sum(l.debit - l.credit) end as amount
      from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
      join finance.chart_of_accounts a on a.id = l.account_id
     where a.account_type in ('revenue', 'cost_of_sales', 'operating_expense') and e.entry_date between p_from and p_to and (p_location is null or l.location_id = p_location)
     group by a.id, a.code, a.name, a.account_type having sum(l.debit - l.credit) <> 0) x;
  select coalesce(sum((r->>'amount')::numeric) filter (where r->>'account_type' = 'revenue'), 0), coalesce(sum((r->>'amount')::numeric) filter (where r->>'account_type' = 'cost_of_sales'), 0),
         coalesce(sum((r->>'amount')::numeric) filter (where r->>'account_type' = 'operating_expense'), 0) into v_rev, v_cogs, v_opex from jsonb_array_elements(v_rows) r;
  return jsonb_build_object('from', p_from, 'to', p_to, 'rows', v_rows, 'revenue', v_rev, 'cost_of_sales', v_cogs, 'gross_profit', v_rev - v_cogs, 'operating_expenses', v_opex, 'net_profit', v_rev - v_cogs - v_opex);
end $$;

/* ---------- balance sheet (current earnings are not closed into equity, so they are shown as their own line) ---------- */
create function public.finance_balance_sheet(p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare v_rows jsonb; v_assets numeric; v_liab numeric; v_eq numeric; v_earn numeric;
begin
  if p_to is null then raise exception 'Choose the date'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('account_id', x.id, 'code', x.code, 'name', x.name, 'account_type', x.account_type, 'amount', x.amount) order by x.code), '[]'::jsonb) into v_rows from (
    select a.id, a.code, a.name, a.account_type,
           case when a.account_type = 'asset' then sum(l.debit - l.credit) else sum(l.credit - l.debit) end as amount
      from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
      join finance.chart_of_accounts a on a.id = l.account_id
     where a.account_type in ('asset', 'liability', 'equity') and e.entry_date <= p_to and (p_location is null or l.location_id = p_location)
     group by a.id, a.code, a.name, a.account_type having sum(l.debit - l.credit) <> 0) x;
  select coalesce(sum((r->>'amount')::numeric) filter (where r->>'account_type' = 'asset'), 0), coalesce(sum((r->>'amount')::numeric) filter (where r->>'account_type' = 'liability'), 0),
         coalesce(sum((r->>'amount')::numeric) filter (where r->>'account_type' = 'equity'), 0) into v_assets, v_liab, v_eq from jsonb_array_elements(v_rows) r;
  select coalesce(sum(case when a.account_type = 'revenue' then l.credit - l.debit else l.credit - l.debit end), 0) into v_earn
    from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed') join finance.chart_of_accounts a on a.id = l.account_id
   where a.account_type in ('revenue', 'cost_of_sales', 'operating_expense') and e.entry_date <= p_to and (p_location is null or l.location_id = p_location);
  return jsonb_build_object('as_at', p_to, 'rows', v_rows, 'assets', v_assets, 'liabilities', v_liab, 'equity', v_eq, 'current_earnings', v_earn,
    'balanced', round(v_assets - v_liab - v_eq - v_earn, 2) = 0, 'difference', round(v_assets - v_liab - v_eq - v_earn, 2));
end $$;

/* ---------- cash flow (direct method: every movement on a cash, bank or mobile money account, grouped by what the other side of the entry was) ---------- */
create function public.finance_cash_flow(p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare v_rows jsonb; v_open numeric; v_net numeric; v_close numeric;
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  with cash_acc as (select id from finance.chart_of_accounts where system_key in ('cash', 'bank', 'mtn_clearing', 'airtel_clearing', 'card_clearing')),
       ents as (select distinct e.id from finance.journal_entries e join finance.journal_lines l on l.entry_id = e.id
                 where l.account_id in (select id from cash_acc) and e.status in ('posted', 'reversed') and e.entry_date between p_from and p_to and (p_location is null or l.location_id = p_location)),
       flows as (select a.id, a.code, a.name,
                        case when a.system_key in ('fixed_assets', 'accumulated_depreciation') then 'investing'
                             when a.account_type = 'equity' or (a.account_type = 'liability' and a.system_key is null) then 'financing' else 'operating' end as category,
                        sum(l.credit - l.debit) as amount
                   from ents join finance.journal_lines l on l.entry_id = ents.id join finance.chart_of_accounts a on a.id = l.account_id
                  where a.id not in (select id from cash_acc) and (p_location is null or l.location_id = p_location)
                  group by a.id, a.code, a.name, 4 having sum(l.credit - l.debit) <> 0)
  select coalesce(jsonb_agg(jsonb_build_object('account_id', id, 'code', code, 'name', name, 'category', category, 'amount', amount) order by category, code), '[]'::jsonb) into v_rows from flows;
  select coalesce(sum(l.debit - l.credit), 0) into v_open from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
   where l.account_id in (select id from finance.chart_of_accounts where system_key in ('cash', 'bank', 'mtn_clearing', 'airtel_clearing', 'card_clearing')) and e.entry_date < p_from and (p_location is null or l.location_id = p_location);
  select coalesce(sum(l.debit - l.credit), 0) into v_net from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
   where l.account_id in (select id from finance.chart_of_accounts where system_key in ('cash', 'bank', 'mtn_clearing', 'airtel_clearing', 'card_clearing')) and e.entry_date between p_from and p_to and (p_location is null or l.location_id = p_location);
  v_close := v_open + v_net;
  return jsonb_build_object('from', p_from, 'to', p_to, 'rows', v_rows, 'opening', v_open, 'net_change', v_net, 'closing', v_close,
    'reconciles', round((select coalesce(sum((r->>'amount')::numeric), 0) from jsonb_array_elements(v_rows) r) - v_net, 2) = 0);
end $$;

/* ---------- ageing ---------- */
-- Supplier invoices outstanding on the chosen date (payments after that date are not counted), by days overdue.
create function public.finance_ap_ageing(p_as_at date default null, p_location bigint default null) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare v_at date := coalesce(p_as_at, public.cafe_today()); v_rows jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(x) order by x.supplier), '[]'::jsonb) into v_rows from (
    select b.supplier_id, s.name as supplier,
           coalesce(sum(b.bal) filter (where v_at - b.due_date <= 0), 0) as not_due, coalesce(sum(b.bal) filter (where v_at - b.due_date between 1 and 30), 0) as d1_30,
           coalesce(sum(b.bal) filter (where v_at - b.due_date between 31 and 60), 0) as d31_60, coalesce(sum(b.bal) filter (where v_at - b.due_date between 61 and 90), 0) as d61_90,
           coalesce(sum(b.bal) filter (where v_at - b.due_date > 90), 0) as d90_plus, sum(b.bal) as total, count(*) as invoices
      from (select i.supplier_id, i.due_date,
                   i.total - coalesce((select sum(pa.amount) from finance.payment_allocations pa join finance.payments p on p.id = pa.payment_id
                                        where pa.supplier_invoice_id = i.id and p.status = 'successful' and p.payment_date <= v_at), 0) as bal
              from finance.supplier_invoices i
             where i.status <> 'cancelled' and i.invoice_date <= v_at and (p_location is null or i.location_id = p_location)) b
      join public.suppliers s on s.id = b.supplier_id where b.bal > 0.005 group by b.supplier_id, s.name) x;
  return jsonb_build_object('as_at', v_at, 'rows', v_rows);
end $$;

-- There is no customer sub-ledger (the cafe sells for cash), so receivables are aged from the ledger itself:
-- credits are applied to the oldest debits first and what is left is aged by transaction date.
create function public.finance_ar_ageing(p_as_at date default null, p_location bigint default null) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare v_at date := coalesce(p_as_at, public.cafe_today()); v_rows jsonb;
begin
  with ar as (select id from finance.chart_of_accounts where system_key = 'accounts_receivable'),
       ln as (select l.id as line_id, l.location_id, e.entry_date, l.debit, l.credit
                from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
               where l.account_id in (select id from ar) and e.entry_date <= v_at and (p_location is null or l.location_id = p_location)),
       cr as (select location_id, sum(credit) as credits from ln group by 1),
       dr as (select location_id, entry_date, debit, sum(debit) over (partition by location_id order by entry_date, line_id rows unbounded preceding) as cum from ln where debit > 0),
       rem as (select dr.location_id, v_at - dr.entry_date as age, least(dr.debit, greatest(0, dr.cum - coalesce(cr.credits, 0))) as amt from dr left join cr on cr.location_id = dr.location_id)
  select coalesce(jsonb_agg(jsonb_build_object('location_id', x.location_id, 'branch', x.name, 'd0_30', x.d0_30, 'd31_60', x.d31_60, 'd61_90', x.d61_90, 'd90_plus', x.d90_plus, 'total', x.total) order by x.name), '[]'::jsonb) into v_rows from (
    select rem.location_id, l.name, coalesce(sum(amt) filter (where age <= 30), 0) as d0_30, coalesce(sum(amt) filter (where age between 31 and 60), 0) as d31_60,
           coalesce(sum(amt) filter (where age between 61 and 90), 0) as d61_90, coalesce(sum(amt) filter (where age > 90), 0) as d90_plus, sum(amt) as total
      from rem join public.locations l on l.id = rem.location_id where amt > 0 group by rem.location_id, l.name) x;
  return jsonb_build_object('as_at', v_at, 'rows', v_rows);
end $$;

/* ---------- budgets ---------- */
create function public.finance_budget_vs_actual(p_year integer, p_location bigint default null, p_budget uuid default null) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select coalesce(jsonb_agg(to_jsonb(y) order by y.branch, y.budget_name, y.department, y.category), '[]'::jsonb) from (
    select x.*, greatest(x.req_spent, x.ledger_actual) as actual,
           x.revised_amount - x.committed - greatest(x.req_spent, x.ledger_actual) as available,
           case when x.revised_amount > 0 then round((x.committed + greatest(x.req_spent, x.ledger_actual)) / x.revised_amount * 100) else 0 end as pct_used
      from (
        select bl.id, b.id as budget_id, b.name as budget_name, b.status as budget_status, b.location_id, loc.name as branch, d.name as department, c.name as category,
               a.code as account_code, a.name as account_name, bl.original_amount, bl.revised_amount, bl.note,
               coalesce((select sum(r.estimated_total) from finance.requisitions r where r.budget_line_id = bl.id and r.status in ('approved', 'procurement', 'goods_received', 'invoice_verified', 'payment')), 0) as committed,
               coalesce((select sum(r.estimated_total) from finance.requisitions r where r.budget_line_id = bl.id and r.status = 'completed'), 0) as req_spent,
               case when bl.account_id is null then 0 else coalesce((select sum(l.debit - l.credit) from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
                       where l.account_id = bl.account_id and l.location_id = b.location_id and extract(year from e.entry_date) = b.financial_year), 0) end as ledger_actual
          from finance.budget_lines bl join finance.budgets b on b.id = bl.budget_id join public.locations loc on loc.id = b.location_id
          left join finance.departments d on d.id = bl.department_id left join finance.expense_categories c on c.id = bl.expense_category_id left join finance.chart_of_accounts a on a.id = bl.account_id
         where b.financial_year = p_year and (p_location is null or b.location_id = p_location) and (p_budget is null or b.id = p_budget)) x) y
$$;

create function public.finance_save_budget(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; b finance.budgets%rowtype; v_loc bigint := nullif(p->>'location_id', '')::bigint; v_year integer := nullif(p->>'financial_year', '')::integer;
        v_name text := trim(coalesce(p->>'name', '')); v_status text := coalesce(p->>'status', 'draft');
begin
  if v_id is not null then select * into b from finance.budgets where id = v_id for update; if not found then raise exception 'Budget not found'; end if; v_loc := b.location_id; v_year := b.financial_year; end if;
  if v_loc is null then raise exception 'Choose a branch'; end if;
  if not (finance.is_owner() or finance._accountant_at(v_loc)) then raise exception 'Only the Owner or the Accountant can manage budgets for this branch'; end if;
  if v_year is null or v_year not between 2000 and 2100 then raise exception 'Enter the financial year'; end if;
  if v_name = '' then raise exception 'Name the budget'; end if;
  if v_status not in ('draft', 'active', 'closed') then raise exception 'Unknown status'; end if;
  if v_status = 'active' and (v_id is null or not exists (select 1 from finance.budget_lines where budget_id = v_id)) then raise exception 'Add at least one budget line before activating the budget'; end if;
  begin
    if v_id is null then
      insert into finance.budgets (financial_year, location_id, name, status, created_by) values (v_year, v_loc, v_name, v_status, auth.uid()) returning id into v_id;
    else
      update finance.budgets set name = v_name, status = v_status where id = v_id;
    end if;
  exception when unique_violation then raise exception 'This branch already has a budget called % for %', v_name, v_year; end;
  return v_id;
end $$;

-- Draft budgets: the amount is the original. Active budgets: only the revised amount moves, with a written reason, and the change is audited.
create function public.finance_save_budget_line(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; b finance.budgets%rowtype; l finance.budget_lines%rowtype; v_budget uuid := nullif(p->>'budget_id', '')::uuid;
        v_amt numeric := nullif(p->>'amount', '')::numeric; v_note text := trim(coalesce(p->>'note', ''));
begin
  if v_id is not null then select * into l from finance.budget_lines where id = v_id for update; if not found then raise exception 'Budget line not found'; end if; v_budget := l.budget_id; end if;
  select * into b from finance.budgets where id = v_budget;
  if not found then raise exception 'Budget not found'; end if;
  if not (finance.is_owner() or finance._accountant_at(b.location_id)) then raise exception 'Only the Owner or the Accountant can manage budgets for this branch'; end if;
  if b.status = 'closed' then raise exception 'This budget is closed'; end if;
  if v_amt is null or v_amt < 0 then raise exception 'Enter the amount'; end if;
  if (v_id is null or b.status = 'draft') and coalesce(p->>'department_id', '') = '' and coalesce(p->>'expense_category_id', '') = '' and coalesce(p->>'account_id', '') = '' then raise exception 'Choose a department, an expense category or an account for this line'; end if;
  begin
    if v_id is null then
      insert into finance.budget_lines (budget_id, department_id, expense_category_id, account_id, original_amount, revised_amount, note)
      values (v_budget, nullif(p->>'department_id', '')::uuid, nullif(p->>'expense_category_id', '')::uuid, nullif(p->>'account_id', '')::uuid, v_amt, v_amt, v_note) returning id into v_id;
    elsif b.status = 'draft' then
      update finance.budget_lines set department_id = nullif(p->>'department_id', '')::uuid, expense_category_id = nullif(p->>'expense_category_id', '')::uuid, account_id = nullif(p->>'account_id', '')::uuid,
        original_amount = v_amt, revised_amount = v_amt, note = v_note where id = v_id;
    else
      if v_amt <> l.revised_amount and length(v_note) < 5 then raise exception 'Write the reason for revising an active budget'; end if;
      update finance.budget_lines set revised_amount = v_amt, note = case when v_note = '' then note else v_note end where id = v_id;
    end if;
  exception when unique_violation then raise exception 'This budget already has a line for that combination'; end;
  return v_id;
end $$;

create function public.finance_delete_budget_line(p_id uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare l finance.budget_lines%rowtype; b finance.budgets%rowtype;
begin
  select * into l from finance.budget_lines where id = p_id for update; if not found then raise exception 'Budget line not found'; end if;
  select * into b from finance.budgets where id = l.budget_id;
  if not (finance.is_owner() or finance._accountant_at(b.location_id)) then raise exception 'Only the Owner or the Accountant can manage budgets for this branch'; end if;
  if b.status <> 'draft' then raise exception 'Lines can only be removed from a draft budget'; end if;
  if exists (select 1 from finance.requisitions where budget_line_id = p_id) then raise exception 'Requisitions already use this line'; end if;
  delete from finance.budget_lines where id = p_id;
end $$;

create function public.finance_budget_list(p_year integer default null, p_location bigint default null) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'financial_year', b.financial_year, 'status', b.status, 'location_id', b.location_id, 'branch', l.name,
    'lines', (select count(*) from finance.budget_lines bl where bl.budget_id = b.id),
    'budget', coalesce((select sum(bl.revised_amount) from finance.budget_lines bl where bl.budget_id = b.id), 0)) order by b.financial_year desc, l.name, b.name), '[]'::jsonb)
    from finance.budgets b join public.locations l on l.id = b.location_id where (p_year is null or b.financial_year = p_year) and (p_location is null or b.location_id = p_location)
$$;

/* ---------- audit viewer ---------- */
create function public.finance_audit_list(p_entities text[] default null, p_from date default null, p_to date default null, p_search text default null, p_limit integer default 25, p_offset integer default 0) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select jsonb_build_object('total', coalesce(max(x.total), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total' order by x.at desc), '[]'::jsonb)) from (
    select a.id, a.at, a.action, a.entity, a.record_id, a.location_id, (select name from public.locations where id = a.location_id) as branch,
           (select name from public.profiles where id = a.user_id) as user_name,
           case when a.action = 'update' and a.old_values is not null and a.new_values is not null
                then (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from jsonb_object_keys(a.new_values) k where k <> 'updated_at' and a.new_values -> k is distinct from a.old_values -> k) else '[]'::jsonb end as changed,
           a.old_values, a.new_values, count(*) over () as total
      from finance.audit_logs a
     where (p_entities is null or a.entity = any (p_entities)) and (p_from is null or a.at >= p_from) and (p_to is null or a.at < p_to + 1)
       and (coalesce(p_search, '') = '' or strpos(lower(a.entity || ' ' || a.action || ' ' || a.record_id || ' ' || coalesce((select name from public.profiles where id = a.user_id), '')), lower(p_search)) > 0)
     order by a.at desc limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x
$$;

/* ---------- branch profitability and monthly expenditure ---------- */
create function public.finance_branch_profitability(p_from date, p_to date) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  return jsonb_build_object('from', p_from, 'to', p_to, 'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.branch) from (
    select l.id as location_id, l.name as branch,
           coalesce(sum(ln.credit - ln.debit) filter (where a.account_type = 'revenue'), 0) as revenue,
           coalesce(sum(ln.debit - ln.credit) filter (where a.account_type = 'cost_of_sales'), 0) as cost_of_sales,
           coalesce(sum(ln.debit - ln.credit) filter (where a.account_type = 'operating_expense'), 0) as operating_expenses
      from public.locations l
      left join (select jl.location_id, jl.account_id, jl.debit, jl.credit from finance.journal_lines jl join finance.journal_entries e on e.id = jl.entry_id and e.status in ('posted', 'reversed')
                  where e.entry_date between p_from and p_to) ln on ln.location_id = l.id
      left join finance.chart_of_accounts a on a.id = ln.account_id
     where l.active and finance.can_access_branch(l.id) group by l.id, l.name) x), '[]'::jsonb));
end $$;

create function public.finance_monthly_expenditure(p_year integer, p_location bigint default null) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select jsonb_build_object('year', p_year, 'rows', coalesce(jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'account_type', a.account_type,
    'months', (select jsonb_agg(coalesce(mm.amt, 0) order by g.m) from generate_series(1, 12) g(m) left join (
                 select extract(month from e.entry_date)::int as m, sum(l.debit - l.credit) as amt from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
                  where l.account_id = a.id and extract(year from e.entry_date) = p_year and (p_location is null or l.location_id = p_location) group by 1) mm on mm.m = g.m)) order by a.code), '[]'::jsonb))
    from finance.chart_of_accounts a
   where a.account_type in ('cost_of_sales', 'operating_expense')
     and exists (select 1 from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
                  where l.account_id = a.id and extract(year from e.entry_date) = p_year and (p_location is null or l.location_id = p_location))
$$;

/* ---------- execute privileges ---------- */
revoke execute on all functions in schema finance from public, anon;
grant execute on all functions in schema finance to authenticated;
revoke execute on function finance._owners(), finance._accountants(bigint), finance._grantees(text, bigint), finance._notify(uuid[], text, text, text, uuid, bigint),
  finance._budget_pos(uuid, uuid), finance._budget_exceeded(uuid), finance.next_number(text), finance._progress_requisition(uuid), finance._match_invoice(uuid),
  finance._post_source(text, text, date, bigint, text, text, text, jsonb), finance._ledger_balance(uuid, bigint, date) from authenticated;
do $g$ declare f text; begin
  foreach f in array array[
    'finance_income_statement(date, date, bigint)', 'finance_balance_sheet(date, bigint)', 'finance_cash_flow(date, date, bigint)', 'finance_ap_ageing(date, bigint)', 'finance_ar_ageing(date, bigint)',
    'finance_budget_vs_actual(integer, bigint, uuid)', 'finance_save_budget(jsonb)', 'finance_save_budget_line(jsonb)', 'finance_delete_budget_line(uuid)', 'finance_budget_list(integer, bigint)',
    'finance_audit_list(text[], date, date, text, integer, integer)', 'finance_branch_profitability(date, date)', 'finance_monthly_expenditure(integer, bigint)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $g$;
