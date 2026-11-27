// 3D colour LUTs (.cube files, as exported by Lightroom, Photoshop, Premiere, DaVinci Resolve) for photo looks.
// Pure functions: parse a .cube text, shrink it to at most 33 points per side, and map RGBA pixels through it.

export type Lut = { size: number; /** size^3 entries, RGB 0..255, red fastest (the .cube order). */ data: Uint8Array };
export const MAX_LUT_SIZE = 33;

/** Reads a 3D .cube file. Throws a short English reason on anything it cannot use. */
export function parseCube(text: string): Lut {
  let size = 0; let min = [0, 0, 0]; let max = [1, 1, 1]; const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'LUT_3D_SIZE') { size = Number(parts[1]); continue; }
    if (key === 'LUT_1D_SIZE') throw new Error('1D LUTs are not supported; export a 3D .cube');
    if (key === 'DOMAIN_MIN') { min = parts.slice(1, 4).map(Number); continue; }
    if (key === 'DOMAIN_MAX') { max = parts.slice(1, 4).map(Number); continue; }
    if (/^[A-Z_]+$/.test(key)) continue; // TITLE and other keywords
    if (parts.length < 3) continue;
    values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
  }
  if (!Number.isInteger(size) || size < 2 || size > 256) throw new Error('Missing or invalid LUT_3D_SIZE');
  if (values.length !== size * size * size * 3) throw new Error(`Expected ${size ** 3} colour rows, found ${values.length / 3}`);
  if (values.some(v => !Number.isFinite(v))) throw new Error('The LUT has values that are not numbers');
  const data = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const c = i % 3; const span = (max[c] - min[c]) || 1;
    data[i] = Math.max(0, Math.min(255, Math.round(((values[i] - min[c]) / span) * 255)));
  }
  return shrinkLut({ size, data });
}

/** Samples a LUT at a point given as 0..1 per channel (trilinear). */
function sample(lut: Lut, r: number, g: number, b: number, out: number[]) {
  const n = lut.size - 1;
  const x = r * n, y = g * n, z = b * n;
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const x1 = Math.min(x0 + 1, n), y1 = Math.min(y0 + 1, n), z1 = Math.min(z0 + 1, n);
  const fx = x - x0, fy = y - y0, fz = z - z0;
  const s = lut.size, d = lut.data;
  for (let c = 0; c < 3; c++) {
    const at = (xi: number, yi: number, zi: number) => d[(xi + yi * s + zi * s * s) * 3 + c];
    const c00 = at(x0, y0, z0) + (at(x1, y0, z0) - at(x0, y0, z0)) * fx;
    const c10 = at(x0, y1, z0) + (at(x1, y1, z0) - at(x0, y1, z0)) * fx;
    const c01 = at(x0, y0, z1) + (at(x1, y0, z1) - at(x0, y0, z1)) * fx;
    const c11 = at(x0, y1, z1) + (at(x1, y1, z1) - at(x0, y1, z1)) * fx;
    const c0 = c00 + (c10 - c00) * fy, c1 = c01 + (c11 - c01) * fy;
    out[c] = c0 + (c1 - c0) * fz;
  }
}

/** Big LUTs (65 points) are resampled to 33, which looks the same on photos and keeps storage small. */
export function shrinkLut(lut: Lut): Lut {
  if (lut.size <= MAX_LUT_SIZE) return lut;
  const size = MAX_LUT_SIZE; const data = new Uint8Array(size ** 3 * 3); const out = [0, 0, 0];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    sample(lut, r / (size - 1), g / (size - 1), b / (size - 1), out);
    const i = (r + g * size + b * size * size) * 3; data[i] = Math.round(out[0]); data[i + 1] = Math.round(out[1]); data[i + 2] = Math.round(out[2]);
  }
  return { size, data };
}

/** Maps RGBA pixels through the LUT in place. `amount` 0..1 blends with the original (1 = full look). Alpha is untouched. */
export function applyLut(rgba: Uint8ClampedArray, lut: Lut, amount = 1) {
  const out = [0, 0, 0]; const k = Math.max(0, Math.min(1, amount));
  for (let i = 0; i < rgba.length; i += 4) {
    sample(lut, rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255, out);
    rgba[i] = rgba[i] + (out[0] - rgba[i]) * k; rgba[i + 1] = rgba[i + 1] + (out[1] - rgba[i + 1]) * k; rgba[i + 2] = rgba[i + 2] + (out[2] - rgba[i + 2]) * k;
  }
}

/** Compact storage form (base64 of the bytes). */
export function lutToBase64(lut: Lut) { let s = ''; for (let i = 0; i < lut.data.length; i += 0x8000) s += String.fromCharCode(...lut.data.subarray(i, i + 0x8000)); return btoa(s); }
export function lutFromBase64(size: number, base64: string): Lut {
  const raw = atob(base64); const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  if (!Number.isInteger(size) || size < 2 || size > MAX_LUT_SIZE || data.length !== size ** 3 * 3) throw new Error('Stored LUT is damaged');
  return { size, data };
}
