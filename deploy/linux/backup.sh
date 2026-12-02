#!/usr/bin/env bash
# Daily backup: database dump kept 14 days locally, copied off-site with rclone (remote configured once with `rclone config`).
# cron (as the postgres-capable user):  30 2 * * *  /opt/trade-quote/deploy/linux/backup.sh >> /var/log/quote-backup.log 2>&1
set -euo pipefail
DB="${QUOTE_DB:-quote}"
DIR="${QUOTE_BACKUP_DIR:-/var/backups/quote}"
REMOTE="${QUOTE_BACKUP_REMOTE:-offsite:quote-backup}"
mkdir -p "$DIR"
FILE="$DIR/quote-$(date +%F-%H%M).dump"
pg_dump -Fc "$DB" > "$FILE"
test -s "$FILE"
rclone copy "$FILE" "$REMOTE" --immutable
find "$DIR" -name 'quote-*.dump' -mtime +14 -delete
echo "$(date -Is) ok $(du -h "$FILE" | cut -f1) -> $REMOTE"
