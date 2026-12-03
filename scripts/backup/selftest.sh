#!/usr/bin/env bash
# End-to-end proof of the backup scripts using a local folder instead of cloud storage.
#   SOURCE_DATABASE_URL  a migrated database with a little data (see supabase/tests/apply_migrations.sh)
#   TARGET_ADMIN_URL     a connection that can CREATE DATABASE (the test makes and drops its own scratch database)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${SOURCE_DATABASE_URL:?}"; : "${TARGET_ADMIN_URL:?}"
w="$(mktemp -d)"; trap 'rm -rf "$w"' EXIT
export BACKUP_REMOTE="$w/remote"
age-keygen -o "$w/key.txt" 2>/dev/null
export AGE_PUBLIC_KEY; AGE_PUBLIC_KEY=$(age-keygen -y "$w/key.txt")
export DATABASE_URL="$SOURCE_DATABASE_URL"
pass() { echo "PASS $*"; }; fail() { echo "FAIL $*"; exit 1; }
newdb() { psql "$TARGET_ADMIN_URL" -qc "drop database if exists $1" -c "create database $1" >/dev/null 2>&1; echo "${TARGET_ADMIN_URL/\/postgres\?/\/$1?}"; }

# 1. a fortnight of nightly backups with short retention: tiers and pruning behave
for d in 2026-12-01 2026-12-02 2026-12-03 2026-12-04 2026-12-05 2026-12-06 2026-12-07 2026-12-08 2026-12-09 2026-12-10 2026-12-11 2026-12-12 2026-12-13; do
  BACKUP_DATE=$d KEEP_DAILY=3 KEEP_WEEKLY=2 KEEP_MONTHLY=12 bash "$here/backup.sh" 2>/dev/null
done
daily=$(ls "$w/remote/daily" | grep -c '\.dump\.age$'); weekly=$(ls "$w/remote/weekly" | grep -c '\.dump\.age$'); monthly=$(ls "$w/remote/monthly" | grep -c '\.dump\.age$')
[ "$daily" = 3 ] && pass "daily keeps the newest 3" || fail "daily=$daily"
[ "$weekly" = 2 ] && pass "weekly keeps 2 (Sundays 6th and 13th)" || fail "weekly=$weekly"
[ "$monthly" = 1 ] && pass "monthly holds the 1st" || fail "monthly=$monthly"
[ "$(ls "$w/remote/daily" | grep -c manifest)" = 3 ] && pass "manifests are pruned with their dumps" || fail "manifest count"
ls "$w/remote/daily" | grep -q 'breen-2026-12-13.dump.age' && pass "newest daily is the 13th" || fail "newest daily"
! grep -qa 'PGDMP' "$w/remote/daily/breen-2026-12-13.dump.age" && pass "stored file is encrypted (no plain dump header)" || fail "file is not encrypted"

# 2. restoring the newest backup into an empty database reproduces the data
t1=$(newdb restore_ok)
TARGET_DATABASE_URL="$t1" AGE_IDENTITY_FILE="$w/key.txt" bash "$here/restore-test.sh" 2>"$w/r1.log" && pass "restore test passes" || { cat "$w/r1.log"; fail "restore"; }
grep -q "ok   public.profiles" "$w/r1.log" && pass "row counts were compared" || fail "no row count comparison"

# 3. things that must be refused
t2=$(newdb restore_nonempty)
TARGET_DATABASE_URL="$t1" AGE_IDENTITY_FILE="$w/key.txt" bash "$here/restore-test.sh" 2>/dev/null && fail "restored into a non-empty database" || pass "refuses a non-empty target"
age-keygen -o "$w/wrong.txt" 2>/dev/null
TARGET_DATABASE_URL="$t2" AGE_IDENTITY_FILE="$w/wrong.txt" bash "$here/restore-test.sh" 2>/dev/null && fail "wrong key accepted" || pass "wrong key is refused"
cp "$w/remote/daily/breen-2026-12-13.dump.age" "$w/keep.age"; printf 'x' | dd of="$w/remote/daily/breen-2026-12-13.dump.age" bs=1 seek=200 conv=notrunc 2>/dev/null
TARGET_DATABASE_URL="$t2" AGE_IDENTITY_FILE="$w/key.txt" bash "$here/restore-test.sh" 2>/dev/null && fail "corrupted backup accepted" || pass "corrupted backup is detected"
cp "$w/keep.age" "$w/remote/daily/breen-2026-12-13.dump.age"
MIN_DUMP_BYTES=999999999 BACKUP_DATE=2026-12-14 bash "$here/backup.sh" 2>/dev/null && fail "tiny dump uploaded" || pass "an empty-looking dump is refused"
[ ! -e "$w/remote/daily/breen-2026-12-14.dump.age" ] && pass "nothing was uploaded for the refused run" || fail "partial upload"
BACKUP_DATE=2026-12-14 DATABASE_URL="postgresql://nobody@127.0.0.1:1/none" bash "$here/backup.sh" 2>/dev/null && fail "unreachable database accepted" || pass "an unreachable database fails loudly"
psql "$TARGET_ADMIN_URL" -qc "drop database if exists restore_ok" -c "drop database if exists restore_nonempty"
echo "backup self-test: all checks passed"
