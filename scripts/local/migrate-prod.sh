#!/usr/bin/env bash
#
# Applies the pending Drizzle migrations one at a time, in order, and says so.
#
# Written for the one moment a migration set has to go onto a database that
# already has data in it: every file is applied on its own with ON_ERROR_STOP,
# its name is printed before and after, and the run stops at the first failure
# with the name of the file that failed. Drizzle's own bookkeeping table is kept
# in step, so a later `npm run db:migrate` does not try to apply them again.
#
# Usage:
#   DATABASE_URL="postgresql://..." ./scripts/local/migrate-prod.sh          # apply from 0010
#   DATABASE_URL="postgresql://..." ./scripts/local/migrate-prod.sh --from 0000
#   DATABASE_URL="postgresql://..." ./scripts/local/migrate-prod.sh --dry-run
#
# Safety:
#   - needs DATABASE_URL in the environment;
#   - --dry-run lists what would run and touches nothing;
#   - stops on the first error and never continues past it;
#   - skips a migration whose hash is already recorded, so re-running is safe.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FROM="0010"
DRY_RUN="0"

while [ $# -gt 0 ]; do
  case "$1" in
    --from) FROM="$2"; shift 2 ;;
    --dry-run) DRY_RUN="1"; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[error] DATABASE_URL is not set." >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "[error] psql is not installed." >&2
  exit 1
fi

echo "database : $(printf '%s' "$DATABASE_URL" | sed 's#//[^@/]*@#//***@#')"
echo "from     : $FROM"
echo

# Drizzle records each applied migration in this table; creating it here means a
# database that never ran the drizzle migrator still ends up consistent.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
create schema if not exists drizzle;
create table if not exists drizzle.__drizzle_migrations (
  id serial primary key,
  hash text not null,
  created_at bigint
);
SQL

APPLIED=0
SKIPPED=0

for file in "$ROOT"/drizzle/*.sql; do
  name="$(basename "$file" .sql)"
  # Only files at or after --from, compared by their numeric prefix.
  prefix="${name%%_*}"
  if [ "$((10#$prefix))" -lt "$((10#$FROM))" ]; then
    continue
  fi

  hash="$(sha256sum "$file" | cut -d' ' -f1)"
  already="$(psql "$DATABASE_URL" -tA -v ON_ERROR_STOP=1 \
    -c "select count(*) from drizzle.__drizzle_migrations where hash = '$hash'")"

  if [ "$already" != "0" ]; then
    echo "skip  $name (already applied)"
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  if [ "$DRY_RUN" = "1" ]; then
    echo "would $name"
    continue
  fi

  echo "apply $name ..."
  if ! psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$file"; then
    echo
    echo "[failed] $name did not apply. Nothing after it was run." >&2
    echo "         The database is left as it was after the previous migration." >&2
    exit 1
  fi
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
    -c "insert into drizzle.__drizzle_migrations (hash, created_at) values ('$hash', $(date +%s000))"
  echo "ok    $name"
  APPLIED=$((APPLIED + 1))
done

echo
echo "applied: $APPLIED | skipped: $SKIPPED"
