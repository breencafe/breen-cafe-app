#!/usr/bin/env bash
# Shared helpers for the backup scripts. Source this file; do not run it.
#
# BACKUP_REMOTE says where backups live:
#   r2:breen-backups   an rclone remote and bucket (Cloudflare R2, Backblaze B2, S3, ...), configured with RCLONE_CONFIG_* variables
#   /some/folder       a local or mounted folder (used by the tests, and handy for an external drive)

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "'$1' is required but not installed"; }

is_local_remote() { case "$BACKUP_REMOTE" in /*|./*) return 0 ;; *) return 1 ;; esac; }

# store_put LOCAL_FILE REMOTE_FOLDER   -> uploads LOCAL_FILE into REMOTE_FOLDER (created if needed)
store_put() {
  if is_local_remote; then mkdir -p "$BACKUP_REMOTE/$2" && cp "$1" "$BACKUP_REMOTE/$2/"
  else rclone copy "$1" "$BACKUP_REMOTE/$2/" --s3-no-check-bucket; fi
}
# store_list REMOTE_FOLDER             -> file names, one per line, oldest first (names start with a date)
store_list() {
  if is_local_remote; then [ -d "$BACKUP_REMOTE/$1" ] && ls -1 "$BACKUP_REMOTE/$1" | sort || true
  else rclone lsf "$BACKUP_REMOTE/$1/" --files-only 2>/dev/null | sort || true; fi
}
# store_get REMOTE_FOLDER NAME LOCAL_DIR
store_get() {
  if is_local_remote; then cp "$BACKUP_REMOTE/$1/$2" "$3/"
  else rclone copy "$BACKUP_REMOTE/$1/$2" "$3/"; fi
}
# store_size REMOTE_FOLDER NAME        -> size in bytes
store_size() {
  if is_local_remote; then stat -c%s "$BACKUP_REMOTE/$1/$2"
  else rclone size --json "$BACKUP_REMOTE/$1/$2" | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p'; fi
}
# store_delete REMOTE_FOLDER NAME
store_delete() {
  if is_local_remote; then rm -f "$BACKUP_REMOTE/$1/$2"
  else rclone deletefile "$BACKUP_REMOTE/$1/$2"; fi
}

# prune_tier FOLDER KEEP   -> keeps the newest KEEP dumps (each dump is a .dump.age plus a .manifest.json), deletes the rest
prune_tier() {
  local folder="$1" keep="$2" stamps old
  stamps=$(store_list "$folder" | sed -n 's/^\(breen-[0-9-]*\)\.dump\.age$/\1/p' | sort)
  old=$(printf '%s\n' "$stamps" | head -n -"$keep" 2>/dev/null || true)
  [ -n "$old" ] || return 0
  while IFS= read -r s; do
    [ -n "$s" ] || continue
    log "pruning $folder/$s"
    store_delete "$folder" "$s.dump.age"
    store_delete "$folder" "$s.manifest.json" || true
  done <<< "$old"
}
