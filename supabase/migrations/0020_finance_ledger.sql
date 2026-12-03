-- Breen Cafe · Finance · double-entry engine: chart of accounts, journals, posting, reversals, periods, bank reconciliation, ledger reads.
-- Run after 0019.  The balance, period and "never edit a posted journal" rules were laid down in 0015; these functions are the controlled way in.

/* ---------- chart of accounts (Accountant only) ---------- */
create function public.finance_save_account(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; a finance.chart_of_accounts%rowtype; v_code text := trim(coalesce(p->>'code', '')); v_name text := trim(coalesce(p->>'name', ''));
        v_type text := p->>'account_type'; v_parent uuid := nullif(p->>'parent_id', '')::uuid;
begin
  if not finance.is_accountant() then raise exception 'Only the Accountant can change the chart of accounts'; end if;
  if v_code !~ '^[0-9A-Za-z.-]{2,12}$' then raise exception 'The account code needs 2 to 12 letters, digits, dots or dashes'; end if;
  if v_name = '' then raise exception 'Name the account'; end if;
  if v_type not in ('asset', 'liability', 'equity', 'revenue', 'cost_of_sales', 'operating_expense') then raise exception 'Choose the account type'; end if;
  if v_parent is not null and not exists (select 1 from finance.chart_of_accounts where id = v_parent) then raise exception 'Parent account not found'; end if;
  if v_id is null then
    if exists (select 1 from finance.chart_of_accounts where code = v_code) then raise exception 'The code % is already used', v_code; end if;
    insert into finance.chart_of_accounts (code, name, account_type, category, parent_id, is_postable, active)
    values (v_code, v_name, v_type, coalesce(p->>'category', ''), v_parent, coalesce((p->>'is_postable')::boolean, true), true) returning id into v_id;
  else
    select * into a from finance.chart_of_accounts where id = v_id for update;
    if not found then raise exception 'Account not found'; end if;
    if exists (select 1 from finance.chart_of_accounts where code = v_code and id <> v_id) then raise exception 'The code % is already used', v_code; end if;
    if v_type <> a.account_type and exists (select 1 from finance.journal_lines where account_id = v_id) then raise exception 'The type cannot change once the account has postings'; end if;
    if a.system_key is not null and (v_type <> a.account_type or coalesce((p->>'active')::boolean, true) = false) then
      raise exception 'This account is used by automatic posting, so it cannot change type or be switched off'; end if;
    if v_parent = v_id then raise exception 'An account cannot be its own parent'; end if;
    update finance.chart_of_accounts set code = v_code, name = v_name, account_type = v_type, category = coalesce(p->>'category', category), parent_id = v_parent,
      is_postable = coalesce((p->>'is_postable')::boolean, is_postable), active = coalesce((p->>'active')::boolean, active) where id = v_id;
  end if;
  return v_id;
end $$;

create function public.finance_account_list(p_search text default null, p_include_inactive boolean default false) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'code', a.code, 'name', a.name, 'account_type', a.account_type, 'category', a.category, 'parent_id', a.parent_id,
           'is_postable', a.is_postable, 'active', a.active, 'system', a.system_key is not null, 'normal_balance', a.normal_balance,
           'has_postings', exists (select 1 from finance.journal_lines l where l.account_id = a.id)) order by a.code), '[]'::jsonb)
    from finance.chart_of_accounts a
   where (coalesce(p_include_inactive, false) or a.active) and (coalesce(p_search, '') = '' or strpos(lower(a.code || ' ' || a.name), lower(p_search)) > 0)
$$;

