import { lutFromBase64, lutToBase64, parseCube, type Lut } from '../shared/lut';

/** The owner's imported .cube looks, kept on this computer (localStorage). A template refers to one as filter "lut:<id>". */
export type StoredLut = { id: string; name: string; size: number; data: string };
const KEY = 'koko.luts.v1';
export const MAX_LUTS = 12;
const cache = new Map<string, Lut>();

export function listLuts(): StoredLut[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && Number.isInteger(item.size) && typeof item.data === 'string') : [];
  } catch { return []; }
}

export async function importLut(file: File): Promise<StoredLut> {
  if (file.size > 12 * 1024 * 1024) throw new Error('The LUT file is too big.');
  const lut = parseCube(await file.text());
  const list = listLuts();
  if (list.length >= MAX_LUTS) throw new Error(`Up to ${MAX_LUTS} LUTs; remove one first.`);
  const item: StoredLut = { id: crypto.randomUUID().slice(0, 8), name: file.name.replace(/\.cube$/i, '').slice(0, 40) || 'LUT', size: lut.size, data: lutToBase64(lut) };
  localStorage.setItem(KEY, JSON.stringify([...list, item]));
  cache.set(item.id, lut);
  return item;
}

export function removeLut(id: string) { localStorage.setItem(KEY, JSON.stringify(listLuts().filter(item => item.id !== id))); cache.delete(id); }

/** The LUT for a template filter value ("lut:<id>"), or null. */
export function lutForFilter(filter: unknown): Lut | null {
  if (typeof filter !== 'string' || !filter.startsWith('lut:')) return null;
  const id = filter.slice(4);
  const hit = cache.get(id); if (hit) return hit;
  const stored = listLuts().find(item => item.id === id); if (!stored) return null;
  try { const lut = lutFromBase64(stored.size, stored.data); cache.set(id, lut); return lut; } catch { return null; }
}
