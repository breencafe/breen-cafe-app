# Testing Strategy — Breen Cafe V4

## 1. Automated Test Suite (`src/lib/__tests__/`)
All pure-logic unit, security, offline sync, financial, and reporting tests use Node's built-in `node:test` and `node:assert/strict` runner with `tsx`:
```bash
npm run typecheck   # tsc --noEmit
npm test            # node --import tsx --test "src/**/*.test.ts"
npm run check       # runs both typecheck and tests
```

### Coverage Map
- **Financial & POS (`money.test.ts`, `shiftReport.test.ts`, `enterpriseV4.test.ts`)**: UGX formatting, discounts, split payments, balance due, refunds, and ESC/POS thermal receipt encoding (`58mm`/`80mm`).
- **Offline Synchronization (`outbox.test.ts`, `enterpriseV4.test.ts`)**: UUID v4 idempotency refs, retryable vs. permanent error classification, exponential backoff (`nextBackoffMs`), conflict detection (`isConflictError`), and `isDueForSync` gating.
- **Security & Permissions (`financeAccess.test.ts`, `enterpriseV4.test.ts`)**: Role-based access boundaries (`owner`, `manager`, `accountant`, `cashier`, `waiter`, `kitchen`, `client`), branch access checks, and `HOME_FOR` routing.
- **School Meals & Reporting (`meals.test.ts`, `cards.test.ts`, `schoolMealsSystem.test.ts`)**: Member card validation, bulk import normalization, duplicate-serve guards, and report aggregation.
- **Finance & Accounting (`financeProc.test.ts`, `financeLedger.test.ts`, `financeReports.test.ts`, `financeIntegration.test.ts`)**: Requisition -> PO -> Invoice -> Payment Voucher -> Ledger posting workflows.

## 2. Live Staging / Load Verification Checklist
Before production release:
1. Run `supabase db push` on a staging Supabase project (`0001`–`0031`).
2. Verify non-owner REST `PATCH /rest/v1/profiles` attempting `role: 'accountant'` or `role: 'owner'` fails with `403` / trigger exception.
3. Verify `meal_comprehensive_report` returns matching filter counts for `completed_serves` and `reversed_serves`.
4. Run concurrent load tests against `create_order_idem` and `meal_serve_v2` using duplicate `client_ref` / `tx_ref` payloads to confirm zero duplicate records.

## 4. Database checks that need no Supabase project (v4.2)
```bash
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/scratch     # an EMPTY scratch database
bash supabase/tests/apply_migrations.sh                                     # every migration, in order, stops at the first error
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/v42_features.sql  # VAT, recurring expenses, PO receipts, push alerts, low stock, branch comparison
```
CI runs both in the `migrations` job on every change. `src/lib/__tests__/auditorPack.test.ts` covers the Auditor Pack.
