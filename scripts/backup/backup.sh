#!/usr/bin/env bash
# Nightly backup: dump -> check -> manifest -> encrypt -> upload -> verify -> prune.
#
# Required environment
#   DATABASE_URL       Postgres connection string (use Supabase's "session pooler" string; it works over IPv4)
#   AGE_PUBLIC_KEY     the age public key (starts with "age1") the backup is encrypted to
#   BACKUP_REMOTE      where to store it, e.g. r2:breen-backups (see lib.sh)
# Optional
#   BACKUP_SCHEMAS     schemas to dump (default: "public finance auth")
#   KEEP_DAILY / KEEP_WEEKLY / KEEP_MONTHLY   how many to keep (default 7 / 5 / 12)
#   MIN_DUMP_BYTES     refuse a dump smaller than this (default 20000)
#   MANIFEST_TABLES    tables whose row counts are recorded and later checked by restore-test.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$here/lib.sh"

: "${DATABASE_URL:?set DATABASE_URL}"
: "${AGE_PUBLIC_KEY:?set AGE_PUBLIC_KEY}"
: "${BACKUP_REMOTE:?set BACKUP_REMOTE}"
SCHEMAS="${BACKUP_SCHEMAS:-public finance auth}"
KEEP_DAILY="${KEEP_DAILY:-7}"; KEEP_WEEKLY="${KEEP_WEEKLY:-5}"; KEEP_MONTHLY="${KEEP_MONTHLY:-12}"
MIN_DUMP_BYTES="${MIN_DUMP_BYTES:-20000}"
MANIFEST_TABLES="${MANIFEST_TABLES:-public.orders public.profiles public.menu_items public.audit_log finance.payments finance.journal_entries finance.audit_logs auth.users}"
for k in "$KEEP_DAILY" "$KEEP_WEEKLY" "$KEEP_MONTHLY"; do case "$k" in ''|*[!0-9]*|0) die "KEEP_* must be a whole number of at least 1" ;; esac; done
for t in pg_dump pg_restore psql age sha256sum jq; do need "$t"; done
is_local_remote || need rclone

# Dated by the cafe's calendar (Africa/Kampala), not UTC: the job runs at 01:00 local, which is still "yesterday" in UTC.
day="${BACKUP_DATE:-$(TZ=Africa/Kampala date +%F)}"       # BACKUP_DATE (YYYY-MM-DD) exists only so the tests can simulate other days
stamp="breen-$day"
dow="$(date -d "$day" +%u)"          # 7 = Sunday
dom="$(date -d "$day" +%d)"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT

count_tables() {     # prints "table n" lines for the manifest tables that exist
  local t exists
  for t in $MANIFEST_TABLES; do
    exists=$(psql "$DATABASE_URL" -Atqc "select to_regclass('$t') is not null") || die "cannot read the database"
    [ "$exists" = "t" ] || continue
    printf '%s %s\n' "$t" "$(psql "$DATABASE_URL" -Atqc "select count(*) from $t")"
  done
}

# The database keeps taking orders while the dump runs, so rows are counted before AND after; a correct restore lands in between.
before=$(count_tables)
schema_args=(); for s in $SCHEMAS; do schema_args+=(--schema="$s"); done
log "dumping schemas: $SCHEMAS"
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges "${schema_args[@]}" -f "$work/$stamp.dump"

size=$(stat -c%s "$work/$stamp.dump")
[ "$size" -ge "$MIN_DUMP_BYTES" ] || die "dump is only $size bytes (minimum $MIN_DUMP_BYTES): refusing to upload an empty-looking backup"
pg_restore --list "$work/$stamp.dump" >/dev/null || die "pg_restore cannot read the dump"
log "dump ok: $size bytes"

after=$(count_tables)
sha=$(sha256sum "$work/$stamp.dump" | cut -d' ' -f1)
jq -n --arg stamp "$stamp" --arg at "$(date -u +%FT%TZ)" --arg schemas "$SCHEMAS" --argjson bytes "$size" --arg sha "$sha" \
      --arg before "$before" --arg after "$after" '
  def tbl($s): ($s | split("\n") | map(select(length > 0) | split(" ") | {key: .[0], value: (.[1] | tonumber)}) | from_entries);
  (tbl($before)) as $b | (tbl($after)) as $a |
  {stamp: $stamp, created_at: $at, schemas: $schemas, dump_bytes: $bytes, dump_sha256: $sha,
   row_counts: ($b | with_entries(.value = {min: ([.value, $a[.key]] | min), max: ([.value, $a[.key]] | max)}))}' > "$work/$stamp.manifest.json"

age -r "$AGE_PUBLIC_KEY" -o "$work/$stamp.dump.age" "$work/$stamp.dump"
rm -f "$work/$stamp.dump"                      # the unencrypted dump never leaves the runner
enc_size=$(stat -c%s "$work/$stamp.dump.age")

upload() {          # upload FOLDER
  store_put "$work/$stamp.dump.age" "$1"; store_put "$work/$stamp.manifest.json" "$1"
  [ "$(store_size "$1" "$stamp.dump.age")" = "$enc_size" ] || die "uploaded file in $1 has the wrong size"
  log "uploaded to $1/"
}
upload daily
[ "$dow" = "7" ]  && upload weekly
[ "$dom" = "01" ] && upload monthly

prune_tier daily "$KEEP_DAILY"; prune_tier weekly "$KEEP_WEEKLY"; prune_tier monthly "$KEEP_MONTHLY"
log "backup complete: $stamp ($enc_size bytes encrypted)"
