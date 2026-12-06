/**
 * Settings that belong to an event, not to the computer (like dslrBooth/LumaBooth event profiles).
 * They stay in their usual localStorage keys, so every page keeps reading them as before; when the active event
 * changes, the values of the event being left are put aside and those of the event being opened are put back.
 * An event that has never been opened starts from the settings in use (the last event's), not from blanks.
 */
export const EVENT_SCOPED_KEYS = [
  'koko.guest-template.v1',
  'koko.guest-extra-shots.v1',
  'koko.guest-pick-frame.v1',
  'koko.guest-form.v1',
  'koko.print-limits.v1',
  'koko.attract.v1',
  'koko.auto-mode.v1',
  'koko.account-countdown.v1',
  'koko.guest-email.v1',
  'koko.voice.v1',
  'koko.guestbook.v1',
  'koko.guest-decorate.v1',
  'koko.guest-screen.v1'
] as const;
export const PROFILES_KEY = 'koko.event-profiles.v1';
/** Which event the values in the live keys belong to ('' = no event). */
export const CURRENT_PROFILE_KEY = 'koko.event-profile-current.v1';
const MAX_PROFILES = 200;

type KeyValues = Record<string, string | null>;
export type StorageLike = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

function readProfiles(storage: StorageLike): Record<string, KeyValues> {
  try {
    const value = JSON.parse(storage.getItem(PROFILES_KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

/** Puts the active event's settings in place. Returns true when anything was swapped. */
export function applyEventProfile(storage: StorageLike, activeEventId: string | null): boolean {
  const next = activeEventId ?? '';
  const current = storage.getItem(CURRENT_PROFILE_KEY);
  if (current === null) { storage.setItem(CURRENT_PROFILE_KEY, next); return false; }
  if (current === next) return false;
  const profiles = readProfiles(storage);
  const snapshot: KeyValues = {};
  for (const key of EVENT_SCOPED_KEYS) snapshot[key] = storage.getItem(key);
  delete profiles[current];
  profiles[current] = snapshot;
  const saved = profiles[next];
  if (saved && typeof saved === 'object') {
    for (const key of EVENT_SCOPED_KEYS) {
      const value = saved[key];
      if (typeof value === 'string') storage.setItem(key, value);
      else storage.removeItem(key);
    }
  }
  // Oldest profiles go first once there are too many (insertion order = last time each was left).
  const ids = Object.keys(profiles);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_PROFILES))) delete profiles[id];
  storage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  storage.setItem(CURRENT_PROFILE_KEY, next);
  return true;
}

/** Forgets a deleted event's settings. */
export function forgetEventProfile(storage: StorageLike, eventId: string) {
  const profiles = readProfiles(storage);
  if (!(eventId in profiles)) return;
  delete profiles[eventId];
  storage.setItem(PROFILES_KEY, JSON.stringify(profiles));
}
