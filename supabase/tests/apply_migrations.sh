#!/usr/bin/env bash
# Applies the Supabase stubs plus every migration, in order, to an EMPTY scratch database and stops at the first error.
# Catches broken SQL (wrong column / table names, ambiguous columns) before it reaches a real project.
#   DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres bash supabase/tests/apply_migrations.sh
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL to an empty scratch database}"
here="$(cd "$(dirname "$0")" && pwd)"
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f "$here/stub_supabase.sql" 2>&1 | grep -v "wal_level\|HINT" || true
for f in $(ls "$here"/../migrations/*.sql | sort); do
  echo "apply $(basename "$f")"
  psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f "$f"
done
# Supabase grants the API roles access to public objects by default; row level security still decides what they may see.
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -c "grant usage on schema public, auth to anon, authenticated" \
  -c "grant all on all tables in schema public to anon, authenticated" -c "grant all on all sequences in schema public to anon, authenticated" \
  -c "grant execute on all functions in schema auth to authenticated" -c "grant select on auth.users to authenticated"
echo "All migrations applied."
