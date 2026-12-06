// Layout library (UI plan U5): occasion categories, stars, ordering, copy names and "recent" for the saved print
// layouts (templates). Pure logic, tested in tests/layout-library.test.cjs; the page lives in renderer/templates.tsx.

export const LAYOUT_CATEGORIES = [
  { id: 'wedding', th: 'งานแต่ง', en: 'Wedding' },
  { id: 'birthday', th: 'วันเกิด', en: 'Birthday' },
  { id: 'corporate', th: 'องค์กร', en: 'Corporate' },
  { id: 'party', th: 'ปาร์ตี้', en: 'Party' },
  { id: 'family', th: 'ครอบครัว', en: 'Family' },
  { id: 'graduation', th: 'รับปริญญา', en: 'Graduation' },
  { id: 'general', th: 'ทั่วไป', en: 'General' }
] as const;
export type LayoutCategory = typeof LAYOUT_CATEGORIES[number]['id'];
export const isLayoutCategory = (value: unknown): value is LayoutCategory => LAYOUT_CATEGORIES.some(item => item.id === value);

/** Which occasion each ready-made preset belongs to (ids from renderer/template-presets.ts). */
const PRESET_CATEGORY: Record<string, LayoutCategory> = {
  'strip-wedding': 'wedding', wedding: 'wedding', 'strip-birthday': 'birthday', birthday: 'birthday', corporate: 'corporate',
  party: 'party', 'strip-4': 'party', 'square-social': 'party', 'story-3': 'party', baby: 'family', 'landscape-group': 'family', graduation: 'graduation'
};
export const presetCategory = (presetId: string): LayoutCategory => PRESET_CATEGORY[presetId] ?? 'general';

/** The library fields a saved layout may carry (all optional, so layouts saved before U5 still load). */
export type LibraryFields = { id: string; name: string; category?: string; starred?: boolean; updatedAt?: string; usedAt?: string };
export const categoryOf = (item: LibraryFields): LayoutCategory => (isLayoutCategory(item.category) ? item.category : 'general');

export type LibraryFilter = { category: LayoutCategory | 'all' | 'starred'; query: string };
/** Filtered library: starred first, then the most recently changed or used. */
export function filterLibrary<T extends LibraryFields>(items: readonly T[], filter: LibraryFilter): T[] {
  const query = filter.query.trim().toLowerCase();
  const recent = (item: T) => Math.max(Date.parse(item.updatedAt ?? '') || 0, Date.parse(item.usedAt ?? '') || 0);
  return items
    .filter(item => filter.category === 'all' || (filter.category === 'starred' ? item.starred === true : categoryOf(item) === filter.category))
    .filter(item => !query || item.name.toLowerCase().includes(query))
    .slice()
    .sort((a, b) => Number(b.starred === true) - Number(a.starred === true) || recent(b) - recent(a) || a.name.localeCompare(b.name));
}

/** How many layouts each chip would show (for the counts beside the category names). */
export function categoryCounts(items: readonly LibraryFields[]): Record<string, number> {
  const counts: Record<string, number> = { all: items.length, starred: items.filter(item => item.starred === true).length };
  for (const item of items) counts[categoryOf(item)] = (counts[categoryOf(item)] ?? 0) + 1;
  return counts;
}

/** "Name (สำเนา)", then "Name (สำเนา 2)" … never a name already in the library; capped to the 60-character name limit. */
export function copyName(name: string, taken: readonly string[], th: boolean): string {
  const word = th ? 'สำเนา' : 'copy';
  const base = name.replace(new RegExp(`\\s*\\(${word}(?: \\d+)?\\)$`), '').trim() || (th ? 'เลย์เอาต์' : 'Layout');
  const names = new Set(taken);
  for (let n = 1; n < 1000; n++) {
    const suffix = n === 1 ? ` (${word})` : ` (${word} ${n})`;
    const candidate = base.slice(0, 60 - suffix.length) + suffix;
    if (!names.has(candidate)) return candidate;
  }
  return `${base.slice(0, 50)} (${Date.now() % 100000})`;
}

/** Layouts used or changed most recently, newest first (for the "Recent" tab of the add dialog). */
export function recentLayouts<T extends LibraryFields>(items: readonly T[], limit = 8): T[] {
  const time = (item: T) => Math.max(Date.parse(item.updatedAt ?? '') || 0, Date.parse(item.usedAt ?? '') || 0);
  return items.filter(item => time(item) > 0).slice().sort((a, b) => time(b) - time(a)).slice(0, limit);
}

/** A display name from an imported file name: extension, dashes and underscores go. */
export function nameFromFile(fileName: string, fallback: string): string {
  const name = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (name || fallback).slice(0, 60);
}
