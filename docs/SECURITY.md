# Security & Authorization Model — Breen Cafe V4

## 1. Role Hierarchy & Least Privilege
- **`owner` (CEO)**: Full administrative access across all branches; exclusively authorized to create/modify `owner` and `accountant` accounts, manage `Finance > Access` grants, and approve payment & disbursement vouchers (`approve_payment_voucher`).
- **`manager`**: Oversees all cafe branches (below CEO, above Accountant); final approver for requisitions (`0027`); can onboard/manage non-privileged staff (`cashier`, `waiter`, `kitchen`), but **cannot** create, promote to, or modify `owner` or `accountant` accounts.
- **`accountant`**: Cafe-wide Finance & Accounting access across all branches (`0026`).
- **`cashier` / `waiter` / `kitchen` / `client`**: Branch-scoped POS, order, kitchen, or customer access enforced via PostgreSQL RLS.

## 2. Database-Level Safeguards (PostgreSQL RLS & Triggers)
- **Privilege Escalation Guard (`0030_security_rls_auth_hardening.sql`)**:
  - `profiles_manager_update` RLS restricts manager updates to `id <> auth.uid() AND role NOT IN ('owner', 'accountant')` in both `USING` and `WITH CHECK`.
  - `trg_guard_profile_privilege_escalation` (`BEFORE UPDATE` trigger) blocks any non-owner authenticated user from changing their own `role`/`active`, modifying `owner`/`accountant` rows, or assigning `owner`/`accountant` roles—even via direct PostgREST calls.
- **`security definer` Search Path Pinning**: All `security definer` functions across `0001`–`0031` (including `finance._period_guard()` fixed in `0030`) explicitly set `search_path`.
- **Edge Function Enforcement (`supabase/functions/create-staff/index.ts`)**:
  - Verifies caller JWT and active `owner`/`manager` profile.
  - Rejects `owner`/`accountant` creation by managers (`403`), validates email format, password length (`>= 8`), and JSON payload.

## 3. Session & Secrets Hygiene
- Expired sessions (`401`) trigger `sessionExpired` state in `AuthProvider` and display a clear re-authentication prompt on `/login`.
- `.env.local` and `.env` are excluded from Git and release packages (`breen-cafe-v4-production.zip`).

# Breen Cafe V4.1 — Security Audit Report, Migration & Rollback Guide

## 1. Executive Summary
Breen Cafe V4.1 resolves three critical vulnerabilities identified during source and database auditing:
1. **Duplicate Order Creation (`CRITICAL`)**: `public.create_order_idem` previously ran a preliminary `SELECT`, executed `create_order(p)` before claiming the idempotency key, and lacked payload-hash validation.
2. **Cross-Branch Inventory Access (`CRITICAL`)**: `public.adjust_stock_safe` and `inv_adj_read` previously permitted cross-branch reads/writes and allowed cashiers to adjust stock without verifying `location_id`.
3. **Manager Privilege Escalation (`CRITICAL`)**: `supabase/functions/create-staff/index.ts`, `profiles_manager_update`, and `app/(app)/settings.tsx` previously allowed managers to create or promote `manager` accounts.

## 2. Implemented Fixes
- **Migration `0033_critical_security_transaction_integrity.sql`**:
  - **Idempotency (`public.order_idempotency` + `create_order_idem`)**: Acquires a transaction-scoped `pg_advisory_xact_lock` on `(user_id, location_id, idempotency_key)`, computes a deterministic `sha256` payload hash, rejects mismatched-payload reuse with SQLSTATE `23505`, and atomically commits or rolls back order, items, payments, and stock deductions.
  - **Branch Isolation (`public.can_access_branch` + `adjust_stock_safe` + `transfer_branch_stock` + RLS)**: Authorizes strictly against the database `menu_items.location_id` (ignoring client-supplied branch IDs), restricts `adjust_stock_safe` and `transfer_branch_stock` to `owner` and authorized branch `manager`, and scopes `inventory_adjustments`, `branch_stock`, and `branch_stock_transfers` SELECT policies.
  - **Role Security (`profiles_manager_update` + `guard_profile_privilege_escalation` + `security_audit_log`)**: Blocks non-owners from creating, promoting to, or modifying `owner`, `manager`, or `accountant` accounts, blocks self-role/active changes, and writes append-only audit records to `public.security_audit_log` (readable only by `owner`).
- **Edge Function (`supabase/functions/create-staff/index.ts`)**: Enforces `PRIVILEGED_ROLES = {'owner', 'manager', 'accountant'}`, restricts managers to onboarding `cashier`, `waiter`, and `kitchen` within their own branch, and logs both permitted creations and blocked escalation attempts.
- **Offline Sync (`src/lib/outbox.ts`, `src/context/Outbox.tsx`)**: Awaits `AsyncStorage` persistence on sync updates, adds `payloadHash` fingerprinting, retains persistent UUID `client_ref` across restarts/retries, and coordinates multi-tab Web sync via `navigator.locks`.

## 3. Migration & Rollback Procedure
### Staging & Production Deployment
1. Take a full PostgreSQL backup / Supabase snapshot before applying migrations.
2. Apply migrations in order (`0001`–`0033`):
   ```bash
   supabase db push
   supabase functions deploy create-staff
   ```
3. Run the SQL security & concurrency regression suite against staging:
   ```bash
   for f in supabase/tests/security/*.sql; do psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"; done
   ```
   To test 50-session concurrency on `create_order_idem`:
   ```bash
   REF=$(uuidgen)
   for i in $(seq 1 50); do psql "$STAGING_DATABASE_URL" -v ref="'$REF'" -f supabase/tests/security/concurrent_orders.sql & done; wait
   ```

### Safe Rollback Strategy
If rollback is required, do **not** drop `orders`, `profiles`, or `inventory_adjustments` data. Instead, restore the prior function definitions (`create_order_idem`, `adjust_stock_safe`, `guard_profile_privilege_escalation`) from `0030`/`0031` in a forward rollback migration while leaving `public.order_idempotency` and `public.security_audit_log` intact for audit continuity.

## 4. Verification Status
- **Verified in sandbox**: Static AST/regex audit across all TS/TSX files (`0` broken imports, `0` duplicate imports, `0` `any` annotations, `0` missing RPC functions).
- **Unverified in offline sandbox (must run in staging/CI)**: `npm run check` (`tsc --noEmit` + `node --import tsx --test`) and live PostgreSQL execution of `supabase/tests/security/*.sql` require `node_modules` and a live Supabase PostgreSQL instance.
