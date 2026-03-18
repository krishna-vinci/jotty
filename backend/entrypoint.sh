#!/bin/sh
set -e

echo "Running Alembic migrations..."
cd /app/backend
alembic upgrade head
echo "Migrations complete."

cd /app
exec python backend/main.py
