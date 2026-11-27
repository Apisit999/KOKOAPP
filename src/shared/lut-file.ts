// The owner's .cube looks as kept in the app data folder (luts.json). Pure validation; the main process reads and writes the file.
import { MAX_LUT_SIZE } from './lut.ts';

export type StoredLut = { id: string; name: string; size: number; data: string };
export const MAX_STORED_LUTS = 12;

/** Throws on anything that is not a well-formed stored LUT. */
export function validateStoredLut(value: unknown): StoredLut {
  const item = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  if (typeof item.id !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(item.id)) throw new Error('Invalid LUT id');
  if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 40) throw new Error('Invalid LUT name');
  if (!Number.isInteger(item.size) || (item.size as number) < 2 || (item.size as number) > MAX_LUT_SIZE) throw new Error('Invalid LUT size');
  const bytes = (item.size as number) ** 3 * 3;
  if (typeof item.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.data) || item.data.length !== Math.ceil(bytes / 3) * 4) throw new Error('Invalid LUT data');
  return { id: item.id, name: item.name.trim(), size: item.size as number, data: item.data };
}

/** Reads the luts.json content; damaged entries are skipped, never thrown. */
export function parseLutFile(text: string): StoredLut[] {
  try {
    const value = JSON.parse(text);
    const list = Array.isArray(value?.luts) ? value.luts : [];
    const out: StoredLut[] = [];
    for (const item of list) { try { const lut = validateStoredLut(item); if (!out.some(x => x.id === lut.id)) out.push(lut); } catch { /* skip */ } }
    return out.slice(0, MAX_STORED_LUTS);
  } catch { return []; }
}
