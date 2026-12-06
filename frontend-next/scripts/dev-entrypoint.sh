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
  HTTPS_ARGS="--experimental-https"

  if [ -n "${DEV_HTTPS_KEY_FILE:-}" ] && [ -n "${DEV_HTTPS_CERT_FILE:-}" ] && [ -f "${DEV_HTTPS_KEY_FILE}" ] && [ -f "${DEV_HTTPS_CERT_FILE}" ]; then
    HTTPS_ARGS="$HTTPS_ARGS --experimental-https-key $DEV_HTTPS_KEY_FILE --experimental-https-cert $DEV_HTTPS_CERT_FILE"

    if [ -n "${DEV_HTTPS_CA_FILE:-}" ] && [ -f "${DEV_HTTPS_CA_FILE}" ]; then
      HTTPS_ARGS="$HTTPS_ARGS --experimental-https-ca $DEV_HTTPS_CA_FILE"
    fi
  elif [ -n "${DEV_HTTPS_KEY_FILE:-}" ] || [ -n "${DEV_HTTPS_CERT_FILE:-}" ]; then
    echo "Custom HTTPS cert files not found, falling back to Next.js generated development certificate..."
  fi

  exec sh -c "npm run dev -- --hostname 0.0.0.0 --port 5173 $HTTPS_ARGS"
fi

exec npm run dev -- --hostname 0.0.0.0 --port 5173
