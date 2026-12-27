#!/bin/sh
#
# Daily backup with the till stopped.
#
# The database is embedded in the till process, so it cannot be copied while the till
# is running. This stops the service, copies the database to the backup folder and to
# the flash drive when one is plugged in, then starts the till again. At 03:00 that is
# a few seconds of downtime and nobody is ordering.
set -e

systemctl stop cafe.service || true
cd /opt/cafe/app
set -a; . ./.env.local; set +a
/usr/bin/env node scripts/local/backup-pglite.mjs || echo "backup failed - see above"
systemctl start cafe.service
