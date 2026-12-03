#!/usr/bin/env bash
# Proves a backup can be restored: downloads the newest (or a named) backup, decrypts it, restores it into a SCRATCH
# database and compares row counts with the manifest written at backup time.
#
# Required environment
#   BACKUP_REMOTE         same as backup.sh
#   AGE_IDENTITY_FILE     path to the age PRIVATE key file
#   TARGET_DATABASE_URL   an EMPTY scratch database (never production). The script refuses to continue if it has tables.
# Optional
#   BACKUP_TIER           daily (default), weekly or monthly
#   BACKUP_NAME           a stamp such as breen-2026-12-03 (default: newest in the tier)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$here/lib.sh"
: "${BACKUP_REMOTE:?set BACKUP_REMOTE}"; : "${AGE_IDENTITY_FILE:?set AGE_IDENTITY_FILE}"; : "${TARGET_DATABASE_URL:?set TARGET_DATABASE_URL}"
TIER="${BACKUP_TIER:-daily}"
for t in pg_restore psql age sha256sum jq; do need "$t"; done
is_local_remote || need rclone
[ -r "$AGE_IDENTITY_FILE" ] || die "cannot read the age identity file"

existing=$(psql "$TARGET_DATABASE_URL" -Atqc "select count(*) from information_schema.tables where table_schema in ('public','finance','auth')")
[ "$existing" = "0" ] || die "the target database is not empty ($existing tables). Use a fresh scratch database."

stamp="${BACKUP_NAME:-$(store_list "$TIER" | sed -n 's/^\(breen-[0-9-]*\)\.dump\.age$/\1/p' | tail -n 1)}"
[ -n "$stamp" ] || die "no backups found in $TIER/"
log "restoring $TIER/$stamp"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
store_get "$TIER" "$stamp.dump.age" "$work"; store_get "$TIER" "$stamp.manifest.json" "$work"
age -d -i "$AGE_IDENTITY_FILE" -o "$work/$stamp.dump" "$work/$stamp.dump.age" || die "decryption failed: wrong key?"

want_sha=$(jq -r .dump_sha256 "$work/$stamp.manifest.json")
got_sha=$(sha256sum "$work/$stamp.dump" | cut -d' ' -f1)
[ "$want_sha" = "$got_sha" ] || die "checksum mismatch: the backup is corrupted"

# A plain Postgres has no Supabase roles; the dump's policies refer to them, and some indexes need these extensions.
psql "$TARGET_DATABASE_URL" -q -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;
drop schema if exists public cascade; create schema public;   -- the dump recreates the objects, not the extensions that live in it
create extension if not exists pgcrypto schema public; create extension if not exists pg_trgm schema public;
SQL
pg_restore --list "$work/$stamp.dump" | grep -v -E '^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public ' > "$work/restore.list"   # public already exists (it holds the extensions)
pg_restore --no-owner --no-privileges --exit-on-error --use-list "$work/restore.list" -d "$TARGET_DATABASE_URL" "$work/$stamp.dump" || die "restore failed"

fail=0
while IFS=$'\t' read -r t lo hi; do
  [ -n "$t" ] || continue
  got=$(psql "$TARGET_DATABASE_URL" -Atqc "select count(*) from $t")
  if [ "$got" -ge "$lo" ] && [ "$got" -le "$hi" ]; then log "ok   $t: $got rows"; else log "FAIL $t: expected $lo to $hi rows, restored $got"; fail=1; fi
done < <(jq -r '.row_counts | to_entries[] | [.key, .value.min, .value.max] | @tsv' "$work/$stamp.manifest.json")
[ "$fail" = "0" ] || die "restored row counts do not match the manifest"
log "restore test passed for $stamp"
