# Changelog — Breen Cafe V4 Enterprise Production Edition

## [4.2.0] - 2026-12-03 (Debug, Update & Upgrade)
### Fixed
- **0018 would not apply on a fresh database**: `finance_invoice_list` had two columns called `total` (the invoice amount and the row count), so `x.total` was ambiguous. The count is now `total_rows`; invoice totals are no longer overwritten in the list rows.
- **0031/0032 referenced a table that does not exist** (`menu_item_hidden`; the real table is `menu_branch_hidden`). This broke the branch dashboard summary and made the 0032 stock backfill fail.
- **VAT report (0034)** read `supplier_invoices.tax_amount` (real column: `vat_amount`) and so raised an error; fixed in `0035`, which also excludes cancelled invoices and limits managers to their own branch.
- **Recurring expenses (0034)** advanced `next_run_date` but recorded nothing, so due expenses silently disappeared. `0035` adds `finance.recurring_expense_runs`, records every due occurrence once (unique per expense + date) and catches up missed periods.
- **PO receipt to stock (0034)** let accountants in, then failed inside `adjust_stock_safe` (owner/manager only). Role check aligned.
- **"Today" in Uganda**: dashboard and VAT figures used UTC dates, so 00:00-03:00 local time showed yesterday. They now use the cafe time zone; branch low-stock uses per-branch stock.
- **Auditor Pack `.xlsx`** used a non-existent `freezeHeaderRow` option, so headers were never frozen or styled; now uses `headers` + `freezeHeader` + filter.
- **Supabase key variable**: code read `EXPO_PUBLIC_SUPABASE_KEY` while the README, production guide and CI used `EXPO_PUBLIC_SUPABASE_ANON_KEY`. The app now accepts the `ANON_KEY` name (the old name still works) and `.env.example` matches the docs.
- **CI**: `secrets` is not allowed in a job-level `if` (the staging job could never be evaluated); replaced by a detect job. The 20-session concurrency test used a bare `wait`, which hides failures; each session is now checked. Playwright/serve are installed on demand because they are not in `package.json`.
- `supabase/tests/finance_phase8.sql` compared `name[]` to `text[]`.

### Wired into the app (migrations 0036 and 0037)
- **Missing file**: `settings.tsx` imported `@/components/UpdateCard`, which was not in the project, so the app could not build. Created it: shows the version and a "Check for updates" button (over-the-air). `updates.ts` now catches network errors instead of throwing.
- **Recurring expenses** and **VAT report** screens under Finance (new "Recurring" and "VAT" tabs), backed by public wrappers (`finance_recurring_*`, `finance_vat_report`) because the app can only reach the `public` schema.
- **Purchase orders feed stock**: `receive_goods` now adds the delivered quantity to the linked ingredient in `inventory` in the same transaction.
- **Crash and finance alerts are actually sent**: rows queued in `finance.push_outbox` are pushed to the recipient's phones (Expo push via pg_net) by a trigger; before, nothing ever sent them.
- **Low-stock card** on Stock and **End of day by branch** card on the Dashboard (owner, manager, accountant). 0037 fixes both underlying reports: cafe-time-zone day, hidden menu items skipped, branches without a stock row included.

- **Auditor Pack is now complete**: About (scope, period, preparer), Trial Balance, General Ledger (every account with movement, with opening balances), Journals (one row per line with preparer/poster), Income Statement, Balance Sheet, AP and AR Ageing, VAT and Audit Trail, for the period chosen on the Reports screen. Amounts are real numbers (they were formatted text), journals are fetched 100 per page with a cap of 1,500 and a note when truncated. The logic moved out of an inline button handler into `src/lib/auditorPack.ts`; the old handler also called the statement builders without their required branch argument.

### Offline order queue
- The saved-orders screen and banner already existed (count, send now, try again, discard), so nothing was added there. Reviewing it for the lost-reply and two-actions-at-once cases found a real bug: when a send run finished, its result was written back over the queue, so an order the cashier **discarded while the run was in progress could reappear**, and **"Try again" pressed during a run could be flipped back to "failed"**. `mergeAfterSync` (pure, in `outbox.ts`) now combines the run's result with the person's actions, and the Outbox context uses it. New tests: reply lost after the server saved the order (retry creates no second order), discard during a run, "Try again" during a run, order taken during a run.

