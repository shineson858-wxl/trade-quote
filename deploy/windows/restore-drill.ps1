# Monthly restore drill on Windows: restore the newest dump into a scratch database and count key rows.
$ErrorActionPreference = "Stop"
$dir = if ($env:QUOTE_BACKUP_DIR) { $env:QUOTE_BACKUP_DIR } else { "D:\backups\quote" }
$latest = Get-ChildItem $dir -Filter "quote-*.dump" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
& dropdb --if-exists quote_restore_drill
& createdb quote_restore_drill
& pg_restore -d quote_restore_drill --no-owner $latest.FullName
$counts = & psql -At -d quote_restore_drill -c "select (select count(*) from users)||' users, '||(select count(*) from products)||' products, '||(select count(*) from purchase_prices)||' prices, '||(select count(*) from quotes)||' quotes'"
& dropdb quote_restore_drill
"{0} restore drill ok from {1}: {2}" -f (Get-Date -Format s), $latest.Name, $counts | Tee-Object -Append (Join-Path $dir "restore-drill.log")
