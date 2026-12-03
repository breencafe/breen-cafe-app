# Security Audit — V4.1

Scope: migration `0033_critical_security_transaction_integrity.sql`, `create-staff` edge function, offline outbox.

| Area | Control | Status |
|---|---|---|
| Duplicate orders | `order_idempotency` PK `(user_id, location_id, idempotency_key)`, advisory lock, SHA-256 payload hash, `23505` on key reuse with a different payload | In place |
| Cross-branch inventory | `can_access_branch()`; `adjust_stock_safe` / `transfer_branch_stock` limited to owner and authorised managers; branch-scoped RLS reads | In place |
| Manager escalation | `profiles_manager_update` policy + `guard_profile_privilege_escalation` trigger + append-only `security_audit_log` | In place; V4.1.1 lets users edit their own harmless fields |
| Client idempotency | `payloadHash` over canonical JSON (V4.1.1: nested fields now included) | Fixed |

Verified in V4.1.1 against PostgreSQL: manager cannot self-promote, promote others, edit accountants/owners or insert privileged roles; manager/accountant can still edit own name or home branch; owner changes are audited; service-role writes (no `auth.uid()`) are allowed and logged.

Not covered here: the remaining `supabase/tests/security/*.sql` need a full Supabase instance (`auth` schema, seed data) and should be run in staging before release.