### Audit trail (migration 0041)
- `public.audit_log` blocked UPDATE/DELETE but not TRUNCATE; it now blocks all three, like `finance.audit_logs`. The v4.2 recurring-expense tables had no audit triggers, so rent or bill changes left no trace; they are audited now. `supabase/tests/security/audit_immutable.sql` proves edit, delete and truncate are refused on both logs, and fails if any future finance table is added without an audit trigger (queues and counters are listed as exempt).
- The Auditor Pack gained a tenth sheet, **Audit Trail** (every finance change in the period: when, action, record, branch, user, fields changed; newest 2,000 with a note if more). Triggers can still be disabled by a database superuser, so keep point-in-time recovery on and export the pack regularly.

### Payment safety (migration 0040)
- Audit result: the application path was already safe (the voucher is locked, must be "approved", and the unpaid balance is reserved when a voucher is created; an invoice also has `paid_amount <= total`). Added database backstops so any other writer is held to the same rules: one successful payment per voucher, and a given MTN/Airtel transaction ID can settle only one successful payment (case and spaces ignored). Bank and card references are deliberately not unique, because one transfer can settle several invoices. The migration refuses to run, and lists the offending rows, if existing data already breaks a rule; it never edits data. `supabase/tests/security/payment_double_release.sql` covers all of it and runs in CI.

### Performance (migration 0039)
- VAT, dashboard and end-of-day reports compared `(created_at at time zone ...)::date`, which stops PostgreSQL using the index on `orders.created_at` (a full table scan). They now use a half-open range from local midnight to local midnight. Checked on 80,000 synthetic orders: identical results for six report calls (including orders one second either side of midnight) and the plan changed from a parallel sequential scan to an index scan (about 21 ms to 5 ms for a 30-day range, and a single day reads only its own rows). Added `refunds_created_idx`. `v42_features.sql` now asserts the midnight boundary.

### VAT rate (owner)
- The VAT screen has an owner-only "VAT rate" card (uses the existing validated `finance_set_setting`). `parseVatRate` mirrors the database rule (0 to 99.99, two decimals) with unit tests, and `v42_features.sql` checks that the report follows a new rate and refuses 150%. The screen states that reports recalculate earlier periods at the current rate.

### Cleanup (migration 0038)
- Removed `finance.receive_po_to_stock`: unused, and a second stock-in path next to the goods receipt that now feeds stock. Removed the unused duplicate `APP_VERSION` in `branding.ts`; `versions.test.ts` fails if `package.json`, `app.json` and the lockfile disagree, or the changelog has no entry for the current version.

### Added
- **Nightly encrypted database backup** (`scripts/backup/`, `.github/workflows/backup.yml`): runs at 01:00 Kampala, dumps `public`, `finance` and `auth`, verifies the dump, records row counts, encrypts with `age`, uploads to R2/B2 with daily/weekly/monthly retention, and pings healthchecks.io. `restore-test.sh` restores the newest backup into an empty scratch database and compares row counts; `selftest.sh` proves the whole cycle locally.
- `supabase/migrations/0035_v42_fixes.sql` (run after 0034).
- `supabase/tests/apply_migrations.sh` + `stub_supabase.sql`: applies every migration to an empty PostgreSQL; wired into CI as the `migrations` job.
- `supabase/tests/v42_features.sql`: end-to-end SQL check of the new features (goods receipt adds stock and refuses over-delivery, recurring catch-up is idempotent, VAT arithmetic, low stock, one end-of-day row per branch, crash alert queued); run by CI.
- Docs: over-the-air update and crash-alert operations in `docs/PRODUCTION.md`.
- Unit tests: Auditor Pack header freeze, and the full pack (sheets, numeric amounts, paging and cap, workbook output).

### Changed
- Versions aligned to 4.2.0 (`package.json`, `app.json`, `branding.ts`, lockfile).

## [4.1.1] - 2026-12-03 (Debug & Stabilisation Patch)
- **Build breakers fixed**: `SettingsCards.tsx` had a mangled import header (syntax error) and `Banners.tsx` imported `React` twice; both now compile.
- **Runtime crashes fixed**: `meals/serve.tsx` member search referenced an undefined `m` in its error handler (ReferenceError on any search failure); `xlsxEngine` used a non-existent `freezeHeaderRow` option so the header row was never frozen; `meals/setup.tsx` called `saveMealClass` with the wrong arguments (adding a class failed).
- **Missing exports/tokens**: added `canViewReports` to `permissions.ts`; replaced non-existent palette keys (`warnBg`, `badBg`, `ok`, `okBg`, `chip`, `muted`) with real tokens so those badges and placeholders get colours.
- **Idempotency hash fixed** (`outbox.ts`): `payloadHash` dropped nested keys (an order differing only by item quantity hashed the same); now uses a recursive canonical JSON.
- **Migration 0033 trigger fixed**: `guard_profile_privilege_escalation` blocked managers/accountants from editing their *own* profile (including `set_my_location`) and read `OLD` on INSERT; own harmless edits are allowed again, role/active self-changes and privileged assignments stay blocked. Verified against a live PostgreSQL.
- **Types/tests**: sample orders now satisfy the `Order`/`OrderItem`/`Payment` types; tests updated for backoff ("sync now" forces) and role fixtures. 124/124 unit tests pass.
- **Versions** aligned to 4.1.x across `package.json`, `app.json`, `branding.ts`.

