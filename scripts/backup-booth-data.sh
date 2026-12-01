#!/bin/bash
# Mac version of backup-booth-data.ps1: copies a booth's photos and app data to a backup folder (an external drive or a second disk).
#
# - Photos: the folder chosen in the app is copied ADDITIVELY into <destination>/photos. Nothing is ever deleted from the backup,
#   so a photo removed on the booth by mistake is still in the backup. Running it every night only copies what is new or changed.
# - App data: settings, events, rounds, upload history and saved templates (*.json) and fonts go to <destination>/data/<date-time>, one folder per run.
# - NOT copied on purpose: license-*.json (tied to this Mac and secret) and guest-exit-pin.json. On a new Mac, activate the licence again.
#
# Usage:   bash scripts/backup-booth-data.sh /Volumes/KOKO-backup [data-folder] [runs-to-keep]
#   data-folder   default: ~/Library/Application Support/KOKO Studio
#   runs-to-keep  how many dated data folders to keep (default 30). Photos are never pruned.
set -euo pipefail

DEST="${1:-}"
DATA_DIR="${2:-$HOME/Library/Application Support/KOKO Studio}"
KEEP_RUNS="${3:-30}"
fail() { echo "Backup FAILED: $*" >&2; exit 1; }
[ -n "$DEST" ] || fail "give the backup folder, e.g. bash scripts/backup-booth-data.sh /Volumes/KOKO-backup"
[ -d "$DATA_DIR" ] || fail "app data folder not found: $DATA_DIR"
case "$KEEP_RUNS" in ''|*[!0-9]*) fail "runs-to-keep must be a number" ;; esac

# Which photo folder does the app use? ({"version":1,"root":"..."})
PHOTO_ROOT=""
if [ -f "$DATA_DIR/photo-storage.json" ]; then PHOTO_ROOT="$(plutil -extract root raw -o - "$DATA_DIR/photo-storage.json" 2>/dev/null || true)"; fi
if [ -z "$PHOTO_ROOT" ] || [ ! -d "$PHOTO_ROOT" ]; then echo "Warning: no photo folder is configured (or it is missing): only app data will be backed up." >&2; PHOTO_ROOT=""; fi

# A backup into the folder being backed up would copy itself forever.
mkdir -p "$DEST"
DEST_FULL="$(cd "$DEST" && pwd -P)"
for SRC in "$DATA_DIR" "$PHOTO_ROOT"; do
  [ -n "$SRC" ] || continue
  SRC_FULL="$(cd "$SRC" && pwd -P)"
  case "$DEST_FULL/" in "$SRC_FULL"/*) fail "the backup folder must not be inside $SRC" ;; esac
done

# 1. App data: only what the app writes, so tokens and caches are never swept up by accident.
STAMP="$(date +%Y-%m-%d_%H%M%S)"
DATA_TARGET="$DEST_FULL/data/$STAMP"
mkdir -p "$DATA_TARGET"
COPIED=0
for FILE in "$DATA_DIR"/*.json; do
  [ -f "$FILE" ] || continue
  case "$(basename "$FILE")" in license-device.json|license-entitlement.json|license-last-observed.json|guest-exit-pin.json) continue ;; esac
  cp -p "$FILE" "$DATA_TARGET/"; COPIED=$((COPIED + 1))
done
if [ -d "$DATA_DIR/fonts" ]; then cp -Rp "$DATA_DIR/fonts" "$DATA_TARGET/"; fi

# 2. Photos and videos: additive copy (a file is copied when it is new, a different size or newer; nothing is deleted), then verified.
PHOTO_COUNT=0
if [ -n "$PHOTO_ROOT" ]; then
  PHOTO_TARGET="$DEST_FULL/photos"
  MISSING=0
  while IFS= read -r -d '' FILE; do
    REL="${FILE#"$PHOTO_ROOT"/}"
    COPY="$PHOTO_TARGET/$REL"
    if [ ! -f "$COPY" ] || [ "$(stat -f %z "$FILE")" != "$(stat -f %z "$COPY")" ] || [ "$FILE" -nt "$COPY" ]; then
      mkdir -p "$(dirname "$COPY")"
      cp -p "$FILE" "$COPY" || true
    fi
    PHOTO_COUNT=$((PHOTO_COUNT + 1))
    if [ ! -f "$COPY" ] || [ "$(stat -f %z "$FILE")" != "$(stat -f %z "$COPY")" ]; then MISSING=$((MISSING + 1)); fi
  done < <(find "$PHOTO_ROOT" -type f -print0)
  [ "$MISSING" -eq 0 ] || fail "$MISSING of $PHOTO_COUNT files are missing or different in the backup."
fi

# 3. Keep the newest N dated data folders (names sort by date).
ls -1 "$DEST_FULL/data" | sort -r | tail -n +"$((KEEP_RUNS + 1))" | while IFS= read -r OLD; do
  [ -n "$OLD" ] && rm -rf "$DEST_FULL/data/$OLD"
done

# The report marks a finished run; restore-booth-data.sh refuses runs without it.
printf '{\n  "finishedAt": "%s",\n  "dataFiles": %d,\n  "photoFiles": %d\n}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$COPIED" "$PHOTO_COUNT" > "$DATA_TARGET/backup-report.json"
echo "Backup OK: $COPIED data files, $PHOTO_COUNT photo/video files verified -> $DEST_FULL"