/* ---------- journals ---------- */
-- Creates or replaces a DRAFT journal. It must already balance; posting then re-checks everything in the database.
create function public.finance_save_journal(p jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_loc bigint := nullif(p->>'location_id', '')::bigint; e finance.journal_entries%rowtype;
        v_type text := coalesce(p->>'journal_type', 'manual'); v_date date := nullif(p->>'entry_date', '')::date; ln jsonb; n integer := 0; v_dr numeric := 0; v_cr numeric := 0; d numeric; c numeric;
begin
  if v_id is not null then
    select * into e from finance.journal_entries where id = v_id for update;
    if not found then raise exception 'Journal not found'; end if;
    if e.status <> 'draft' then raise exception 'A posted journal cannot be edited. Reverse it instead'; end if;
    v_loc := e.location_id;
  end if;
  if v_loc is null then raise exception 'Choose a branch'; end if;
  if not finance._accountant_at(v_loc) then raise exception 'Only the Accountant can create journals for this branch'; end if;
  if v_type not in ('manual', 'purchase', 'sales', 'cash_receipt', 'cash_payment', 'bank', 'depreciation', 'adjustment', 'opening') then raise exception 'Reversals are made with the Reverse button'; end if;
  if v_date is null then raise exception 'Enter the transaction date'; end if;
  if jsonb_typeof(p->'lines') is distinct from 'array' or jsonb_array_length(p->'lines') < 2 then raise exception 'A journal needs at least two lines'; end if;
  for ln in select value from jsonb_array_elements(p->'lines') loop
    d := coalesce((ln->>'debit')::numeric, 0); c := coalesce((ln->>'credit')::numeric, 0);
    if d < 0 or c < 0 or (d > 0 and c > 0) or (d = 0 and c = 0) then raise exception 'Each line needs either a debit or a credit amount'; end if;
    if not exists (select 1 from finance.chart_of_accounts a where a.id = nullif(ln->>'account_id', '')::uuid and a.active and a.is_postable) then raise exception 'Choose an active account for every line'; end if;
    v_dr := v_dr + d; v_cr := v_cr + c;
  end loop;
  if round(v_dr, 2) <> round(v_cr, 2) then
    raise exception 'Unbalanced journal: debits (UGX %) do not equal credits (UGX %)', to_char(v_dr, 'FM999,999,999,990.00'), to_char(v_cr, 'FM999,999,999,990.00'); end if;

  if v_id is null then
    insert into finance.journal_entries (entry_date, journal_type, reference, description, location_id, created_by)
    values (v_date, v_type, coalesce(p->>'reference', ''), coalesce(p->>'description', ''), v_loc, auth.uid()) returning id into v_id;
  else
    update finance.journal_entries set entry_date = v_date, journal_type = v_type, reference = coalesce(p->>'reference', ''), description = coalesce(p->>'description', '') where id = v_id;
    delete from finance.journal_lines where entry_id = v_id;
  end if;
  for ln in select value from jsonb_array_elements(p->'lines') loop
    n := n + 1;
    insert into finance.journal_lines (entry_id, line_no, account_id, debit, credit, description, location_id, cost_centre)
    values (v_id, n, (ln->>'account_id')::uuid, coalesce((ln->>'debit')::numeric, 0), coalesce((ln->>'credit')::numeric, 0), coalesce(ln->>'description', ''), v_loc, coalesce(ln->>'cost_centre', ''));
  end loop;
  return v_id;
end $$;

create function public.post_journal_entry(p_id uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare e finance.journal_entries%rowtype;
begin
  select * into e from finance.journal_entries where id = p_id for update;
  if not found or not finance._accountant_at(e.location_id) then raise exception 'Journal not found'; end if;
  if e.status <> 'draft' then raise exception 'This journal is already %', e.status; end if;
  update finance.journal_entries set status = 'posted' where id = p_id;   -- the guard trigger checks balance, period, accounts and branch
end $$;

create function public.finance_discard_journal(p_id uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare e finance.journal_entries%rowtype;
begin
  select * into e from finance.journal_entries where id = p_id for update;
  if not found or not finance._accountant_at(e.location_id) then raise exception 'Journal not found'; end if;
  if e.status <> 'draft' then raise exception 'Only a draft can be discarded. Posted journals are reversed, never deleted'; end if;
  delete from finance.journal_entries where id = p_id;
end $$;

-- Corrects a posted journal with a mirror-image entry. The original stays in the books, marked reversed.
create function public.reverse_journal_entry(p_id uuid, p_reason text, p_date date default null) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare e finance.journal_entries%rowtype; v_new uuid;
begin
  select * into e from finance.journal_entries where id = p_id for update;
  if not found or not finance._accountant_at(e.location_id) then raise exception 'Journal not found'; end if;
  if e.status = 'reversed' then raise exception 'This journal has already been reversed'; end if;
  if e.status <> 'posted' then raise exception 'Discard a draft instead of reversing it'; end if;
  if e.journal_type = 'reversal' then raise exception 'A reversal cannot be reversed. Post a new journal instead'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Say why the journal is being reversed'; end if;
  insert into finance.journal_entries (entry_date, journal_type, reference, description, location_id, reverses_id, created_by)
  values (coalesce(p_date, public.cafe_today()), 'reversal', 'Reversal of ' || e.number, 'Reversal of ' || e.number || ': ' || trim(p_reason), e.location_id, e.id, auth.uid()) returning id into v_new;
  insert into finance.journal_lines (entry_id, line_no, account_id, debit, credit, description, location_id, cost_centre)
  select v_new, line_no, account_id, credit, debit, 'Reversal: ' || description, location_id, cost_centre from finance.journal_lines where entry_id = e.id;
  update finance.journal_entries set status = 'posted' where id = v_new;
  update finance.journal_entries set status = 'reversed' where id = e.id;
  return v_new;
end $$;

-- Idempotent posting for system-made journals (sales, purchases, payments...). One live journal per source, however many times it is called.
-- Lines carry either account_id or a system "key" (for example 'accounts_payable'). Internal: not callable from the app.
create function finance._post_source(p_type text, p_source text, p_date date, p_loc bigint, p_jtype text, p_ref text, p_desc text, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_id uuid; ln jsonb; n integer := 0; v_acc uuid;
begin
  select id into v_id from finance.journal_entries where source_type = p_type and source_id = p_source and reverses_id is null;
  if found then return v_id; end if;
  begin
    insert into finance.journal_entries (entry_date, journal_type, reference, description, location_id, source_type, source_id, created_by)
    values (p_date, p_jtype, coalesce(p_ref, ''), coalesce(p_desc, ''), p_loc, p_type, p_source, auth.uid()) returning id into v_id;
  exception when unique_violation then
    select id into v_id from finance.journal_entries where source_type = p_type and source_id = p_source and reverses_id is null; return v_id;
  end;
  for ln in select value from jsonb_array_elements(p_lines) loop
    n := n + 1;
    v_acc := coalesce(nullif(ln->>'account_id', '')::uuid, (select id from finance.chart_of_accounts where system_key = ln->>'key'));
    if v_acc is null then raise exception 'No account found for %', coalesce(ln->>'key', 'a posting line'); end if;
    insert into finance.journal_lines (entry_id, line_no, account_id, debit, credit, description, location_id, cost_centre)
    values (v_id, n, v_acc, coalesce((ln->>'debit')::numeric, 0), coalesce((ln->>'credit')::numeric, 0), coalesce(ln->>'description', ''), p_loc, coalesce(ln->>'cost_centre', ''));
  end loop;
  update finance.journal_entries set status = 'posted' where id = v_id;
  return v_id;
end $$;

/* ---------- accounting periods ---------- */
create function public.finance_add_period(p_name text, p_start date, p_end date) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare v_id uuid;
begin
  if not finance.is_accountant() then raise exception 'Only the Accountant can add accounting periods'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 or p_start is null or p_end is null then raise exception 'Enter a name, start date and end date'; end if;
  if p_end < p_start then raise exception 'The end date cannot be before the start date'; end if;
  begin
    insert into finance.accounting_periods (name, start_date, end_date) values (trim(p_name), p_start, p_end) returning id into v_id;
  exception when exclusion_violation then raise exception 'That period overlaps an existing one';
            when unique_violation then raise exception 'A period called % already exists', trim(p_name);
  end;
  return v_id;
end $$;

create function public.close_accounting_period(p_id uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare pr finance.accounting_periods%rowtype; v_drafts integer;
begin
  if not (finance.is_owner() or finance.is_accountant()) then raise exception 'Only the Accountant or the Owner can close a period'; end if;
  select * into pr from finance.accounting_periods where id = p_id for update;
  if not found then raise exception 'Period not found'; end if;
  if not finance.is_owner() and exists (select 1 from public.locations l where l.active and not finance.can_access_branch(l.id)) then
    raise exception 'Closing a period affects every branch. Ask the Owner, or get access to all branches first'; end if;
  if pr.status = 'closed' then raise exception 'This period is already closed'; end if;
  if pr.end_date >= public.cafe_today() then raise exception 'A period can only be closed after it has ended (%)', pr.end_date; end if;
  select count(*) into v_drafts from finance.journal_entries where entry_date between pr.start_date and pr.end_date and status = 'draft';
  if v_drafts > 0 then raise exception 'Post or discard the % draft journal(s) in this period first', v_drafts; end if;
  update finance.accounting_periods set status = 'closed', closed_by = auth.uid(), closed_at = now() where id = p_id;
end $$;

create function public.finance_reopen_period(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, finance as $$
declare v_n integer;
begin
  perform finance.require_owner();
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required to re-open a period'; end if;
  perform set_config('finance.allow_reopen', 'on', true);
  update finance.accounting_periods set status = 'open', closed_by = null, closed_at = null where id = p_id and status = 'closed';
  get diagnostics v_n = row_count;
  perform set_config('finance.allow_reopen', 'off', true);
  if v_n = 0 then raise exception 'That period is not closed'; end if;
  insert into finance.audit_logs (user_id, action, entity, record_id, new_values) values (auth.uid(), 'reopen_period', 'accounting_periods', p_id::text, jsonb_build_object('reason', trim(p_reason)));
end $$;

create function public.finance_periods() returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'start_date', p.start_date, 'end_date', p.end_date, 'status', p.status, 'closed_at', p.closed_at,
    'drafts', (select count(*) from finance.journal_entries e where e.entry_date between p.start_date and p.end_date and e.status = 'draft'),
    'posted', (select count(*) from finance.journal_entries e where e.entry_date between p.start_date and p.end_date and e.status in ('posted', 'reversed'))) order by p.start_date desc), '[]'::jsonb)
    from finance.accounting_periods p
$$;

/* ---------- ledger reads (run as the caller: row level security limits them to their branches) ---------- */
create function public.finance_journal_list(p_types text[] default null, p_statuses text[] default null, p_location bigint default null, p_from date default null, p_to date default null,
                                            p_search text default null, p_limit integer default 20, p_offset integer default 0) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select jsonb_build_object('total', coalesce(max(x.total), 0), 'rows', coalesce(jsonb_agg(to_jsonb(x) - 'total' order by x.entry_date desc, x.number desc), '[]'::jsonb)) from (
    select e.id, e.number, e.entry_date, e.journal_type, e.reference, e.description, e.location_id, l.name as location_name, e.status, e.source_type, e.reverses_id,
           coalesce((select sum(jl.debit) from finance.journal_lines jl where jl.entry_id = e.id), 0) as amount,
           (select name from public.profiles where id = e.created_by) as created_by_name, count(*) over () as total
      from finance.journal_entries e join public.locations l on l.id = e.location_id
     where (p_types is null or e.journal_type = any (p_types)) and (p_statuses is null or e.status = any (p_statuses)) and (p_location is null or e.location_id = p_location)
       and (p_from is null or e.entry_date >= p_from) and (p_to is null or e.entry_date <= p_to)
       and (coalesce(p_search, '') = '' or strpos(lower(e.number || ' ' || e.reference || ' ' || e.description), lower(p_search)) > 0)
     order by e.entry_date desc, e.number desc limit least(greatest(coalesce(p_limit, 20), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x
$$;

create function public.finance_journal_get(p_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare e finance.journal_entries%rowtype;
begin
  select * into e from finance.journal_entries where id = p_id;
  if not found then raise exception 'Journal not found'; end if;
  return to_jsonb(e) || jsonb_build_object(
    'location_name', (select name from public.locations where id = e.location_id), 'created_by_name', (select name from public.profiles where id = e.created_by),
    'posted_by_name', (select name from public.profiles where id = e.posted_by),
    'reverses_number', (select number from finance.journal_entries where id = e.reverses_id),
    'reversed_by', (select jsonb_build_object('id', r.id, 'number', r.number) from finance.journal_entries r where r.reverses_id = e.id),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'line_no', l.line_no, 'account_id', l.account_id, 'code', a.code, 'name', a.name, 'debit', l.debit, 'credit', l.credit,
                'description', l.description, 'cost_centre', l.cost_centre) order by l.line_no)
              from finance.journal_lines l join finance.chart_of_accounts a on a.id = l.account_id where l.entry_id = e.id), '[]'::jsonb));
end $$;

create function public.finance_ledger(p_account uuid, p_from date, p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare v_open numeric; v_rows jsonb; a finance.chart_of_accounts%rowtype;
begin
  select * into a from finance.chart_of_accounts where id = p_account;
  if not found then raise exception 'Account not found'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  select coalesce(sum(l.debit - l.credit), 0) into v_open from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
   where l.account_id = p_account and e.entry_date < p_from and (p_location is null or l.location_id = p_location);
  select coalesce(jsonb_agg(jsonb_build_object('entry_id', m.entry_id, 'date', m.entry_date, 'number', m.number, 'reference', m.reference, 'description', coalesce(nullif(m.description, ''), m.entry_desc),
           'location_id', m.location_id, 'debit', m.debit, 'credit', m.credit, 'balance', v_open + m.running) order by m.entry_date, m.number, m.line_no), '[]'::jsonb) into v_rows from (
    select e.id as entry_id, e.entry_date, e.number, e.reference, e.description as entry_desc, l.description, l.location_id, l.debit, l.credit, l.line_no,
           sum(l.debit - l.credit) over (order by e.entry_date, e.number, l.line_no rows unbounded preceding) as running
      from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
     where l.account_id = p_account and e.entry_date between p_from and p_to and (p_location is null or l.location_id = p_location)) m;
  return jsonb_build_object('account', jsonb_build_object('id', a.id, 'code', a.code, 'name', a.name, 'normal_balance', a.normal_balance), 'opening', v_open, 'rows', v_rows);
end $$;

create function public.finance_trial_balance(p_to date, p_location bigint default null) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare v_rows jsonb; v_dr numeric; v_cr numeric;
begin
  if p_to is null then raise exception 'Choose the date'; end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.code), '[]'::jsonb) into v_rows from (
    select a.id as account_id, a.code, a.name, a.account_type, greatest(sum(l.debit - l.credit), 0) as debit, greatest(sum(l.credit - l.debit), 0) as credit
      from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
      join finance.chart_of_accounts a on a.id = l.account_id
     where e.entry_date <= p_to and (p_location is null or l.location_id = p_location)
     group by a.id, a.code, a.name, a.account_type having sum(l.debit - l.credit) <> 0) r;
  select coalesce(sum((x->>'debit')::numeric), 0), coalesce(sum((x->>'credit')::numeric), 0) into v_dr, v_cr from jsonb_array_elements(v_rows) x;
  return jsonb_build_object('as_at', p_to, 'rows', v_rows, 'total_debit', v_dr, 'total_credit', v_cr, 'balanced', round(v_dr, 2) = round(v_cr, 2));
end $$;

/* ---------- bank reconciliation ---------- */
create function finance._ledger_balance(p_account uuid, p_loc bigint, p_to date) returns numeric
language sql stable security definer set search_path = finance as $$
  select coalesce(sum(l.debit - l.credit), 0) from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
   where l.account_id = p_account and l.location_id = p_loc and e.entry_date <= p_to $$;

create function public.finance_add_bank_transactions(p_account uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, finance as $$
declare ba finance.bank_accounts%rowtype; r jsonb; v_added integer := 0; v_skipped integer := 0; v_date date; v_amt numeric;
begin
  select * into ba from finance.bank_accounts where id = p_account;
  if not found or not finance._accountant_at(ba.location_id) then raise exception 'Account not found'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Enter at least one statement line'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    v_date := nullif(r->>'txn_date', '')::date; v_amt := nullif(r->>'amount', '')::numeric;
    if v_date is null or v_amt is null or v_amt = 0 then raise exception 'Every statement line needs a date and a non-zero amount'; end if;
    if exists (select 1 from finance.bank_transactions where bank_account_id = p_account and txn_date = v_date and amount = v_amt and reference = coalesce(r->>'reference', '') and description = coalesce(r->>'description', '')) then
      v_skipped := v_skipped + 1; continue; end if;
    insert into finance.bank_transactions (bank_account_id, location_id, txn_date, description, reference, amount) values (p_account, ba.location_id, v_date, coalesce(r->>'description', ''), coalesce(r->>'reference', ''), v_amt);
    v_added := v_added + 1;
  end loop;
  return jsonb_build_object('added', v_added, 'skipped', v_skipped);
end $$;

create function public.finance_bank_workspace(p_account uuid, p_to date default null) returns jsonb
language plpgsql stable security invoker set search_path = public, finance as $$
declare ba finance.bank_accounts%rowtype; v_to date := coalesce(p_to, public.cafe_today()); v_book numeric; v_stmt jsonb; v_led jsonb;
begin
  select * into ba from finance.bank_accounts where id = p_account;
  if not found then raise exception 'Account not found'; end if;
  if ba.account_id is null then raise exception 'This account is not linked to a ledger account yet'; end if;
  select coalesce(sum(l.debit - l.credit), 0) into v_book from finance.journal_lines l join finance.journal_entries e on e.id = l.entry_id and e.status in ('posted', 'reversed')
   where l.account_id = ba.account_id and l.location_id = ba.location_id and e.entry_date <= v_to;
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'txn_date', t.txn_date, 'description', t.description, 'reference', t.reference, 'amount', t.amount,
           'matched', t.journal_line_id is not null, 'suggestion', s.sug) order by t.txn_date, t.created_at), '[]'::jsonb) into v_stmt
    from finance.bank_transactions t
    left join lateral (select jsonb_build_object('line_id', jl.id, 'number', je.number, 'date', je.entry_date, 'description', coalesce(nullif(jl.description, ''), je.description)) as sug
                         from finance.journal_lines jl join finance.journal_entries je on je.id = jl.entry_id and je.status in ('posted', 'reversed')
                        where t.journal_line_id is null and jl.account_id = ba.account_id and jl.location_id = ba.location_id and jl.debit - jl.credit = t.amount
                          and not exists (select 1 from finance.bank_transactions x where x.journal_line_id = jl.id)
                        order by abs(je.entry_date - t.txn_date) limit 1) s on true
   where t.bank_account_id = p_account and not t.reconciled;
  select coalesce(jsonb_agg(jsonb_build_object('id', jl.id, 'number', je.number, 'date', je.entry_date, 'reference', je.reference, 'description', coalesce(nullif(jl.description, ''), je.description),
           'amount', jl.debit - jl.credit) order by je.entry_date, je.number), '[]'::jsonb) into v_led
    from finance.journal_lines jl join finance.journal_entries je on je.id = jl.entry_id and je.status in ('posted', 'reversed')
   where jl.account_id = ba.account_id and jl.location_id = ba.location_id and je.entry_date <= v_to and not exists (select 1 from finance.bank_transactions x where x.journal_line_id = jl.id);
  return jsonb_build_object('account', jsonb_build_object('id', ba.id, 'name', ba.name, 'kind', ba.kind, 'location_id', ba.location_id), 'as_at', v_to, 'book_balance', v_book,
    'statement', v_stmt, 'ledger', v_led,
    'last_reconciled', (select max(statement_date) from finance.bank_reconciliations where bank_account_id = p_account and status = 'completed'));
