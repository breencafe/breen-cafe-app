# System Architecture — Breen Cafe V4

## 1. High-Level Topology
- **Client Runtime**: Expo SDK 57 + React Native 0.86 + Expo Router (file-based routing under `app/`), targeting **Web**, **Android**, and **iOS** from a single TypeScript codebase.
- **Backend & Data**: Supabase PostgreSQL with Row Level Security (RLS), `security definer` RPCs (`search_path` pinned), Realtime subscriptions, and Deno Edge Functions (`supabase/functions/create-staff`).
- **Offline Storage**: `AsyncStorage` caches session/settings/menu and persists the offline order outbox (`outbox:v1:<userId>`) and offline school-meal serving queue.

## 2. Application Layers
- `app/(app)/`: Staff workspace (Dashboard, POS, Orders, Kitchen, Cash Drawer, Finance & Accounting, School Meals, Stock, Menu, Activity, Settings).
- `app/(client)/`: Customer storefront (`shop.tsx`), order tracking & **Receipts & important notices** (`myorders.tsx`), and account/alert preferences (`account.tsx`).
- `src/context/`: `AuthProvider` (session & branch context), `CartProvider`, `OutboxProvider` (offline sync with exponential backoff & Web Locks), `NetworkProvider`, `ThemeProvider`.
- `src/lib/`: Pure TypeScript business logic (`api.ts`, `outbox.ts`, `money.ts`, `permissions.ts`, `receipt.ts`, `bluetoothPrinter.ts`, `schoolMealsImport.ts`, `schoolMealsReports.ts`, `exportPdf.ts`, `shareSummary.ts`).

## 3. Scale & Concurrency Design (5,000+ Users)
- **Database**: `pg_trgm` GIN indexes for sub-10ms search, covering indexes on `meal_serves`, `orders`, `finance.requisitions`, and `finance.payment_vouchers`, plus server-side KPI aggregation (`dashboard_summary_v4`).
- **Network**: Jittered polling with in-flight deduplication and visibility/AppState gating (`src/hooks/usePolling.ts`), plus branch-scoped Realtime filters.
- **Idempotency**: POS orders use UUID `client_ref` (`create_order_idem`), and School Meals serving uses unique `tx_ref` (`meal_serve_v2`) to prevent duplicate deductions under concurrent taps or retries.
