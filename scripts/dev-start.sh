#!/bin/sh
# Local development without Docker: needs PostgreSQL on the host/port in .env, Python 3.12+, Node 20+.
#   ./scripts/dev-start.sh           -> operational database
#   ./scripts/dev-start.sh demo      -> separate demo database (POSTGRES_DB=droneportal_demo)
set -eu
cd "$(dirname "$0")/.."
PY=${PY:-.venv/bin/python}; [ -x "$PY" ] || PY=.venv/Scripts/python
[ "${1:-}" = "demo" ] && export POSTGRES_DB=droneportal_demo
( cd frontend && npm run build )
cd backend
"../$PY" manage.py migrate --noinput
"../$PY" manage.py createcachetable
"../$PY" manage.py fleet_jobs --loop --interval 60 &
JOBS=$!
trap 'kill $JOBS 2>/dev/null' EXIT
"../$PY" -m uvicorn config.asgi:application --host 127.0.0.1 --port 8000
