# Production Database Migrations

Every push to `main` deploys automatically, and the deployment applies any
pending migrations itself (`deploy/myapp-deploy`): after the new
`app.env` is installed and before the new code is switched in, it takes a
`pg_dump` backup into `/srv/myapp/backups/` (the newest 10 are kept), checks
the backup, and runs the release's `scripts/migrate.mjs`. A failed backup or
migration stops the deployment and the old release keeps running on the
unchanged database.

So a database change is now just: write the migration, test it, open the
pull request, merge when CI is green. No separate production step.

(Before 2026-12-05 migrations were applied by hand **before** committing;
that procedure is kept below as the fallback.)

## Rules

1. **Expand first, contract later.** A migration must work with the
   release that is running now. Between applying it and the deploy, the
   old code runs on the new schema; after a failed deploy, the deploy
   script rolls back to the old code, still on the new schema. Add columns
   (nullable or with a default), tables and indexes freely. Drop or rename
   only in a later migration, after no retained release uses the old shape.
2. **Never edit an applied migration.** Drizzle decides what is pending by
   timestamp: only migrations newer than the last applied one run
   (`drizzle-orm` compares `created_at`). An edited or back-dated file is
   silently skipped.
3. **One transaction.** `scripts/migrate.mjs` applies all pending
   migrations in a single transaction. If one fails, none are applied.
   Statements that cannot run in a transaction (for example
   `CREATE INDEX CONCURRENTLY`) are not supported.
4. **A tested backup comes first.** Every production migration is preceded
   by a backup that can be restored (the deployment does this itself).

## Normal procedure

1. **Write and test the migration.** Add it to `drizzle/` and the journal,
   apply it to the test database and run the tests that use it. Once
   production has it, the file can no longer be edited (rule 2).
2. **Open the pull request.** CI applies every migration to an empty
   database and runs the full test suite.
3. **Merge when CI is green.** The deployment logs, in the GitHub job and in
   `journalctl -t myapp-deploy`:
   `database: pending: <tags>`, `database: backup ok (<n> tables)`,
   `database: applied <tags>`, then the usual health and worker checks.
4. **Check the live site** on the page that uses the new schema.

If the deployment fails, the GitHub job says so; see "When something fails".

## Manual fallback (`deploy/migrate-production.sh`)

Use this only when a migration must be applied without a deployment (for
example the code went out before its migration on an old deploy script), or
when the automatic step cannot be used.

Run the VPS commands as `sysadmin`, not as `deploy` (that key can only run
the deploy script). `myvps` below is an SSH alias for `sysadmin@2.24.58.228`.

### 1. Test the migration

Apply it to the test database and run the tests that use it. CI has not
seen the migration at this point, so do not skip this: once production has
it, the file can no longer be edited (rule 2).

### 2. Copy it to the VPS (from the repository root)

```bash
tar czf ../migrate.tar.gz drizzle -C deploy migrate-production.sh
scp ../migrate.tar.gz myvps:/tmp/
```

### 3. Apply it

Name the migrations you expect to be pending, separated by commas:

```bash
ssh -t myvps "rm -rf ~/migrate && mkdir ~/migrate && tar xzf /tmp/migrate.tar.gz -C ~/migrate && bash ~/migrate/migrate-production.sh 0058_resources"
```

`deploy/migrate-production.sh` uses the migration runner of the live
release. It:

1. stops without changing the database unless exactly those migrations are
   pending;
2. takes a `pg_dump` into `/var/backups/myapp/` and checks that it is
   readable. While it runs, its command line (including the connection
   string) is visible to other local users in `ps`;
3. applies the migrations in one transaction, while the site keeps running;
4. checks that nothing is pending and that the site is healthy.

**Continue only when the last line is `DONE: migration applied, backup
kept.`** Merging without it deploys code whose tables do not exist yet.

If the application's database role cannot change the schema, put a
migration-only `DATABASE_URL` in a separate root-owned, mode-600 file and
set `ENVFILE` in the script to that file.

### 4. Commit, open the pull request and merge

CI applies every migration to an empty database and runs the full test
suite. If it finds a problem in the migration, add a new migration and
repeat steps 1 to 3 for it. Merge when CI is green; `main` then deploys
automatically.

### 5. Check the live site

Open the page that uses the new schema. `/api/health` only shows that the
database answers, not that a new table exists.

### 6. Clean up

```bash
ssh myvps "rm -rf ~/migrate /tmp/migrate.tar.gz"
```

Keep the backup until the release is confirmed, and for as long as your
retention policy says.

## When something fails

- **The backup fails or looks incomplete:** nothing was migrated and the old
  release is still running. Check disk space and `pg_dump` on the VPS, then
  push again (or re-run the failed job's deploy).
- **The migration fails:** its transaction is rolled back, so nothing was
  applied, and the old release is still running. Fix it in a **new**
  migration (never edit one that production may have) and merge again.
- **The deploy fails after a successful migration:** the deploy script
  restores the previous release, which still works on the expanded schema
  (rule 1), and logs that the migration stays applied. Fix forward with a
  new commit.
- **Data is wrong:** restoring a backup discards every write made since
  it was taken. That is a deliberate, manual decision; stop the app and the
  worker first (`sudo systemctl stop myapp.service myapp-worker.service`),
  restore with `pg_restore --clean --if-exists --no-owner`, then start them
  again. Automatic backups are in `/srv/myapp/backups/`, manual ones in
  `/var/backups/myapp/`.
