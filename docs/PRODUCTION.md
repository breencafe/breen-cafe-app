# Production & Deployment Guide — Breen Cafe V4

## 1. Environment Configuration
Never commit `.env`, `.env.local`, service-role keys, or keystore passwords to Git.
Required client environment variables (`.env.local` or EAS Secrets):
```env
EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<supabase-anon-key>
```
Edge Function secrets (configured in Supabase Dashboard or CLI, never in client bundles):
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

## 2. Dependency Installation & Verification
```bash
npm ci
npm run typecheck
npm test
```

## 3. Database Migrations (Supabase PostgreSQL)
Apply migrations sequentially (`0001` through `0041`):
```bash
supabase link --project-ref <project-ref>
supabase db push
```
Verify critical post-migration checks:
- `public.profiles` has `trg_guard_profile_privilege_escalation` enabled.
- `public.meal_comprehensive_report` (11-argument signature) and `public.dashboard_summary_v4` exist and are granted only to `authenticated`.
- `pg_trgm` extension and GIN indexes from `0029_scale_5000_users_hardening.sql` are active.

## 4. Supabase Edge Functions
```bash
supabase functions deploy create-staff
```

## 5. Platform Builds
### Web
```bash
npx expo export --platform web
```
Deploy the `dist/` output to HTTPS hosting (Web Bluetooth, WebUSB, and Web Serial require HTTPS or `localhost`).

### Android & iOS (EAS Build)
```bash
npx eas build --platform android --profile production
npx eas build --platform ios --profile production
```

## 6. Backups, Recovery & Monitoring
- **Automated Backups**: Enable daily Supabase Point-in-Time Recovery (PITR) or scheduled `pg_dump` snapshots before running migrations.
- **Recovery**: Restore to a staging branch first (`supabase db reset` / PITR restore), verify `orders`, `payments`, `finance.*`, and `meal_serves` counts, then promote.
- **Monitoring**: Monitor `public.app_errors` (accessible in **Settings** for `owner`), Supabase Postgres slow-query logs (`pg_stat_statements`), and Edge Function logs.

## 7. Production Troubleshooting
- **401 Unauthorized / Expired Session**: Users are redirected to `/login` with an expired-session notice; verify `EXPO_PUBLIC_SUPABASE_URL` and clock sync.
- **Printer Not Found on Web**: Ensure the site is served over HTTPS, using Chrome/Edge, and that the USB/Bluetooth printer is not claimed by another OS driver when using WebUSB. Switch to **OS / Driver Print** if using a system-installed printer driver.

## 8. Security & Concurrency Regression Verification
Run all SQL security tests in staging (`supabase/tests/security/*.sql`) and review `docs/SECURITY_AUDIT_V4_1.md` before promoting to production.

## Over-the-air updates (v4.2)

`expo-updates` is configured (`runtimeVersion` policy `appVersion`, check on launch). After the first EAS build of a given app version, JavaScript-only fixes can be shipped without a reinstall:

1. Bump nothing native; make the code change.
2. `eas update --branch production --message "what changed"`.
3. Phones fetch it the next time the app opens, or immediately from **Settings → App updates → Check for updates**.

A change that adds or upgrades a native package, or changes `app.json` plugins, needs a new build and a new `version` (the runtime version follows `version`, so old builds never receive an incompatible update).

## Crash alerts (v4.2)

Phones report crashes into `app_errors`; a trigger queues a push for every active owner, and the `finance.push_outbox` trigger sends it (pg_net + Expo push, the same route as order alerts). The owner must have allowed notifications once on their phone so a token is registered. Crashes also list under **Settings → App problems**.
