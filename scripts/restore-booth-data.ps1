<#
.SYNOPSIS
  Restores a booth's app data and photos from a folder made by backup-booth-data.ps1 (new PC, or after a disk failure).

.DESCRIPTION
  Without -Apply it only SHOWS what would happen (dry run). With -Apply:
  - App data (settings, events, rounds, templates, fonts) from <Backup>\data\<run> is copied into the app data folder.
    The files that would be overwritten are first saved to <DataDir>\before-restore-<date-time>, so a wrong restore can be undone.
  - Photos and videos from <Backup>\photos are copied ADDITIVELY into the photo folder: nothing is deleted, existing files are not replaced by older ones.
  - Never restored (never backed up): license-*.json and guest-exit-pin.json. Activate the licence again on a new PC and set a new guest exit PIN.
  - Close KOKO Studio first; the script refuses to run while it is open.

.PARAMETER Backup     The backup folder used with backup-booth-data.ps1, e.g. E:\KOKO-backup
.PARAMETER Run        Which dated data folder to restore (e.g. 2026-11-21_020000). Default: the newest.
.PARAMETER DataDir    The app's data folder. Default: %APPDATA%\koko-photobooth
.PARAMETER PhotoRoot  Where photos go. Default: the folder named in the restored photo-storage.json. Give it when the drive letter changed on the new PC.
.PARAMETER Apply      Really do it.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\restore-booth-data.ps1 -Backup E:\KOKO-backup
  powershell -ExecutionPolicy Bypass -File scripts\restore-booth-data.ps1 -Backup E:\KOKO-backup -PhotoRoot D:\Photos -Apply
#>
param(
  [Parameter(Mandatory = $true)][string]$Backup,
  [string]$Run,
  [string]$DataDir = (Join-Path $env:APPDATA 'koko-photobooth'),
  [string]$PhotoRoot,
  [switch]$Apply
)
$ErrorActionPreference = 'Stop'
$dataRoot = Join-Path $Backup 'data'
if (-not (Test-Path -LiteralPath $dataRoot)) { throw "Not a backup folder (no 'data' inside): $Backup" }
$runs = Get-ChildItem -LiteralPath $dataRoot -Directory | Sort-Object Name -Descending
if (-not $runs) { throw "No dated data folders in $dataRoot" }
$source = if ($Run) { $runs | Where-Object Name -eq $Run | Select-Object -First 1 } else { $runs[0] }
if (-not $source) { throw "Run '$Run' not found. Available: $(($runs | Select-Object -First 10 -ExpandProperty Name) -join ', ')" }

$report = Join-Path $source.FullName 'backup-report.json'
if (-not (Test-Path -LiteralPath $report)) { throw "$($source.Name) has no backup-report.json: that backup did not finish. Pick another with -Run." }

$running = Get-Process | Where-Object { $_.ProcessName -match 'koko' -and $_.ProcessName -notmatch 'cloudflared' }
if ($Apply -and $running) { throw "Close KOKO Studio first (running: $(($running | Select-Object -Expand ProcessName -Unique) -join ', '))." }

$skip = @('license-device.json', 'license-entitlement.json', 'license-last-observed.json', 'guest-exit-pin.json', 'backup-report.json')
$files = Get-ChildItem -LiteralPath $source.FullName -File -Filter '*.json' | Where-Object { $skip -notcontains $_.Name }
$fontDir = Join-Path $source.FullName 'fonts'

# Where do the photos go?
$photoTarget = $PhotoRoot
if (-not $photoTarget) {
  $storage = $files | Where-Object Name -eq 'photo-storage.json'
  if ($storage) { $photoTarget = (Get-Content -LiteralPath $storage.FullName -Raw | ConvertFrom-Json).root }
}
$photoSource = Join-Path $Backup 'photos'
$photoCount = if (Test-Path -LiteralPath $photoSource) { (Get-ChildItem -LiteralPath $photoSource -Recurse -File | Measure-Object).Count } else { 0 }

Write-Host "Backup run : $($source.Name)"
Write-Host "App data   : $($files.Count) file(s) -> $DataDir"
Write-Host "Photos     : $photoCount file(s) -> $(if ($photoTarget) { $photoTarget } else { '(no photo folder known; pass -PhotoRoot)' })"
if (-not $Apply) { Write-Host 'Dry run only. Add -Apply to restore.'; return }

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$safety = Join-Path $DataDir ("before-restore-" + (Get-Date -Format 'yyyy-MM-dd_HHmmss'))
foreach ($file in $files) {
  $existing = Join-Path $DataDir $file.Name
  if (Test-Path -LiteralPath $existing) { New-Item -ItemType Directory -Force -Path $safety | Out-Null; Copy-Item -LiteralPath $existing -Destination $safety -Force }
  Copy-Item -LiteralPath $file.FullName -Destination $existing -Force
}
if (Test-Path -LiteralPath $fontDir) { Copy-Item -LiteralPath $fontDir -Destination $DataDir -Recurse -Force }

if ($photoTarget -and $photoCount -gt 0) {
  New-Item -ItemType Directory -Force -Path $photoTarget | Out-Null
  # /XO: never replace a newer file with an older one. No /MIR or /PURGE: nothing is deleted.
  $log = Join-Path $DataDir 'robocopy-restore.log'
  robocopy $photoSource $photoTarget /E /XO /R:1 /W:1 /NP /NDL /NJH /LOG:$log | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copying photos failed (robocopy code $LASTEXITCODE). See robocopy-restore.log in $DataDir" }
  # The app expects <root>\photos and <root>\videos.
  New-Item -ItemType Directory -Force -Path (Join-Path $photoTarget 'photos'), (Join-Path $photoTarget 'videos') | Out-Null
  $missing = 0
  Get-ChildItem -LiteralPath $photoSource -Recurse -File | ForEach-Object {
    $copy = Join-Path $photoTarget $_.FullName.Substring($photoSource.TrimEnd('\').Length)
    if (-not (Test-Path -LiteralPath $copy)) { $missing++ }
  }
  if ($missing -gt 0) { throw "$missing photo file(s) are missing after the restore." }
  if ($PhotoRoot) {
    # The drive letter may differ from the backed-up setting: point the app at the folder that now holds the photos.
    $cfg = Join-Path $DataDir 'photo-storage.json'
    if (Test-Path -LiteralPath $cfg) { $json = Get-Content -LiteralPath $cfg -Raw | ConvertFrom-Json; $json.root = $PhotoRoot; $json | ConvertTo-Json | Set-Content -LiteralPath $cfg -Encoding UTF8 }
  }
}
Write-Host "Restore OK: $($files.Count) data file(s), $photoCount photo/video file(s). Open KOKO Studio and activate the licence if this is a new PC."
if (Test-Path -LiteralPath $safety) { Write-Host "Previous files kept in $safety" }
