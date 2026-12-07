#!/bin/sh
# Restore a backup made by backup.sh. THIS REPLACES ALL CURRENT DATA.
# Usage: ./scripts/restore.sh backups/20261207-210000 [--yes]
set -eu
cd "$(dirname "$0")/.."
SRC=${1:?Usage: restore.sh <backup-dir> [--yes]}
[ -f "$SRC/database.dump" ] || { echo "No database.dump in $SRC"; exit 1; }
( cd "$SRC" && sha256sum -c SHA256SUMS ) || { echo "Checksum mismatch – aborting"; exit 1; }
if [ "${2:-}" != "--yes" ]; then
  printf "This will REPLACE the current database and uploads with %s. Type RESTORE to continue: " "$SRC"
  read -r ans; [ "$ans" = "RESTORE" ] || { echo "Cancelled"; exit 1; }
fi
# Load .env without overriding variables already set in the environment.
if [ -f .env ]; then
  while IFS='=' read -r k v; do
    case "$k" in ''|\#*) continue ;; esac
    eval "[ -n \"\${$k+x}\" ]" || export "$k=$v"
  done < .env
fi
DB=${POSTGRES_DB:-droneportal}; USER=${POSTGRES_USER:-droneportal}

if [ "${BACKUP_MODE:-docker}" = "docker" ]; then
  docker compose stop backend worker
  docker compose exec -T db pg_restore -U "$USER" -d "$DB" --clean --if-exists --no-owner < "$SRC/database.dump"
  docker compose run --rm --no-deps -T --entrypoint sh backend -c "rm -rf /app/data/uploads/* && tar -C /app/data -xzf -" < "$SRC/uploads.tar.gz"
  docker compose start backend worker
else
  PGPASSWORD="${POSTGRES_PASSWORD:-}" pg_restore -h "${POSTGRES_HOST:-localhost}" -p "${POSTGRES_PORT:-5432}" -U "$USER" -d "$DB" --clean --if-exists --no-owner "$SRC/database.dump"
  MEDIA=${PROTECTED_MEDIA_ROOT:-data/uploads}
  rm -rf "$MEDIA" && mkdir -p "$(dirname "$MEDIA")" && tar -C "$(dirname "$MEDIA")" -xzf "$SRC/uploads.tar.gz"
fi
echo "Restore complete from $SRC"
