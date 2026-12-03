# Database Schema & Migrations — Breen Cafe V4

## 1. Migration Sequence (`supabase/migrations/`)
- **`0001`–`0012`**: Core POS schema (`profiles`, `locations`, `menu_items`, `orders`, `order_items`, `payments`, `refunds`), customer ordering, cash drawer audit, initial school meals, offline idempotent `create_order_idem`, and branch reporting.
- **`0013`–`0022`**: Finance & Accounting module (`finance.user_roles`, `finance.user_branch_access`, `requisitions`, `purchase_orders`, `invoices`, `payment_vouchers`, `journal_entries`, `budgets`, `periods`).
- **`0023`–`0025`**: School Meals Management (`schools`, `meal_streams`, `meal_departments`, `meal_programmes`, `meal_types`, `meal_serving_periods`, `meal_members`, `meal_import_batches`, `meal_serve_v2`, `meal_comprehensive_report`).
- **`0026`–`0028`**: Cafe-wide Accountant access, Manager requisition approval -> CEO payment approval workflow, and Manager cafe-wide branch visibility.
- **`0029_scale_5000_users_hardening.sql`**: `pg_trgm` GIN indexes on `meal_members` & `orders`, covering indexes on `meal_serves`, `orders`, `finance.requisitions`, `finance.payment_vouchers`, and bounded `p_tx_limit` in `meal_comprehensive_report`.
- **`0030_security_rls_auth_hardening.sql`**:
  - Hardens `profiles_manager_update` and adds `trg_guard_profile_privilege_escalation`.
  - Pins `search_path` on `finance._period_guard()`.
  - Adds `unique_violation` recovery in `create_order_idem`.
  - Aligns `reversed_serves` filters (`p_class`, `p_stream`, `p_department`, `p_meal`, `p_period`, `p_status`) in `meal_comprehensive_report`.
- **`0031_enterprise_pos_inventory_finance.sql`**:
  - Adds `barcode` column & partial index on `public.menu_items`.
  - Adds `public.inventory_adjustments` audit table and transactional `adjust_stock_safe` RPC (prevents negative stock).
  - Adds `public.dashboard_summary_v4` server-side KPI aggregation RPC.

- **`0034_v42_ota_finance_pos_auditor.sql`**: crash-alert trigger on `app_errors`, bank statement import/match, recurring expenses, VAT report, `low_stock_items`, PO-to-stock receipt, `branch_eod_comparison`.
- **`0035_v42_fixes.sql`**: corrects 0034 (VAT report column name, recurring-expense runs are now recorded in `finance.recurring_expense_runs`, PO receipt role check) and replaces `dashboard_summary_v4` with a cafe-time-zone (Africa/Kampala) version that uses per-branch stock. Run `supabase/tests/apply_migrations.sh` against an empty scratch database to prove the whole chain applies.
- **`0036_v42_wiring.sql`**: public wrappers the app can call (`finance_vat_report`, `finance_recurring_*`); `receive_goods` now adds delivered quantity to `inventory`; a trigger sends rows queued in `finance.push_outbox` (crash alerts, finance notifications) to the recipient's phones through Expo push.
- **`0037_v42_stock_eod_fixes.sql`**: `branch_eod_comparison` and `low_stock_items` use the cafe day (Africa/Kampala), skip hidden menu items and include branches without their own stock row.
- **`0038_v42_cleanup.sql`**: drops the unused `finance.receive_po_to_stock`; goods receipts (`receive_goods`) are the only route that adds purchased stock.
- **`0039_v42_sargable_reports.sql`**: VAT, dashboard and end-of-day reports use index-friendly date ranges (same results, no full scan of orders); adds `refunds_created_idx`.
- **`0040_v42_payment_backstops.sql`**: unique indexes so a voucher has one successful payment and a mobile-money transaction ID is used once; stops with a list of rows if existing data already conflicts.
- **`0041_v42_audit_coverage.sql`**: TRUNCATE guard on `public.audit_log`; audit triggers on the recurring-expense tables.
