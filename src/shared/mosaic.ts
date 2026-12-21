// Photo mosaic wall: guest photos fill a grid that, from a distance, shows one big picture (the couple, a logo).
// Each photo goes to the empty cell whose colour in the big picture is closest to the photo's own colour, and is
// tinted toward that cell, so the picture appears as the event goes on. Pure logic here (tested in tests/mosaic.test.cjs);
// drawing is in renderer/mosaic-view.tsx, settings and photo reading in the main process.

export type MosaicSize = 'S' | 'M' | 'L' | 'XL';
/** Grid per size: columns x rows (landscape screens; a portrait picture swaps them). */
export const MOSAIC_GRIDS: Record<MosaicSize, { cols: number; rows: number }> = { S: { cols: 12, rows: 8 }, M: { cols: 18, rows: 12 }, L: { cols: 24, rows: 16 }, XL: { cols: 30, rows: 20 } };
export const MOSAIC_SIZES: readonly MosaicSize[] = ['S', 'M', 'L', 'XL'];
export const MOSAIC_BLEND_MIN = 20, MOSAIC_BLEND_MAX = 80;
/** Big picture as a JPEG data URL, at most this long, so the settings file stays small. */
export const MAX_MOSAIC_TARGET_CHARS = 1_500_000;

/** Per event. blend = how strongly each photo is tinted toward the big picture (%). */
export type MosaicSettings = { enabled: boolean; size: MosaicSize; blend: number; target: string | null };
export const DEFAULT_MOSAIC: MosaicSettings = { enabled: false, size: 'M', blend: 60, target: null };

export function normalizeMosaicSettings(value: unknown): MosaicSettings {
  const item = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const target = typeof item.target === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(item.target) && item.target.length <= MAX_MOSAIC_TARGET_CHARS ? item.target : null;
  const blend = typeof item.blend === 'number' && Number.isFinite(item.blend) ? Math.round(Math.min(MOSAIC_BLEND_MAX, Math.max(MOSAIC_BLEND_MIN, item.blend))) : DEFAULT_MOSAIC.blend;
  return { enabled: item.enabled === true && target !== null, size: MOSAIC_SIZES.includes(item.size as MosaicSize) ? item.size as MosaicSize : DEFAULT_MOSAIC.size, blend, target };
}

/** Columns and rows for a big picture of this shape. */
export function mosaicGrid(size: MosaicSize, targetWidth: number, targetHeight: number) {
  const grid = MOSAIC_GRIDS[size];
  return targetHeight > targetWidth ? { cols: grid.rows, rows: grid.cols } : grid;
}

export type Rgb = [number, number, number];

/** Average colour of RGBA pixels (fully see-through pixels are skipped). */
export function averageColour(rgba: ArrayLike<number>): Rgb {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) { if (rgba[i + 3] === 0) continue; r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; n++; }
  return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0];
}

/** Average colour of every cell of the big picture (RGBA pixels, row by row), cells listed row by row. */
export function cellColours(rgba: ArrayLike<number>, width: number, height: number, cols: number, rows: number): Rgb[] {
  const sums = Array.from({ length: cols * rows }, () => [0, 0, 0, 0]);
  for (let y = 0; y < height; y++) {
    const row = Math.min(rows - 1, Math.floor(y * rows / height));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, cell = sums[row * cols + Math.min(cols - 1, Math.floor(x * cols / width))];
      cell[0] += rgba[i]; cell[1] += rgba[i + 1]; cell[2] += rgba[i + 2]; cell[3]++;
    }
  }
  return sums.map(([r, g, b, n]) => (n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0]) as Rgb);
}

/** How different two colours look (weighted RGB distance, close enough to the eye for this). */
export function colourDistance(a: Rgb, b: Rgb): number {
  const mean = (a[0] + b[0]) / 2, dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return Math.sqrt((2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db);
}

/**
 * Which photo sits in which cell: photos in the order they were taken, each to the closest-coloured empty cell
 * (ties: the lowest cell number). The same photos always give the same wall, so nothing has to be stored.
 * Returns the photo index for every cell (-1 = still empty); photos after the wall is full are not placed.
 */
export function assignMosaic(cells: readonly Rgb[], photos: readonly Rgb[]): number[] {
  const placed = new Array<number>(cells.length).fill(-1);
  let free = cells.length;
  for (let p = 0; p < photos.length && free > 0; p++) {
    let best = -1, bestDistance = Infinity;
    for (let c = 0; c < cells.length; c++) {
      if (placed[c] !== -1) continue;
      const distance = colourDistance(cells[c], photos[p]);
      if (distance < bestDistance) { best = c; bestDistance = distance; }
    }
    placed[best] = p; free--;
  }
  return placed;
}

type SessionLike = { eventId: string | null; status: string; photoIds: string[]; createdAt: string };
/** Single photos (not framed pictures) of the event's finished rounds, oldest first: the order they join the wall. */
export function pickMosaicPhotoIds(sessions: readonly SessionLike[], eventId: string | null, limit: number): string[] {
  return sessions.filter(session => session.status === 'confirmed' && session.eventId === eventId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .flatMap(session => session.photoIds).slice(0, limit);
}
