#!/usr/bin/env bash
set -eu

usage() { echo "Usage: $0 <dump-file> [--target-db NAME | --into-live]" >&2; exit 2; }
[ "$#" -ge 1 ] || usage
dump=$1
shift
mode=side
target=
case "$#" in
  0) ;;
  1) [ "$1" = --into-live ] || usage; mode=live ;;
  2) [ "$1" = --target-db ] && [ -n "$2" ] || usage; target=$2 ;;
  *) usage ;;
esac
[ -f "$dump" ] && [ -r "$dump" ] || { echo "Cannot read dump: $dump" >&2; exit 1; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# Resolve the dump path before changing to the Compose project directory.
dump=$(cd "$(dirname "$dump")" && pwd)/$(basename "$dump")
cd "$root"
set -a
# shellcheck disable=SC1091
source .env
set +a
: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${POSTGRES_DB:?POSTGRES_DB is required}"
if [ "$mode" = live ]; then
  target=$POSTGRES_DB
else
  target=${target:-jotty_restore_$(date +%Y%m%d_%H%M%S)}
  [ "$target" != "$POSTGRES_DB" ] || { echo 'Use --into-live to restore the live database' >&2; exit 1; }
fi
# Avoid option parsing and PostgreSQL identifier truncation surprises.
[[ "$target" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,62}$ ]] || { echo 'Invalid target database name' >&2; exit 1; }
compose=(docker compose -f docker-compose.yml)
db_command() {
  "${compose[@]}" exec -T db sh -c 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"' sh "$@"
}
echo 'Checking dump archive'
db_command pg_restore --list < "$dump" | grep -q '[^[:space:]]'
if [ "$mode" = live ]; then
  printf 'Type the live database name (%s) to confirm: ' "$target"
  IFS= read -r confirmation
  [ "$confirmation" = "$target" ] || { echo 'Confirmation did not match' >&2; exit 1; }
  "${compose[@]}" stop backend
  trap '"${compose[@]}" start backend' EXIT
  db_command dropdb -U "$POSTGRES_USER" --if-exists --force -- "$target"
fi
db_command createdb -U "$POSTGRES_USER" -- "$target"
echo "Restoring into $target"
db_command pg_restore -U "$POSTGRES_USER" -d "$target" --exit-on-error --no-owner < "$dump"
echo "Restore complete: $target"
