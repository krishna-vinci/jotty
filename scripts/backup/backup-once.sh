#!/bin/sh
set -eu

: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"
: "${POSTGRES_DB:?POSTGRES_DB is required}"
export PGPASSWORD="$POSTGRES_PASSWORD" TZ="${TZ:-UTC}"
daily_keep=${BACKUP_KEEP_DAILY:-14}
weekly_keep=${BACKUP_KEEP_WEEKLY:-8}
for count in "$daily_keep" "$weekly_keep"; do
  case "$count" in ''|*[!0-9]*) echo 'Retention counts must be positive integers' >&2; exit 1 ;; esac
  [ "$count" -gt 0 ] || { echo 'Retention counts must be positive integers' >&2; exit 1; }
done
log() { printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*"; }
mkdir -p /backups/daily /backups/weekly
log 'Removing leftover temporary files'
find /backups/daily /backups/weekly -maxdepth 1 -type f -name 'jotty-*.dump.tmp' -delete
name="jotty-$(date +%Y%m%d-%H%M%S).dump"
tmp="/backups/daily/$name.tmp"
final="/backups/daily/$name"
[ ! -e "$final" ] || { log "Backup already exists: $final" >&2; exit 1; }
trap 'rm -f "$tmp"' EXIT HUP INT TERM
log "Dumping database to $tmp"
pg_dump -h db -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$tmp"
log 'Verifying dump archive'
# A successful but empty table of contents is not a useful backup.
pg_restore --list "$tmp" | grep -q '[^[:space:]]'
sync -f "$tmp"
mv -n "$tmp" "$final"
[ ! -e "$tmp" ] || { log 'Could not publish backup' >&2; exit 1; }
sync -f /backups/daily
log "Published $final"
if [ "$(date +%u)" = 7 ]; then
  weekly="/backups/weekly/$name"
  log "Saving weekly backup $weekly"
  ln "$final" "$weekly" || { cp -n "$final" "$weekly"; sync -f "$weekly"; }
  sync -f /backups/weekly
fi
log 'Pruning old backups'
# Fixed-format timestamps sort in chronological order.
for tier in daily weekly; do
  case "$tier" in daily) keep=$daily_keep ;; weekly) keep=$weekly_keep ;; esac
  find "/backups/$tier" -maxdepth 1 -type f -name 'jotty-????????-??????.dump' -printf '%f\n' |
    LC_ALL=C sort -r | tail -n "+$((keep + 1))" |
    while IFS= read -r old; do rm -f "/backups/$tier/$old"; done
done
sync -f /backups/daily
sync -f /backups/weekly
log 'Backup complete'
