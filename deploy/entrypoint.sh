#!/bin/sh
set -e
# Wait for PostgreSQL
until pg_isready -h "${POSTGRES_HOST:-db}" -p "${POSTGRES_PORT:-5432}" -U "${POSTGRES_USER:-droneportal}" >/dev/null 2>&1; do
  echo "Waiting for database..."; sleep 2
done
if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  python manage.py migrate --noinput
  python manage.py createcachetable
  python manage.py collectstatic --noinput >/dev/null
fi
exec "$@"
