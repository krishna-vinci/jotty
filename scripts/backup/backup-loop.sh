#!/bin/sh
set -eu

# Compose run passes a manual command as arguments to this entrypoint.
if [ "$#" -gt 0 ]; then
  exec "$@"
fi

: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${POSTGRES_DB:?POSTGRES_DB is required}"
export TZ="${TZ:-UTC}"
backup_time=${BACKUP_TIME:-03:00}
case "$backup_time" in
  [0-2][0-9]:[0-5][0-9]) ;;
  *) echo "Invalid BACKUP_TIME: $backup_time" >&2; exit 1 ;;
esac
hour=${backup_time%:*}
[ "$hour" -le 23 ] || { echo "Invalid BACKUP_TIME: $backup_time" >&2; exit 1; }

until pg_isready -h db -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; do
  printf '%s Waiting for database\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')"
  sleep 5
done
if [ "${BACKUP_RUN_ON_START:-0}" = 1 ]; then
  /scripts/backup-once.sh || printf '%s Backup failed\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" >&2
fi
while :; do
  now=$(date +%s)
  today=$(date +%F)
  next=$(date -d "$today $backup_time" +%s)
  if [ "$next" -le "$now" ]; then
    tomorrow=$(date -d "$today + 1 day" +%F)
    next=$(date -d "$tomorrow $backup_time" +%s)
  fi
  printf '%s Next backup at %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$(date -d "@$next" '+%Y-%m-%d %H:%M:%S %Z')"
  sleep "$((next - now))"
  /scripts/backup-once.sh || printf '%s Backup failed\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" >&2
done