end $$;

create function public.finance_match_bank_transaction(p_txn uuid, p_line uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare t finance.bank_transactions%rowtype; ba finance.bank_accounts%rowtype; l finance.journal_lines%rowtype;
begin
  select * into t from finance.bank_transactions where id = p_txn for update;
  if not found or not finance._accountant_at(t.location_id) then raise exception 'Statement line not found'; end if;
  if t.reconciled or t.journal_line_id is not null then raise exception 'This statement line is already matched'; end if;
  select * into ba from finance.bank_accounts where id = t.bank_account_id;
  select jl.* into l from finance.journal_lines jl join finance.journal_entries je on je.id = jl.entry_id and je.status in ('posted', 'reversed') where jl.id = p_line;
  if not found or l.account_id is distinct from ba.account_id or l.location_id <> t.location_id then raise exception 'That ledger line is not on this account'; end if;
  if l.debit - l.credit <> t.amount then raise exception 'The amounts differ: statement UGX %, ledger UGX %', to_char(t.amount, 'FM999,999,999,990.00'), to_char(l.debit - l.credit, 'FM999,999,999,990.00'); end if;
  if exists (select 1 from finance.bank_transactions where journal_line_id = p_line) then raise exception 'That ledger line is already matched to another statement line'; end if;
  update finance.bank_transactions set journal_line_id = p_line where id = p_txn;
end $$;

create function public.finance_unmatch_bank_transaction(p_txn uuid) returns void
language plpgsql security definer set search_path = public, finance as $$
declare t finance.bank_transactions%rowtype;
begin
  select * into t from finance.bank_transactions where id = p_txn for update;
  if not found or not finance._accountant_at(t.location_id) then raise exception 'Statement line not found'; end if;
  if t.reconciled then raise exception 'A reconciled line cannot be unmatched'; end if;
  update finance.bank_transactions set journal_line_id = null where id = p_txn;
end $$;

-- A statement line with nothing in the books yet (bank charges, interest): books it against the chosen account and matches it.
create function public.finance_bank_adjust(p_txn uuid, p_contra uuid, p_description text default '') returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare t finance.bank_transactions%rowtype; ba finance.bank_accounts%rowtype; v_je uuid; v_line uuid; v_desc text := coalesce(nullif(trim(p_description), ''), 'Bank statement: ' || coalesce(nullif((select description from finance.bank_transactions where id = p_txn), ''), 'item'));
begin
  select * into t from finance.bank_transactions where id = p_txn for update;
  if not found or not finance._accountant_at(t.location_id) then raise exception 'Statement line not found'; end if;
  if t.reconciled or t.journal_line_id is not null then raise exception 'This statement line is already matched'; end if;
  select * into ba from finance.bank_accounts where id = t.bank_account_id;
  if ba.account_id is null then raise exception 'This account is not linked to a ledger account yet'; end if;
  if p_contra is null or p_contra = ba.account_id or not exists (select 1 from finance.chart_of_accounts where id = p_contra and active and is_postable) then raise exception 'Choose the account to book it against'; end if;
  v_je := finance._post_source('bank_txn', t.id::text, t.txn_date, t.location_id, 'bank', t.reference, v_desc,
    case when t.amount > 0 then jsonb_build_array(jsonb_build_object('account_id', ba.account_id, 'debit', t.amount, 'description', v_desc), jsonb_build_object('account_id', p_contra, 'credit', t.amount, 'description', v_desc))
         else jsonb_build_array(jsonb_build_object('account_id', p_contra, 'debit', -t.amount, 'description', v_desc), jsonb_build_object('account_id', ba.account_id, 'credit', -t.amount, 'description', v_desc)) end);
  select id into v_line from finance.journal_lines where entry_id = v_je and account_id = ba.account_id limit 1;
  update finance.bank_transactions set journal_line_id = v_line where id = p_txn;
  return v_je;
end $$;

-- Statement balance + items in the books but not yet on the statement = book balance, with every statement line matched.
create function public.finance_complete_reconciliation(p_account uuid, p_date date, p_statement_balance numeric) returns uuid
language plpgsql security definer set search_path = public, finance as $$
declare ba finance.bank_accounts%rowtype; v_book numeric; v_out numeric; v_left integer; v_id uuid;
begin
  select * into ba from finance.bank_accounts where id = p_account;
  if not found or not finance._accountant_at(ba.location_id) then raise exception 'Account not found'; end if;
  if ba.account_id is null then raise exception 'This account is not linked to a ledger account yet'; end if;
  if p_date is null or p_date > public.cafe_today() then raise exception 'Choose the statement date (not in the future)'; end if;
  if p_statement_balance is null then raise exception 'Enter the closing balance shown on the statement'; end if;
  select count(*) into v_left from finance.bank_transactions where bank_account_id = p_account and txn_date <= p_date and journal_line_id is null and not reconciled;
  if v_left > 0 then raise exception 'Match or book the % unmatched statement line(s) first', v_left; end if;
  v_book := finance._ledger_balance(ba.account_id, ba.location_id, p_date);
  select coalesce(sum(jl.debit - jl.credit), 0) into v_out from finance.journal_lines jl join finance.journal_entries je on je.id = jl.entry_id and je.status in ('posted', 'reversed')
   where jl.account_id = ba.account_id and jl.location_id = ba.location_id and je.entry_date <= p_date and not exists (select 1 from finance.bank_transactions x where x.journal_line_id = jl.id);
  if round(p_statement_balance + v_out - v_book, 2) <> 0 then
    raise exception 'It does not reconcile: statement UGX % plus items not yet on the statement UGX % makes UGX %, but the books show UGX % (difference UGX %)',
      to_char(p_statement_balance, 'FM999,999,999,990.00'), to_char(v_out, 'FM999,999,999,990.00'), to_char(p_statement_balance + v_out, 'FM999,999,999,990.00'),
      to_char(v_book, 'FM999,999,999,990.00'), to_char(p_statement_balance + v_out - v_book, 'FM999,999,999,990.00'); end if;
  begin
    insert into finance.bank_reconciliations (bank_account_id, location_id, statement_date, statement_balance, book_balance, status, prepared_by, completed_at)
    values (p_account, ba.location_id, p_date, p_statement_balance, v_book, 'completed', auth.uid(), now()) returning id into v_id;
  exception when unique_violation then raise exception 'This account was already reconciled to %', p_date; end;
  update finance.bank_transactions set reconciled = true, reconciliation_id = v_id where bank_account_id = p_account and txn_date <= p_date and journal_line_id is not null and not reconciled;
  return v_id;
end $$;

create function public.finance_reconciliations(p_account uuid) returns jsonb
language sql stable security invoker set search_path = public, finance as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'statement_date', r.statement_date, 'statement_balance', r.statement_balance, 'book_balance', r.book_balance, 'status', r.status,
    'prepared_by', (select name from public.profiles where id = r.prepared_by), 'completed_at', r.completed_at,
    'lines', (select count(*) from finance.bank_transactions t where t.reconciliation_id = r.id)) order by r.statement_date desc), '[]'::jsonb)
    from finance.bank_reconciliations r where r.bank_account_id = p_account
