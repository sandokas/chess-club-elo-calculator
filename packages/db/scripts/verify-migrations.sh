#!/usr/bin/env bash
set -euo pipefail

# The CI service is disposable. Create distinct databases so existing data
# cannot mask errors in the fresh and upgrade paths.
: "${MIGRATION_POSTGRES_CONTAINER:?Set this to the disposable Postgres service container ID}"
: "${MIGRATION_POSTGRES_PORT:?Set this to the published Postgres port}"
workspace=$(mktemp -d)
trap 'rm -rf -- "$workspace"' EXIT

pg_tool() {
  docker exec -i "$MIGRATION_POSTGRES_CONTAINER" sh -ec '
    command=$1
    shift
    exec "$command" --username="$POSTGRES_USER" "$@"
  ' sh "$@"
}

for database in migration_fresh migration_upgrade; do
  pg_tool createdb -- "$database"
done

# Use the existing service credentials and point the repository wrappers at
# the host port published by Actions.
database_url() {
  docker exec "$MIGRATION_POSTGRES_CONTAINER" sh -ec '
    printf "postgresql://%s:%s@127.0.0.1:%s/%s" "$POSTGRES_USER" "$POSTGRES_PASSWORD" "$1" "$2"
  ' sh "$MIGRATION_POSTGRES_PORT" "$1"
}

fresh_url=$(database_url migration_fresh)
upgrade_url=$(database_url migration_upgrade)

# Generation writes into the migrations folder, so compare a temporary copy.
# Use the real schema, journal and generator with the standard Drizzle config.
cp drizzle.config.ts "$workspace/"
ln -s "$PWD/src" "$workspace/src"
ln -s "$PWD/node_modules" "$workspace/node_modules"
cp -R drizzle "$workspace/drizzle"
(
  cd "$workspace"
  DATABASE_URL="$fresh_url" node "$OLDPWD/scripts/generate.mjs"
)
diff -ru drizzle "$workspace/drizzle"

# Limit the previous version to the journal prefix. Drizzle reads SQL files
# listed in the journal and ignores the remaining files in the copied tree.
migration_count=$(node --input-type=commonjs -e '
  const fs = require("node:fs");
  const path = process.argv[1];
  const journal = JSON.parse(fs.readFileSync(path, "utf8"));
  if (journal.entries.length < 2) throw new Error("Expected an upgrade migration");
  console.log(journal.entries.length);
  journal.entries.pop();
  fs.writeFileSync(path, JSON.stringify(journal));
' "$workspace/drizzle/meta/_journal.json")

assert_migration_count() {
  local count
  count=$(pg_tool psql -XAt -v ON_ERROR_STOP=1 --dbname="$1" \
    -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')
  if [[ "$count" != "$2" ]]; then
    printf 'Expected %s applied migrations in %s, found %s\n' "$2" "$1" "$count" >&2
    return 1
  fi
}

DATABASE_URL="$fresh_url" node scripts/migrate.mjs
assert_migration_count migration_fresh "$migration_count"
(
  cd "$workspace"
  DATABASE_URL="$upgrade_url" node "$OLDPWD/scripts/migrate.mjs"
)
assert_migration_count migration_upgrade "$((migration_count - 1))"
pg_tool psql -X -v ON_ERROR_STOP=1 --dbname=migration_upgrade < scripts/migration-fixture.sql

snapshot_rows() {
  pg_tool psql -XAt -v ON_ERROR_STOP=1 --dbname=migration_upgrade < scripts/migration-fixture-snapshot.sql
}

snapshot_rows > "$workspace/rows-before"
DATABASE_URL="$upgrade_url" node scripts/migrate.mjs
assert_migration_count migration_upgrade "$migration_count"
snapshot_rows > "$workspace/rows-after"
diff -u "$workspace/rows-before" "$workspace/rows-after"

for database in migration_fresh migration_upgrade; do
  pg_tool pg_dump --schema-only --no-owner --no-privileges --dbname="$database" |
    sed '/^\\restrict /d; /^\\unrestrict /d' > "$workspace/$database.sql"
done
diff -u "$workspace/migration_fresh.sql" "$workspace/migration_upgrade.sql"
printf 'Migration generation, fresh install, populated upgrade and schema equivalence verified.\n'
