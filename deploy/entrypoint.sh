#!/bin/sh
set -e
# Wait for PostgreSQL
# DATABASE_URL (Render, Railway...) takes priority over the POSTGRES_* values.
db_ready() {
  if [ -n "${DATABASE_URL:-}" ]; then
    pg_isready -d "$DATABASE_URL" >/dev/null 2>&1
  else
    pg_isready -h "${POSTGRES_HOST:-db}" -p "${POSTGRES_PORT:-5432}" -U "${POSTGRES_USER:-droneportal}" >/dev/null 2>&1
  fi
}
if [ -z "${DATABASE_URL:-}" ] && [ -z "${POSTGRES_HOST:-}" ]; then
  if [ -n "${RENDER:-}" ]; then
    echo "ERROR: no database configured. Set DATABASE_URL to your Render PostgreSQL 'Internal Database URL'" >&2
    echo "       (service -> Environment), or deploy with the render.yaml Blueprint, which sets it for you." >&2
    exit 1
  fi
  echo "No DATABASE_URL or POSTGRES_HOST set: waiting for host 'db' (docker compose default)."
fi
waited=0
limit=${DB_WAIT_SECONDS:-120}
until db_ready; do
  if [ "$waited" -ge "$limit" ]; then
    echo "ERROR: database not reachable after ${limit}s. Check DATABASE_URL / POSTGRES_* (host, port, password, region)." >&2
    exit 1
  fi
  echo "Waiting for database..."; sleep 2
  waited=$((waited + 2))
done
if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  python manage.py migrate --noinput
  python manage.py createcachetable
  python manage.py collectstatic --noinput >/dev/null
fi
if [ -n "${DEMO_MODE:-}" ]; then  # the command itself checks DEMO_MODE is on
  python manage.py ensure_demo_officer
fi
exec "$@"
