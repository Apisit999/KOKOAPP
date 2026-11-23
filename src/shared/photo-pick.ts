// Guests shoot a few extra photos and choose which ones go into the frame (see camera-panel.tsx, guest-photo-picker.tsx).
/** A round never holds more than this many photos (authorisation and session store use the same limit). */
export const MAX_ROUND_PHOTOS = 6;
export const MAX_EXTRA_SHOTS = 2;

/** How many photos to take for a template of `slots` photo boxes with `extra` spare shots (never above the round limit). */
export function shotsForRound(slots: number, extra: number): number {
  const spare = Number.isInteger(extra) ? Math.min(MAX_EXTRA_SHOTS, Math.max(0, extra)) : 0;
  return Math.min(MAX_ROUND_PHOTOS, Math.max(1, slots) + spare);
}

/** Tap on a photo: adds it (keeping tap order = slot order), or removes it if already chosen. At the limit a new tap is ignored, except when only one is needed (then it swaps). */
export function togglePick(selected: readonly string[], id: string, need: number): string[] {
  if (selected.includes(id)) return selected.filter(item => item !== id);
  if (need === 1) return [id];
  if (selected.length >= need) return [...selected];
  return [...selected, id];
}

/** The photos used when the guest does not choose in time: the first ones taken. */
export function defaultPick(ids: readonly string[], need: number): string[] {
  return ids.slice(0, need);
}
