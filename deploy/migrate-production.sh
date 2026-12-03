#!/usr/bin/env bash
# Applies pending database migrations to production. Run on the VPS as
# sysadmin, next to a copy of the repository's drizzle/ folder; see
# docs/production-migrations.md.
#
#   bash migrate-production.sh <tag>[,<tag>...]
#
# The tags are the migrations you expect to be pending, in order, e.g.
# 0058_resources. Anything else pending stops the script before any change.
# It uses the migration runner and node_modules of the live release.
set -euo pipefail

EXPECTED=${1:?usage: migrate-production.sh <tag>[,<tag>...]}
HERE=$(cd "$(dirname "$0")" && pwd)
STAMP=$(date +%Y%m%d-%H%M%S)
DIR=/srv/myapp/migrate/$STAMP
DUMP=/var/backups/myapp/pre-migrate-$STAMP.dump
ENVFILE=/srv/myapp/env/app.env

stop() { echo "STOPPED: $*" >&2; exit 1; }

[ -f "$HERE/drizzle/meta/_journal.json" ] || stop "no drizzle/ folder next to this script."
sudo -v
CURRENT=$(sudo readlink -f /srv/myapp/current)
sudo test -f "$CURRENT/scripts/migrate.mjs" || stop "the live release has no scripts/migrate.mjs."

trap 'sudo rm -rf "$DIR"' EXIT
sudo install -d -m 755 /srv/myapp/migrate "$DIR"
sudo cp -r "$HERE/drizzle" "$DIR/"
sudo chown -R root:root "$DIR"
sudo chmod -R u=rwX,go=rX "$DIR"

# Runs a command as the app's user, with the production environment file.
run() {
  sudo systemd-run --wait --pipe --collect --quiet --uid=nextjs --gid=nextjs \
    -p EnvironmentFile="$ENVFILE" -p WorkingDirectory="$CURRENT" \
    --setenv=MIGRATIONS_FOLDER="$DIR/drizzle" "$@" </dev/null
}

# Prints migration names only. Inline, so "pg" resolves from the live
# release. Keep it free of dollar signs: systemd would expand them.
PENDING_JS='
import fs from "node:fs"; import pg from "pg";
const journal = process.env.MIGRATIONS_FOLDER + "/meta/_journal.json";
const entries = JSON.parse(fs.readFileSync(journal, "utf8")).entries;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const { rows } = await client.query("select max(created_at) as last from drizzle.__drizzle_migrations");
const last = Number(rows[0].last ?? 0);
console.log(entries.filter((e) => e.when > last).map((e) => e.tag).join(",") || "none");
await client.end();'
pending() { run /usr/bin/node --input-type=module -e "$PENDING_JS"; }

echo "1/4 Checking what is pending..."
BEFORE=$(pending)
echo "    pending: $BEFORE"
if [ "$BEFORE" = none ]; then
  echo "Nothing is pending. Nothing was changed."
  exit 0
fi
[ "$BEFORE" = "$EXPECTED" ] || stop "expected $EXPECTED. Nothing was changed."

echo "2/4 Backing up the database..."
sudo install -d -m 700 /var/backups/myapp
# "$$" stops systemd from expanding the variable; the shell expands it.
sudo systemd-run --wait --collect --quiet --uid=nextjs --gid=nextjs \
  -p EnvironmentFile="$ENVFILE" -p UMask=0077 -p StandardOutput=file:"$DUMP" \
  /bin/sh -c 'exec pg_dump --format=custom --no-owner "$$DATABASE_URL"'
TABLES=$(sudo pg_restore --list "$DUMP" | grep -c "TABLE DATA" || true)
[ "$TABLES" -gt 20 ] || stop "the backup $DUMP looks incomplete ($TABLES tables). Nothing was migrated."
echo "    $DUMP ($TABLES tables)"

echo "3/4 Applying $EXPECTED..."
run /usr/bin/node scripts/migrate.mjs

echo "4/4 Checking the result..."
AFTER=$(pending)
echo "    pending: $AFTER"
[ "$AFTER" = none ] || stop "migrations are still pending."
curl -fsS http://127.0.0.1:3000/api/health
echo
echo "DONE: migration applied, backup kept."
