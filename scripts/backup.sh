#!/bin/sh
# Back up the database (pg_dump custom format) and uploaded files into ./backups/<timestamp>/.
# Usage: ./scripts/backup.sh            (docker compose deployment)
#        BACKUP_MODE=local ./scripts/backup.sh   (pg_dump/psql on PATH, reads .env)
set -eu
cd "$(dirname "$0")/.."
STAMP=$(date +%Y%m%d-%H%M%S)
DEST="backups/$STAMP"
mkdir -p "$DEST"
# Load .env without overriding variables already set in the environment.
if [ -f .env ]; then
  while IFS='=' read -r k v; do
    case "$k" in ''|\#*) continue ;; esac
    eval "[ -n \"\${$k+x}\" ]" || export "$k=$v"
  done < .env
fi
DB=${POSTGRES_DB:-droneportal}; USER=${POSTGRES_USER:-droneportal}

if [ "${BACKUP_MODE:-docker}" = "docker" ]; then
  docker compose exec -T db pg_dump -U "$USER" -d "$DB" -Fc > "$DEST/database.dump"
  docker compose exec -T backend tar -C /app/data -czf - uploads > "$DEST/uploads.tar.gz"
else
  PGPASSWORD="${POSTGRES_PASSWORD:-}" pg_dump -h "${POSTGRES_HOST:-localhost}" -p "${POSTGRES_PORT:-5432}" -U "$USER" -d "$DB" -Fc > "$DEST/database.dump"
  tar -C "${PROTECTED_MEDIA_ROOT:-data/uploads}/.." -czf "$DEST/uploads.tar.gz" "$(basename "${PROTECTED_MEDIA_ROOT:-data/uploads}")"
fi
( cd "$DEST" && sha256sum database.dump uploads.tar.gz > SHA256SUMS )
echo "Backup written to $DEST"
# Retention: keep the newest ${BACKUP_KEEP:-14} backups.
ls -1d backups/*/ 2>/dev/null | sort | head -n -"${BACKUP_KEEP:-14}" | xargs -r rm -rf
