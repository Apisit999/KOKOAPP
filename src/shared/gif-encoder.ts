// Animated GIF encoder (GIF89a): one shared palette (median cut) for all frames, LZW compression, infinite loop.
// Pure code with no browser or Node APIs, so it is unit-tested. Frames are RGBA pixel arrays of equal size.

export type GifFrame = { rgba: Uint8ClampedArray | Uint8Array };

const MAX_PIXELS = 1_000_000;

/**
 * Median-cut palette of up to 256 colours from a sample of pixels (flat RGB triplets).
 * Works on unique colours weighted by how often they occur, so duplicates never waste a box and
 * an image with 256 colours or fewer keeps every one of them exactly.
 */
export function buildPalette(samples: Uint8Array | number[], maxColors = 256): [number, number, number][] {
  const counts = new Map<number, number>();
  for (let i = 0; i + 2 < samples.length; i += 3) { const key = (samples[i] << 16) | (samples[i + 1] << 8) | samples[i + 2]; counts.set(key, (counts.get(key) ?? 0) + 1); }
  if (!counts.size) return [[0, 0, 0]];
  type Entry = { c: [number, number, number]; n: number };
  const all: Entry[] = [...counts].map(([key, n]) => ({ c: [(key >> 16) & 255, (key >> 8) & 255, key & 255], n }));
  const boxes: Entry[][] = [all];
  const range = (box: Entry[], ch: number) => { let lo = 255, hi = 0; for (const e of box) { if (e.c[ch] < lo) lo = e.c[ch]; if (e.c[ch] > hi) hi = e.c[ch]; } return hi - lo; };
  while (boxes.length < maxColors) {
    let best = -1, bestScore = 0, bestChannel = 0;
    boxes.forEach((box, index) => {
      if (box.length < 2) return;
      for (let ch = 0; ch < 3; ch++) { const score = range(box, ch); if (score > bestScore) { bestScore = score; best = index; bestChannel = ch; } }
    });
    if (best < 0) break;
    const box = boxes[best];
    box.sort((a, b) => a.c[bestChannel] - b.c[bestChannel]);
    // Split where half of the pixels (not half of the colours) are on each side, but never leave a side empty.
    const total = box.reduce((sum, e) => sum + e.n, 0);
    let acc = 0, cut = 1;
    for (let i = 0; i < box.length - 1; i++) { acc += box[i].n; cut = i + 1; if (acc * 2 >= total) break; }
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }
  return boxes.map(box => {
    let r = 0, g = 0, b = 0, n = 0;
    for (const e of box) { r += e.c[0] * e.n; g += e.c[1] * e.n; b += e.c[2] * e.n; n += e.n; }
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)] as [number, number, number];
  });
}

function lzwEncode(indices: Uint8Array, minCodeSize: number): number[] {
  const clear = 1 << minCodeSize, end = clear + 1;
  const out: number[] = [];
  let bitBuffer = 0, bitCount = 0;
  const write = (code: number, size: number) => {
    bitBuffer |= code << bitCount; bitCount += size;
    while (bitCount >= 8) { out.push(bitBuffer & 255); bitBuffer >>>= 8; bitCount -= 8; }
  };
  let size = minCodeSize + 1;
  let next = end + 1;
  let dict = new Map<number, number>();
  write(clear, size);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const symbol = indices[i];
    const key = (prefix << 8) | symbol;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    write(prefix, size);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << size) && size < 12) size++;
    } else {
      write(clear, size);
      dict = new Map(); size = minCodeSize + 1; next = end + 1;
    }
    prefix = symbol;
  }
  write(prefix, size);
  write(end, size);
  if (bitCount > 0) out.push(bitBuffer & 255);
  return out;
}

/**
 * Encodes frames into an animated GIF that loops forever. `delayMs` is the time each frame is shown
 * (GIF counts in 1/100 s, so it is rounded to 10 ms and never below 20 ms: browsers slow down smaller values).
 */
export function encodeGif(frames: GifFrame[], width: number, height: number, delayMs: number): Uint8Array {
  if (!frames.length) throw new Error('A GIF needs at least one frame');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 65535 || height > 65535 || width * height > MAX_PIXELS) throw new Error('Invalid GIF size');
  for (const frame of frames) if (frame.rgba.length !== width * height * 4) throw new Error('All frames must have the same size');
  // Palette from every ~4th pixel of every frame, so colours that appear in only some frames are still represented.
  const sample: number[] = [];
  const step = Math.max(1, Math.floor((width * height) / 12_000));
  for (const frame of frames) for (let p = 0; p < width * height; p += step) { const i = p * 4; sample.push(frame.rgba[i], frame.rgba[i + 1], frame.rgba[i + 2]); }
  const palette = buildPalette(sample, 256);
  let bits = 1; while ((1 << bits) < palette.length) bits++;
  const tableSize = 1 << bits;
  const minCodeSize = Math.max(2, bits);
  const nearestCache = new Map<number, number>();
  const nearest = (r: number, g: number, b: number) => {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2); // 6 bits per channel is plenty for photos
    const cached = nearestCache.get(key);
    if (cached !== undefined) return cached;
    let best = 0, bestDistance = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const dr = palette[i][0] - r, dg = palette[i][1] - g, db = palette[i][2] - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3; // eye is most sensitive to green
      if (d < bestDistance) { bestDistance = d; best = i; if (d === 0) break; }
    }
    nearestCache.set(key, best);
    return best;
  };

  const out: number[] = [];
  const word = (value: number) => out.push(value & 255, (value >> 8) & 255);
  out.push(...'GIF89a'.split('').map(c => c.charCodeAt(0)));
  word(width); word(height);
  out.push(0x80 | 0x70 | (bits - 1), 0, 0); // global colour table, 8 bits of colour resolution, background 0, aspect 0
  for (let i = 0; i < tableSize; i++) { const c = palette[i] ?? [0, 0, 0]; out.push(c[0], c[1], c[2]); }
  // NETSCAPE2.0 extension: loop forever.
  out.push(0x21, 0xff, 0x0b, ...'NETSCAPE2.0'.split('').map(c => c.charCodeAt(0)), 0x03, 0x01, 0, 0, 0x00);
  const delay = Math.max(2, Math.round(delayMs / 10));
  for (const frame of frames) {
    out.push(0x21, 0xf9, 0x04, 0x00); word(delay); out.push(0x00, 0x00); // graphic control: no transparency
    out.push(0x2c); word(0); word(0); word(width); word(height); out.push(0x00); // image descriptor, no local table
    const indices = new Uint8Array(width * height);
    for (let p = 0; p < indices.length; p++) { const i = p * 4; indices[p] = nearest(frame.rgba[i], frame.rgba[i + 1], frame.rgba[i + 2]); }
    out.push(minCodeSize);
    const data = lzwEncode(indices, minCodeSize);
    for (let i = 0; i < data.length; i += 255) { const chunk = data.slice(i, i + 255); out.push(chunk.length, ...chunk); }
    out.push(0x00);
  }
  out.push(0x3b);
  return Uint8Array.from(out);
}

/** Frames for a "boomerang": forward, then back (without repeating the end frames), so the loop plays smoothly. */
export function boomerangOrder<T>(frames: T[]): T[] {
  if (frames.length < 3) return [...frames];
  return [...frames, ...frames.slice(1, -1).reverse()];
}

export const isGif = (bytes: Uint8Array) => bytes.length > 14 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 && (bytes[4] === 0x39 || bytes[4] === 0x37) && bytes[5] === 0x61 && bytes[bytes.length - 1] === 0x3b;
