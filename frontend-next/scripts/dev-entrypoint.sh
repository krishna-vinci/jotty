#!/bin/sh
set -e

LOCKFILE="package-lock.json"
STAMP_FILE="node_modules/.package-lock.sha256"

if [ -f "$LOCKFILE" ]; then
  CURRENT_HASH=$(sha256sum "$LOCKFILE" | awk '{print $1}')
  SAVED_HASH=""

  if [ -f "$STAMP_FILE" ]; then
    SAVED_HASH=$(cat "$STAMP_FILE")
  fi

  if [ ! -d node_modules ] || [ "$CURRENT_HASH" != "$SAVED_HASH" ]; then
    echo "Installing frontend dependencies..."
    npm ci
    mkdir -p node_modules
    printf "%s" "$CURRENT_HASH" > "$STAMP_FILE"
  else
    echo "Frontend dependencies are up to date."
  fi
else
  echo "No package-lock.json found, running npm install..."
  npm install
fi

if [ "${DEV_HTTPS:-false}" = "true" ]; then
  exec npm run dev -- --hostname 0.0.0.0 --port 5173 --experimental-https
fi

exec npm run dev -- --hostname 0.0.0.0 --port 5173
