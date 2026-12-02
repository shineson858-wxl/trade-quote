# Daily backup on Windows: pg_dump + off-site copy with rclone. Schedule once (Administrator):
#   $a = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-ExecutionPolicy Bypass -File D:\trade-quote\deploy\windows\backup.ps1"
#   $t = New-ScheduledTaskTrigger -Daily -At 2:30am
#   Register-ScheduledTask -TaskName "TradeQuoteBackup" -Action $a -Trigger $t -RunLevel Highest -User "SYSTEM"
$ErrorActionPreference = "Stop"
$db = if ($env:QUOTE_DB) { $env:QUOTE_DB } else { "quote" }
$dir = if ($env:QUOTE_BACKUP_DIR) { $env:QUOTE_BACKUP_DIR } else { "D:\backups\quote" }
$remote = if ($env:QUOTE_BACKUP_REMOTE) { $env:QUOTE_BACKUP_REMOTE } else { "offsite:quote-backup" }
New-Item -ItemType Directory -Force $dir | Out-Null
$file = Join-Path $dir ("quote-" + (Get-Date -Format "yyyy-MM-dd-HHmm") + ".dump")
& pg_dump -Fc -f $file $db
if ((Get-Item $file).Length -eq 0) { throw "empty dump" }
& rclone copy $file $remote --immutable
Get-ChildItem $dir -Filter "quote-*.dump" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } | Remove-Item
Add-Content (Join-Path $dir "backup.log") ("{0} ok {1:N1} MB -> {2}" -f (Get-Date -Format s), ((Get-Item $file).Length / 1MB), $remote)
