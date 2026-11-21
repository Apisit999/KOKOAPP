<#
.SYNOPSIS
  Makes Windows run backup-booth-data.ps1 every day (Task Scheduler, current user, no administrator needed).

.PARAMETER Destination  Backup folder, e.g. E:\KOKO-backup
.PARAMETER Time         Daily start time, 24 h. Default 03:00.
.PARAMETER Remove       Delete the scheduled task instead.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1 -Destination E:\KOKO-backup
  powershell -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1 -Remove
#>
param(
  [string]$Destination,
  [string]$Time = '03:00',
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$name = 'KOKO Studio daily backup'
if ($Remove) { Unregister-ScheduledTask -TaskName $name -Confirm:$false; Write-Host "Removed: $name"; return }
if (-not $Destination) { throw 'Give -Destination, e.g. -Destination E:\KOKO-backup' }
$script = Join-Path $PSScriptRoot 'backup-booth-data.ps1'
if (-not (Test-Path -LiteralPath $script)) { throw "Not found: $script" }
# Keep a copy next to the backups so the task still works if this program folder moves.
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Destination `"$Destination`""
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
# StartWhenAvailable: if the PC was off at that time, run as soon as it is on again. The backup is additive, so overlap with a live event is safe.
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 4)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description 'Copies KOKO Studio photos and app data to the backup folder.' -Force | Out-Null
Write-Host "Scheduled '$name' daily at $Time -> $Destination"
Write-Host "Test now:  Start-ScheduledTask -TaskName '$name'   then check $Destination\data for a new folder."
