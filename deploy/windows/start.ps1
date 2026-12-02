# Starts the app on Windows (office PC as server). Register once as a startup task (run PowerShell as Administrator):
#   $a = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-ExecutionPolicy Bypass -File D:\trade-quote\deploy\windows\start.ps1"
#   $t = New-ScheduledTaskTrigger -AtStartup
#   Register-ScheduledTask -TaskName "TradeQuote" -Action $a -Trigger $t -RunLevel Highest -User "SYSTEM"
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
# Load .env.local into this process (system-wide variables must not override it).
Get-Content .env.local | ForEach-Object { if ($_ -match '^([A-Z_]+)=(.*)$') { Set-Item -Path "env:$($Matches[1])" -Value $Matches[2] } }
$env:NODE_ENV = "production"
New-Item -ItemType Directory -Force "$root\logs" | Out-Null
New-Item -ItemType Directory -Force "$rootogs" | Out-Null
while ($true) {
  node node_modules/next/dist/bin/next start -p 3000 -H 127.0.0.1 *>> "$root\logs\app.log"
  Start-Sleep -Seconds 5   # restart after a crash
}
