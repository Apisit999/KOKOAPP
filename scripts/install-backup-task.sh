#!/bin/bash
# Mac version of install-backup-task.ps1: makes the Mac run backup-booth-data.sh every day (launchd, current user, no administrator needed).
#
# Usage:   bash scripts/install-backup-task.sh /Volumes/KOKO-backup [HH:MM]     default time 03:00
#          bash scripts/install-backup-task.sh --remove
# If the Mac was asleep or off at that time, launchd runs the backup when it wakes. The backup is additive, so overlap with a live event is safe.
set -euo pipefail

LABEL="com.koko.studio.backup"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
fail() { echo "FAILED: $*" >&2; exit 1; }

if [ "${1:-}" = "--remove" ]; then
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"; echo "Removed: $LABEL"; exit 0
fi
DEST="${1:-}"; TIME="${2:-03:00}"
[ -n "$DEST" ] || fail "give the backup folder, e.g. bash scripts/install-backup-task.sh /Volumes/KOKO-backup"
[[ "$TIME" =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]] || fail "time must be HH:MM, e.g. 03:00"
HOUR=$((10#${BASH_REMATCH[1]})); MINUTE=$((10#${BASH_REMATCH[2]}))

# Keep a copy of the backup script in the user's Library so the task still works if this folder moves.
mkdir -p "$HOME/Library/Application Support/KOKO Studio Backup" "$HOME/Library/LaunchAgents"
SCRIPT="$HOME/Library/Application Support/KOKO Studio Backup/backup-booth-data.sh"
cp "$(cd "$(dirname "$0")" && pwd)/backup-booth-data.sh" "$SCRIPT"
LOG="$HOME/Library/Logs/koko-studio-backup.log"
xml() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'; }

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$(xml "$SCRIPT")</string><string>$(xml "$DEST")</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>$HOUR</integer><key>Minute</key><integer>$MINUTE</integer></dict>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict></plist>
EOF
plutil -lint "$PLIST" >/dev/null || fail "the schedule file is not valid: $PLIST"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Scheduled '$LABEL' daily at $TIME -> $DEST"
echo "Test now:  launchctl kickstart gui/$(id -u)/$LABEL   then check $DEST/data for a new folder (log: $LOG)."
