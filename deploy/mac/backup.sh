#!/bin/sh
# Daily snapshot of the JSON store. Keeps 14 days.
# Schedule with cron:  0 3 * * * /bin/sh "$HOME/pearl-tank/backup.sh"
set -eu

APP_DIR="${PEARL_APP_DIR:-$HOME/pearl-tank}"
DEST="${PEARL_BACKUP_DIR:-$HOME/pearl-tank-backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
SRC="$APP_DIR/data/db.json"

[ -f "$SRC" ] || { echo "No store at $SRC"; exit 0; }
mkdir -p "$DEST"
cp "$SRC" "$DEST/db-$STAMP.json"
find "$DEST" -name 'db-*.json' -mtime +14 -delete
echo "Backed up to $DEST/db-$STAMP.json"
