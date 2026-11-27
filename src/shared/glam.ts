// Glam (skin smoothing): blends each pixel towards a blurred copy only where it looks like skin and the area is
// already smooth, so eyes, lips, hair and edges stay sharp. Pure function; the caller makes the blurred copy.

/** 0..1: how much a colour looks like skin (YCbCr range used by common skin detectors, softened at the edges). */
export function skinLikeness(r: number, g: number, b: number): number {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  if (y < 40) return 0;
  const inside = (v: number, lo: number, hi: number, soft: number) => (v < lo - soft || v > hi + soft ? 0 : v < lo ? (v - lo + soft) / soft : v > hi ? (hi + soft - v) / soft : 1);
  return inside(cb, 77, 127, 8) * inside(cr, 133, 173, 8);
}

/**
 * Smooths `rgba` in place towards `blurred` (same size). `strength` 0..1. Pixels that differ a lot from the blur
 * are edges (eyes, lashes, lip lines) and are kept; `brighten` lifts skin a little for the classic glam look.
 * `skin` (optional, one value 0..1 per pixel) is where a person model sees skin: walls and props in skin colours are left alone.
 */
export function applyGlam(rgba: Uint8ClampedArray, blurred: Uint8ClampedArray, strength: number, brighten = 0.06, skin?: ArrayLike<number>) {
  const k = Math.max(0, Math.min(1, strength));
  if (k === 0) return;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const tone = skinLikeness(r, g, b) * (skin ? skin[i / 4] : 1);
    if (tone === 0) continue;
    const diff = (Math.abs(r - blurred[i]) + Math.abs(g - blurred[i + 1]) + Math.abs(b - blurred[i + 2])) / 3;
    const flat = diff >= 40 ? 0 : 1 - diff / 40; // strong local detail = an edge: leave it alone
    const w = tone * flat * k;
    const lift = 1 + brighten * w;
    rgba[i] = Math.min(255, (r + (blurred[i] - r) * w) * lift);
    rgba[i + 1] = Math.min(255, (g + (blurred[i + 1] - g) * w) * lift);
    rgba[i + 2] = Math.min(255, (b + (blurred[i + 2] - b) * w) * lift);
  }
}