## [4.1.0] - 2026-12-02 (Critical Security, Database Integrity & Transaction Reliability Patch)
- **Duplicate Order Elimination (`0033_critical_security_transaction_integrity.sql`)**: Added `public.order_idempotency` table with `(user_id, location_id, idempotency_key)` primary key, `pg_advisory_xact_lock`, deterministic `sha256` payload-hash conflict detection (`23505`), and atomic rollback in `create_order_idem`.
- **Cross-Branch Inventory Isolation (`0033`)**: Added `public.can_access_branch(p_branch_id)`, restricted `adjust_stock_safe` and `transfer_branch_stock` to `owner` and authorized branch `manager` (blocking cashiers/accountants and cross-branch IDOR), and enforced branch-scoped RLS on `inventory_adjustments`, `branch_stock`, and `branch_stock_transfers`.
- **Manager Privilege Escalation Fix (`0033`, `create-staff/index.ts`, `settings.tsx`)**: Blocked managers from creating, promoting to, or modifying `owner`, `manager`, or `accountant` accounts; added append-only `public.security_audit_log`.
- **Offline Outbox & Security Tests**: Awaited `AsyncStorage` commits in `OutboxProvider`, added `payloadHash` in `outbox.ts`, and added 7 SQL security/concurrency tests in `supabase/tests/security/` plus `docs/SECURITY_AUDIT_V4_1.md`.

## [4.0.0] - 2026-12-02
### Security & Database
- **0030_security_rls_auth_hardening.sql**:
  - Fixed `0028` `profiles_manager_update` RLS policy and added `guard_profile_privilege_escalation()` trigger to block non-owners from self-promoting, modifying `owner`/`accountant` accounts, or assigning privileged roles.
  - Fixed missing `SET search_path = public, finance` on `finance._period_guard()`.
  - Hardened `create_order_idem` with `unique_violation` exception handling for concurrent double-submit protection.
  - Fixed `meal_comprehensive_report` `reversed_serves` CTE to enforce `p_class`, `p_stream`, `p_department`, `p_meal`, `p_period`, and `p_status` filters consistently with `completed_serves`.
- **0031_enterprise_pos_inventory_finance.sql**:
  - Added `barcode` column and partial index on `public.menu_items`.
  - Added `public.inventory_adjustments` audit table and transactional `adjust_stock_safe` RPC preventing negative stock.
  - Added `public.dashboard_summary_v4` server-side KPI aggregation RPC.
- **Edge Function `create-staff/index.ts`**:
  - Restricted `owner` and `accountant` account creation strictly to active `owner` callers, added email/name/password/JSON validation, and propagated `location_id`.

### Offline, Auth & Strict TypeScript
- **Offline Outbox (`src/lib/outbox.ts`, `src/context/Outbox.tsx`)**: Added exponential backoff (`nextBackoffMs`), conflict error detection (`isConflictError`), `isDueForSync` gating, cross-tab Web Locks (`navigator.locks`), and `syncState` tracking.
- **Auth & Session (`src/context/Auth.tsx`, `app/login.tsx`)**: Added `sessionExpired` state and clear expired-session banner on `/login`.
- **Type Safety (`src/lib/api.ts`)**: Removed all 5 `any` annotations in `hydrate()` and added typed `adjustStockSafe` and `dashboardSummaryV4` helpers.

### POS Receipts, Printers & Client App
- **Branded Receipts (`src/lib/receipt.ts`)**: Embedded Breen Cafe logo, clean 80mm thermal layout, and dedicated Web print/PDF preview via `exportPdf`.
- **Bluetooth & Corded POS Printers (`src/lib/bluetoothPrinter.ts`, `src/components/SettingsCards.tsx` (`BluetoothPrinterCard`))**: Added auto-print on successful order via Web Bluetooth, WebUSB, Web Serial, OS/Driver Print, and Android RawBT/Print Service.
- **Client Messaging & Notifications (`src/components/OrderDetail.tsx`, `src/components/ClientNotificationsCard.tsx`, `src/components/ClientOrderSheet.tsx`, `src/hooks/useAlerts.ts`)**: Added direct SMS/WhatsApp receipt messaging to client phone numbers and an in-app **Receipts & important notices** feed with receipt print/PDF/share in the client app.
