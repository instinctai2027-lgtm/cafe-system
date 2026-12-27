#!/usr/bin/env bash
#
# Installs the cafe system on the cafe's own machine, with no internet.
#
# What it does, in order:
#   1. checks the machine has what the app needs (Node 20+, systemd, free port)
#   2. copies the app to /opt/cafe/app and creates the data, log and backup folders
#   3. writes .env.local with fresh secrets and the local database settings
#   4. creates the database and runs the migrations
#   5. installs two services: the till (starts on boot, restarts itself) and the
#      daily backup at 03:00
#   6. gives the machine a fixed name on the network and prints the address to
#      open from the tablet, the kitchen screen and the counter
#
# Run it from the bundle folder, as root:
#   sudo ./install.sh --org-name "Zayed Coffee" --branch "Sheikh Zayed" \
#     --admin-email owner@example.com --admin-name "Owner"
#
# Add --check to only inspect the machine; nothing is changed.
set -euo pipefail

PREFIX=/opt/cafe
PORT=3000
ORG_NAME=""
BRANCH_NAME=""
ADMIN_EMAIL=""
ADMIN_NAME=""
HOST_NAME="cafe-till"
CHECK_ONLY=0
BACKUP_USB=""

while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) PREFIX="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --org-name) ORG_NAME="$2"; shift 2 ;;
    --branch) BRANCH_NAME="$2"; shift 2 ;;
    --admin-email) ADMIN_EMAIL="$2"; shift 2 ;;
    --admin-name) ADMIN_NAME="$2"; shift 2 ;;
    --hostname) HOST_NAME="$2"; shift 2 ;;
    --backup-usb) BACKUP_USB="$2"; shift 2 ;;
    --check) CHECK_ONLY=1; shift ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

say() { printf '\n== %s\n' "$*"; }
fail() { printf '\n[stop] %s\n' "$*" >&2; exit 1; }

BUNDLE_DIR="$(cd "$(dirname "$0")" && pwd)"
NODE_BIN="$(command -v node || true)"
if [ -x "$BUNDLE_DIR/node/bin/node" ]; then NODE_BIN="$BUNDLE_DIR/node/bin/node"; fi

say "1/6 checking this machine"
[ -n "$NODE_BIN" ] || fail "Node.js is not here. Put a Node 20+ build in ./node/ next to this script, or install it from the bundle's package file."
NODE_VERSION="$("$NODE_BIN" -v | sed 's/^v//')"
NODE_MAJOR="${NODE_VERSION%%.*}"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node $NODE_VERSION is too old; the app needs 20 or newer."
echo "node $NODE_VERSION at $NODE_BIN"

if [ -d /run/systemd/system ]; then HAVE_SYSTEMD=1; echo "systemd: yes"; else HAVE_SYSTEMD=0; echo "systemd: no (services will be skipped)"; fi

if (ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null) | grep -q ":$PORT "; then
  fail "port $PORT is already used on this machine; pick another with --port"
fi
echo "port $PORT: free"

if [ "$CHECK_ONLY" = 1 ]; then
  say "check only - nothing changed"
  exit 0
fi

[ "$(id -u)" = 0 ] || fail "run this as root (sudo ./install.sh ...)"
[ -n "$ORG_NAME" ] && [ -n "$BRANCH_NAME" ] && [ -n "$ADMIN_EMAIL" ] && [ -n "$ADMIN_NAME" ] \
  || fail "the cafe's name, branch, owner email and owner name are needed; see --help"

say "2/6 copying the app to $PREFIX/app"
id cafe >/dev/null 2>&1 || useradd --system --home "$PREFIX" --shell /usr/sbin/nologin cafe
mkdir -p "$PREFIX" "$PREFIX/logs" "$PREFIX/backups" "$PREFIX/app"
if [ "$BUNDLE_DIR/app" != "$PREFIX/app" ] && [ -d "$BUNDLE_DIR/app" ]; then
  cp -a "$BUNDLE_DIR/app/." "$PREFIX/app/"
