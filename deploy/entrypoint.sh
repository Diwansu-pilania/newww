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
tries=0
until db_ready; do
  tries=$((tries + 1))
  if [ -z "${DATABASE_URL:-}" ] && [ -z "${POSTGRES_HOST:-}" ] && [ "$tries" -eq 1 ]; then
    echo "No DATABASE_URL or POSTGRES_HOST set: waiting for host 'db' (docker compose default)."
  fi
  echo "Waiting for database..."; sleep 2
done
if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  python manage.py migrate --noinput
  python manage.py createcachetable
  python manage.py collectstatic --noinput >/dev/null
fi
exec "$@"
