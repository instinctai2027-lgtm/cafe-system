#!/bin/sh
# Daily pg_dump backup. PostgreSQL dumps a consistent snapshot, so the till keeps running.
set -e
cd /opt/cafe/app
set -a; . ./.env.local; set +a
exec /usr/bin/env node scripts/local/backup.mjs
