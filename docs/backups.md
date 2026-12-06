# PostgreSQL backups

The `backup` service in `docker-compose.yml` waits for PostgreSQL and makes a
custom-format dump each day at `BACKUP_TIME` (default `03:00`) in `TZ` (default
`UTC`). Set these in `.env` before starting the service with
`docker compose up -d backup`. Set `BACKUP_RUN_ON_START=1` to also back up when
the service starts. The development Compose file has no backup service.

Completed archives live in `./backups/daily/`; Sunday archives also appear in
`./backups/weekly/`. The service verifies each archive's table of contents
before publishing it. By default it retains the newest 14 daily and 8 weekly
archives; set positive integers in `BACKUP_KEEP_DAILY` and
`BACKUP_KEEP_WEEKLY` to change those counts. The backup directory is ignored by
Git; copy archives to separate storage for protection against host loss.

To trigger a backup manually, run:

```sh
docker compose run --rm backup /scripts/backup-once.sh
```

To restore safely into a newly created side database, run:

```sh
scripts/restore-backup.sh backups/daily/jotty-YYYYmmdd-HHMMSS.dump
# Or choose a new database name:
scripts/restore-backup.sh backups/daily/jotty-YYYYmmdd-HHMMSS.dump --target-db jotty_check
```

The script prints the new database name. Verify the restore using PostgreSQL,
substituting that name, and inspect relevant tables and row counts:

```sh
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d jotty_check -c "\\dt"'
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d jotty_check -c "SELECT count(*) FROM tasks;"'
```

To replace the live database, run the command below and type the configured
`POSTGRES_DB` when prompted. The script stops the backend, drops and recreates
the database, restores the archive, and starts the backend even if the restore
fails. Other clients should be stopped before proceeding, and restoring may
require a recovery from another backup if it fails after the database is dropped.

```sh
scripts/restore-backup.sh backups/daily/jotty-YYYYmmdd-HHMMSS.dump --into-live
```

The restore script sources the project `.env`, uses the default Compose project,
and requires the database service to be running. It refuses to overwrite an
existing side database.
