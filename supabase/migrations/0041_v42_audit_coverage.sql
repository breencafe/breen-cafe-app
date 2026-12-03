-- Breen Cafe V4.2.7 · closes two gaps in the audit trail.
--  1. public.audit_log (cash and operations audit) blocked UPDATE and DELETE but not TRUNCATE, so its whole history
--     could be emptied in one statement. finance.audit_logs already blocked TRUNCATE; now both do.
--  2. The v4.2 recurring-expense tables were added without audit triggers, so changing a rent amount or pausing a
--     bill left no trace. They now write to finance.audit_logs like every other finance record.
-- Note: a database superuser or the table owner can always disable triggers; for a stronger guarantee export the audit
-- trail regularly (it is now a sheet in the Auditor Pack) and keep point-in-time recovery enabled.

drop trigger if exists audit_log_no_truncate on public.audit_log;
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public._audit_immutable();

drop trigger if exists audit_recurring_expenses on finance.recurring_expenses;
create trigger audit_recurring_expenses after insert or update or delete on finance.recurring_expenses
  for each row execute function finance._audit_row();

drop trigger if exists audit_recurring_expense_runs on finance.recurring_expense_runs;
create trigger audit_recurring_expense_runs after insert or update or delete on finance.recurring_expense_runs
  for each row execute function finance._audit_row();
