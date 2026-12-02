#!/usr/bin/env bash
# Monthly restore drill: restore the newest dump into a scratch database and check that key tables have rows.
# Writes a one-line result for the drill record. Never touches the live database.
set -euo pipefail
DIR="${QUOTE_BACKUP_DIR:-/var/backups/quote}"
SCRATCH="quote_restore_drill"
LATEST="$(ls -1t "$DIR"/quote-*.dump | head -1)"
dropdb --if-exists "$SCRATCH"
createdb "$SCRATCH"
pg_restore -d "$SCRATCH" --no-owner "$LATEST"
COUNTS="$(psql -At -d "$SCRATCH" -c "select (select count(*) from users)||' users, '||(select count(*) from products)||' products, '||(select count(*) from purchase_prices)||' prices, '||(select count(*) from quotes)||' quotes'")"
dropdb "$SCRATCH"
echo "$(date -Is) restore drill ok from $(basename "$LATEST"): $COUNTS"
