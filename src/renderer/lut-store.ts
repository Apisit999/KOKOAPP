import { lutFromBase64, lutToBase64, parseCube, type Lut } from '../shared/lut';
import { MAX_STORED_LUTS, type StoredLut } from '../shared/lut-file';

/**
 * The owner's imported .cube looks. They live in the app data folder (luts.json, through the main process); this module
 * keeps a copy in memory so composing a picture can use them without waiting. A template refers to one as "lut:<id>".
 */
export type { StoredLut };
export const MAX_LUTS = MAX_STORED_LUTS;
const OLD_KEY = 'koko.luts.v1';
let luts: StoredLut[] = [];
const cache = new Map<string, Lut>();

/** Loads the looks from the file, and moves any looks still kept in page storage (older versions) into the file. */
export async function loadLuts() {
  luts = await window.koko.listLuts();
  try {
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? '[]');
    if (Array.isArray(old) && old.length) {
      for (const item of old) { if (!luts.some(x => x.id === item?.id)) { try { await window.koko.saveLut(item); } catch { /* damaged or over the limit: skipped */ } } }
      luts = await window.koko.listLuts();
      localStorage.removeItem(OLD_KEY);
    }
  } catch { /* page storage unreadable: nothing to move */ }
  return luts;
}

export const listLuts = (): StoredLut[] => luts;

export async function importLut(file: File): Promise<StoredLut> {
  if (file.size > 12 * 1024 * 1024) throw new Error('The LUT file is too big.');
  const lut = parseCube(await file.text());
  if (luts.length >= MAX_LUTS) throw new Error(`Up to ${MAX_LUTS} LUTs; remove one first.`);
  const item: StoredLut = { id: crypto.randomUUID().slice(0, 8), name: file.name.replace(/\.cube$/i, '').trim().slice(0, 40) || 'LUT', size: lut.size, data: lutToBase64(lut) };
  await window.koko.saveLut(item);
  luts = [...luts, item]; cache.set(item.id, lut);
  return item;
}

export async function removeLut(id: string) { await window.koko.removeLut(id); luts = luts.filter(item => item.id !== id); cache.delete(id); }

/** The LUT for a template filter value ("lut:<id>"), or null. */
export function lutForFilter(filter: unknown): Lut | null {
  if (typeof filter !== 'string' || !filter.startsWith('lut:')) return null;
  const id = filter.slice(4);
  const hit = cache.get(id); if (hit) return hit;
  const stored = luts.find(item => item.id === id); if (!stored) return null;
  try { const lut = lutFromBase64(stored.size, stored.data); cache.set(id, lut); return lut; } catch { return null; }
}