$$;

/* ---------- execute privileges ---------- */
revoke execute on all functions in schema finance from public, anon;
grant execute on all functions in schema finance to authenticated;
revoke execute on function finance._owners(), finance._accountants(bigint), finance._grantees(text, bigint), finance._notify(uuid[], text, text, text, uuid, bigint),
  finance._budget_pos(uuid, uuid), finance._budget_exceeded(uuid), finance.next_number(text), finance._progress_requisition(uuid), finance._match_invoice(uuid),
  finance._post_source(text, text, date, bigint, text, text, text, jsonb), finance._ledger_balance(uuid, bigint, date) from authenticated;
do $g$ declare f text; begin
  foreach f in array array[
    'finance_save_account(jsonb)', 'finance_account_list(text, boolean)', 'finance_save_journal(jsonb)', 'post_journal_entry(uuid)', 'finance_discard_journal(uuid)',
    'reverse_journal_entry(uuid, text, date)', 'finance_add_period(text, date, date)', 'close_accounting_period(uuid)', 'finance_reopen_period(uuid, text)', 'finance_periods()',
    'finance_journal_list(text[], text[], bigint, date, date, text, integer, integer)', 'finance_journal_get(uuid)', 'finance_ledger(uuid, date, date, bigint)',
    'finance_trial_balance(date, bigint)', 'finance_add_bank_transactions(uuid, jsonb)', 'finance_bank_workspace(uuid, date)', 'finance_match_bank_transaction(uuid, uuid)',
    'finance_unmatch_bank_transaction(uuid)', 'finance_bank_adjust(uuid, uuid, text)', 'finance_complete_reconciliation(uuid, date, numeric)', 'finance_reconciliations(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $g$;
