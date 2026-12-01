#!/bin/bash
# Smoke test for the Mac backup and restore scripts (run by the macOS CI job; uses BSD stat and plutil, so Mac only).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(cd "${TMPDIR:-/tmp}" && pwd -P)/koko-backup-smoke-$$"
trap 'rm -rf "$WORK"' EXIT
check() { if ! eval "$1"; then echo "FAIL: $2" >&2; exit 1; fi; }

DATA="$WORK/app data"; PHOTOS="$WORK/booth photos"; DEST="$WORK/backup drive"
mkdir -p "$DATA/fonts" "$PHOTOS/photos/event 1" "$PHOTOS/videos"
printf '{"version":1,"root":"%s"}' "$PHOTOS" > "$DATA/photo-storage.json"
echo '{"language":"th"}' > "$DATA/settings.json"
echo '{"secret":true}' > "$DATA/license-entitlement.json"
echo '{"pin":"1234"}' > "$DATA/guest-exit-pin.json"
echo font > "$DATA/fonts/a.ttf"
echo one > "$PHOTOS/photos/event 1/a b.jpg"; echo two > "$PHOTOS/videos/c.mp4"

bash "$HERE/scripts/backup-booth-data.sh" "$DEST" "$DATA" 2
RUN1="$(ls -1 "$DEST/data" | sort -r | head -n 1)"
check '[ -f "$DEST/data/$RUN1/settings.json" ] && [ -f "$DEST/data/$RUN1/fonts/a.ttf" ] && [ -f "$DEST/data/$RUN1/backup-report.json" ]' "app data copied"
check '[ ! -e "$DEST/data/$RUN1/license-entitlement.json" ] && [ ! -e "$DEST/data/$RUN1/guest-exit-pin.json" ]' "licence and PIN never copied"
check '[ "$(cat "$DEST/photos/photos/event 1/a b.jpg")" = one ] && [ -f "$DEST/photos/videos/c.mp4" ]' "photos copied"

# Additive: a photo deleted on the booth stays in the backup; old runs beyond the limit are pruned.
rm "$PHOTOS/videos/c.mp4"; echo three > "$PHOTOS/photos/d.jpg"
sleep 1; bash "$HERE/scripts/backup-booth-data.sh" "$DEST" "$DATA" 2
sleep 1; bash "$HERE/scripts/backup-booth-data.sh" "$DEST" "$DATA" 2
check '[ -f "$DEST/photos/videos/c.mp4" ] && [ -f "$DEST/photos/photos/d.jpg" ]' "backup is additive"
check '[ "$(ls -1 "$DEST/data" | wc -l | tr -d " ")" = 2 ]' "keeps only 2 runs"

# Refuses a backup inside the photo folder.
if bash "$HERE/scripts/backup-booth-data.sh" "$PHOTOS/backup" "$DATA" 2>/dev/null; then echo "FAIL: backup inside the photo folder was allowed" >&2; exit 1; fi

# Restore to a new Mac: dry run changes nothing, --apply restores data and photos and points the app at the new photo folder.
NEW_DATA="$WORK/new app data"; NEW_PHOTOS="$WORK/new \"photos\""
bash "$HERE/scripts/restore-booth-data.sh" "$DEST" --data-dir "$NEW_DATA" --photo-root "$NEW_PHOTOS"
check '[ ! -e "$NEW_DATA" ]' "dry run writes nothing"
mkdir -p "$NEW_DATA"; echo '{"language":"en"}' > "$NEW_DATA/settings.json"
bash "$HERE/scripts/restore-booth-data.sh" "$DEST" --data-dir "$NEW_DATA" --photo-root "$NEW_PHOTOS" --apply
check '[ "$(cat "$NEW_DATA/settings.json")" = "{\"language\":\"th\"}" ]' "settings restored"
check 'ls "$NEW_DATA"/before-restore-*/settings.json >/dev/null' "overwritten settings kept"
check '[ -f "$NEW_PHOTOS/photos/event 1/a b.jpg" ] && [ -f "$NEW_PHOTOS/videos/c.mp4" ]' "photos restored"
check '[ "$(plutil -extract root raw -o - "$NEW_DATA/photo-storage.json")" = "$NEW_PHOTOS" ]' "app points at the new photo folder"
check '[ ! -e "$NEW_DATA/license-entitlement.json" ]' "licence not restored"
echo "Mac backup smoke test OK"
