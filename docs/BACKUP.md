# Backup and restore

A backup contains:

- `database.dump`: `pg_dump` custom format, covering all records, the audit log, notifications and settings;
- `uploads.tar.gz`: uploaded attachments;
- `SHA256SUMS`: checksums, verified before any restore.

## Back up

```sh
./scripts/backup.sh                        # Docker Compose deployment
BACKUP_MODE=local ./scripts/backup.sh      # pg_dump on PATH, settings from .env / environment
```

- Output goes to `backups/<YYYYMMDD-HHMMSS>/`.
- The newest 14 backups are kept. Change this with `BACKUP_KEEP=30`.
- Variables already set in the environment take precedence over `.env`.

Example nightly cron job:

```
30 1 * * * cd /opt/drone-fleet-portal && ./scripts/backup.sh >> backups/backup.log 2>&1
```

Copy `backups/` to separate storage. A backup on the same disk is not a backup.

## Restore

```sh
./scripts/restore.sh backups/20261207-013000          # asks you to type RESTORE
./scripts/restore.sh backups/20261207-013000 --yes    # non-interactive
```

The script then:

1. Verifies checksums.
2. Stops `backend` and `worker`.
3. Restores the database (`pg_restore --clean --if-exists`).
4. Replaces the uploads.
5. Starts the services again.

**This replaces all current data.** Restore into a staging copy first when you only need to look something up.

## Verified

The local mode was tested against PostgreSQL 16:
- the demo database was backed up and restored into an empty database;
- officer, booking, flight and audit row counts matched;
- checksums were verified.

The Docker mode uses the same commands inside the containers, but was not run here because Docker was not available.