else
  cp -a "$BUNDLE_DIR/." "$PREFIX/app/"
fi
rm -rf "$PREFIX/app/data/pgdata" 2>/dev/null || true
mkdir -p "$PREFIX/app/data/pgdata"
chown -R cafe:cafe "$PREFIX"

say "3/6 writing the settings file"
ENV_FILE="$PREFIX/app/.env.local"
if [ -f "$ENV_FILE" ]; then
  echo "$ENV_FILE already exists - keeping it (delete it to start over)"
else
  SESSION_SECRET="$("$NODE_BIN" -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
  JOB_SECRET="$("$NODE_BIN" -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')"
  cat > "$ENV_FILE" <<ENV
# Written by install.sh. This machine's own settings; no internet is used.
DATABASE_DRIVER=pglite
PGLITE_DIR=$PREFIX/app/data/pgdata
DATABASE_URL=pglite:$PREFIX/app/data/pgdata
SESSION_SECRET=$SESSION_SECRET
INTERNAL_JOB_SECRET=$JOB_SECRET
PORT=$PORT
HOSTNAME=0.0.0.0
TZ=Africa/Cairo
APP_URL=http://127.0.0.1:$PORT
BACKUP_DIR=$PREFIX/backups
BACKUP_KEEP=30
BACKUP_USB=$BACKUP_USB
ENV
  chown cafe:cafe "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "written: $ENV_FILE"
fi

say "4/6 creating the database and its tables"
cd "$PREFIX/app"
sudo -u cafe env $(grep -v '^#' "$ENV_FILE" | xargs) "$NODE_BIN" scripts/local/migrate-pglite.mjs

say "creating the cafe and the owner account"
if sudo -u cafe env $(grep -v '^#' "$ENV_FILE" | xargs) "$NODE_BIN" --experimental-strip-types scripts/create-tenant.ts \
  --org-name "$ORG_NAME" --slug "$(echo "$ORG_NAME" | tr 'A-Z ' 'a-z-' | tr -cd 'a-z0-9-')" \
  --branch "$BRANCH_NAME" --admin-email "$ADMIN_EMAIL" --admin-name "$ADMIN_NAME"; then
  echo "the owner password was printed above, once - write it down now"
else
  echo "the cafe may already exist; skipping creation"
fi

say "5/6 installing the services"
if [ "$HAVE_SYSTEMD" = 1 ]; then
  for unit in cafe.service cafe-backup.service; do
    sed "s#/opt/cafe#$PREFIX#g" "$PREFIX/app/deploy/$unit" > "/etc/systemd/system/$unit"
  done
  cp "$PREFIX/app/deploy/cafe-backup.timer" /etc/systemd/system/cafe-backup.timer
  systemctl daemon-reload
  systemctl enable --now cafe.service
  systemctl enable --now cafe-backup.timer
  echo "cafe.service is running, and starts by itself when the machine comes back on"
  echo "cafe-backup.timer copies the database every day at 03:00 (the till stops for a few seconds)"
else
  echo "no systemd here: start it with 'cd $PREFIX/app && node scripts/local/start-pglite.mjs'"
fi

say "6/6 the address of this machine"
hostnamectl set-hostname "$HOST_NAME" 2>/dev/null || echo "could not rename this machine (fine, use the IP)"
ADDRESSES="$(hostname -I 2>/dev/null || true)"
echo "machine name: $HOST_NAME  (open http://$HOST_NAME.local:$PORT when the network finds it by name)"
for address in $ADDRESSES; do
  case "$address" in *:*) continue ;; esac
  echo "address: http://$address:$PORT"
done
echo
echo "Give this machine a fixed address in the router (a DHCP reservation for its MAC address),"
echo "so the till, the kitchen screen and the tablets keep the same address after a restart."
echo "Then open /login from another device on the same network to check it answers."
