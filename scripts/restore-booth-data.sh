#!/bin/bash
# Mac version of restore-booth-data.ps1: restores a booth's app data and photos from a folder made by backup-booth-data.sh
# (new Mac, or after a disk failure).
#
# Without --apply it only SHOWS what would happen (dry run). With --apply:
# - App data (settings, events, rounds, templates, fonts) from <backup>/data/<run> is copied into the app data folder.
#   Files that would be overwritten are first saved to <data-folder>/before-restore-<date-time>, so a wrong restore can be undone.
# - Photos and videos from <backup>/photos are copied ADDITIVELY into the photo folder: nothing is deleted, newer files are never replaced by older ones.
# - Never restored (never backed up): license-*.json and guest-exit-pin.json. Activate the licence again and set a new guest exit PIN.
# - Quit KOKO Studio first; the script refuses to run while it is open.
#
# Usage:   bash scripts/restore-booth-data.sh /Volumes/KOKO-backup [--run 2026-11-21_020000] [--photo-root /path/to/photos] [--data-dir DIR] [--apply]
set -euo pipefail

fail() { echo "Restore FAILED: $*" >&2; exit 1; }
BACKUP="${1:-}"; [ -n "$BACKUP" ] || fail "give the backup folder, e.g. bash scripts/restore-booth-data.sh /Volumes/KOKO-backup"
shift
RUN=""; PHOTO_ROOT=""; APPLY=0; DATA_DIR="$HOME/Library/Application Support/KOKO Studio"
while [ $# -gt 0 ]; do
  case "$1" in
    --run) RUN="${2:-}"; shift 2 ;;
    --photo-root) PHOTO_ROOT="${2:-}"; shift 2 ;;
    --data-dir) DATA_DIR="${2:-}"; shift 2 ;;
    --apply) APPLY=1; shift ;;
    *) fail "unknown option: $1" ;;
  esac
done

DATA_ROOT="$BACKUP/data"
[ -d "$DATA_ROOT" ] || fail "not a backup folder (no 'data' inside): $BACKUP"
if [ -z "$RUN" ]; then RUN="$(ls -1 "$DATA_ROOT" | sort -r | head -n 1)"; fi
SOURCE="$DATA_ROOT/$RUN"
[ -n "$RUN" ] && [ -d "$SOURCE" ] || fail "run '$RUN' not found. Available: $(ls -1 "$DATA_ROOT" | sort -r | head -n 10 | tr '\n' ' ')"
[ -f "$SOURCE/backup-report.json" ] || fail "$RUN has no backup-report.json: that backup did not finish. Pick another with --run."

if [ "$APPLY" -eq 1 ] && pgrep -if "KOKO Studio.app/Contents/MacOS" >/dev/null; then fail "quit KOKO Studio first."; fi

FILES=()
for FILE in "$SOURCE"/*.json; do
  [ -f "$FILE" ] || continue
  case "$(basename "$FILE")" in license-device.json|license-entitlement.json|license-last-observed.json|guest-exit-pin.json|backup-report.json) continue ;; esac
  FILES+=("$FILE")
done

# Where do the photos go?
PHOTO_TARGET="$PHOTO_ROOT"
if [ -z "$PHOTO_TARGET" ] && [ -f "$SOURCE/photo-storage.json" ]; then PHOTO_TARGET="$(plutil -extract root raw -o - "$SOURCE/photo-storage.json" 2>/dev/null || true)"; fi
PHOTO_SOURCE="$BACKUP/photos"
PHOTO_COUNT=0
if [ -d "$PHOTO_SOURCE" ]; then PHOTO_COUNT="$(find "$PHOTO_SOURCE" -type f | wc -l | tr -d ' ')"; fi

echo "Backup run : $RUN"
echo "App data   : ${#FILES[@]} file(s) -> $DATA_DIR"
echo "Photos     : $PHOTO_COUNT file(s) -> ${PHOTO_TARGET:-(no photo folder known; pass --photo-root)}"
if [ "$APPLY" -ne 1 ]; then echo "Dry run only. Add --apply to restore."; exit 0; fi

mkdir -p "$DATA_DIR"
SAFETY="$DATA_DIR/before-restore-$(date +%Y-%m-%d_%H%M%S)"
for FILE in ${FILES[@]+"${FILES[@]}"}; do
  NAME="$(basename "$FILE")"
  if [ -f "$DATA_DIR/$NAME" ]; then mkdir -p "$SAFETY"; cp -p "$DATA_DIR/$NAME" "$SAFETY/"; fi
  cp -p "$FILE" "$DATA_DIR/$NAME"
done
if [ -d "$SOURCE/fonts" ]; then cp -Rp "$SOURCE/fonts" "$DATA_DIR/"; fi

if [ -n "$PHOTO_TARGET" ] && [ "$PHOTO_COUNT" -gt 0 ]; then
  mkdir -p "$PHOTO_TARGET/photos" "$PHOTO_TARGET/videos"   # the app expects <root>/photos and <root>/videos
  MISSING=0
  while IFS= read -r -d '' FILE; do
    COPY="$PHOTO_TARGET/${FILE#"$PHOTO_SOURCE"/}"
    # Never replace a newer file with an older one; nothing is deleted.
    if [ ! -f "$COPY" ] || [ "$FILE" -nt "$COPY" ]; then mkdir -p "$(dirname "$COPY")"; cp -p "$FILE" "$COPY" || true; fi
    [ -f "$COPY" ] || MISSING=$((MISSING + 1))
  done < <(find "$PHOTO_SOURCE" -type f -print0)
  [ "$MISSING" -eq 0 ] || fail "$MISSING photo file(s) are missing after the restore."
  if [ -n "$PHOTO_ROOT" ]; then
    # The disk name may differ from the backed-up setting: point the app at the folder that now holds the photos.
    ESCAPED="$(printf '%s' "$PHOTO_ROOT" | sed 's/\\/\\\\/g; s/"/\\"/g')"
    printf '{"version":1,"root":"%s"}' "$ESCAPED" > "$DATA_DIR/photo-storage.json"
  fi
fi
echo "Restore OK: ${#FILES[@]} data file(s), $PHOTO_COUNT photo/video file(s). Open KOKO Studio and activate the licence if this is a new Mac."
if [ -d "$SAFETY" ]; then echo "Previous files kept in $SAFETY"; fi
