# Breen Cafe V4 — Enterprise Production Edition

Breen Cafe V4 is a multi-branch, offline-first Point of Sale (POS), Inventory, Finance & Accounting, and School Meals Management platform built on **Expo SDK 57**, **React Native**, **TypeScript**, **Expo Router**, and **Supabase** (PostgreSQL + RLS + Edge Functions + Realtime).

## Key Capabilities
- **Point of Sale (POS)**: Fast menu search, cart & discount permissions, split/multi-method payments (Cash, Mobile Money, Card), refunds, branded 80mm receipt printing (Web print/PDF, Bluetooth BLE, corded USB/Serial/OS driver), and client SMS/WhatsApp receipt delivery.
- **Offline-First Outbox**: Unique `client_ref` UUID idempotency, persistent `AsyncStorage` queue, exponential backoff, conflict detection, and cross-tab Web Locks synchronization.
- **Finance & Accounting**: Cafe-wide Accountant & Manager workflows, Branch Requester -> Accountant -> Manager -> Accountant (Invoice/PV) -> CEO (`owner`) Approval -> Payment Operator disbursement, budgets, general ledger, and audit trails.
- **School Meals Management**: Student/staff registration, card/ID search, Excel bulk import & VBA/XLSX templates, fast Serving Desk with offline queue, duplicate-serving prevention, reversals, and filter-consistent comprehensive reports.
- **Multi-Branch & 5,000+ User Scale**: Trigram (`pg_trgm`) GIN indexes, covering indexes, server-side `dashboard_summary_v4` RPC, jittered polling, and branch-scoped realtime subscriptions.
- **Client App**: Live order progress, in-app **Receipts & Important Notices** feed, downloadable/printable receipts, and configurable order-ready notifications.

## Quick Start
```bash
npm install
cp .env.example .env.local   # configure EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY
npm run check                # typecheck + unit/integration test suite
DATABASE_URL=postgres://... bash supabase/tests/apply_migrations.sh   # optional: apply all migrations to an EMPTY scratch Postgres
npx expo start               # launch Web, Android, or iOS
```

## Documentation
- [Production & Deployment Guide](docs/PRODUCTION.md)
- [System Architecture](docs/ARCHITECTURE.md)
- [Security & RLS Model](docs/SECURITY.md)
- [Database Schema & Migrations](docs/DATABASE.md)
- [Testing Strategy](docs/TESTING.md)
- [Changelog](CHANGELOG.md)
