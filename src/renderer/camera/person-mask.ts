// Pixel maths for "AI background": a person mask (0 = background .. 1 = person, any size) is stretched to the photo,
// softened into a clean edge, and the photo is blended over the chosen background. Pure code, unit-tested.

/** S-curve that turns the model's fuzzy 0..1 confidence into a decisive but still smooth edge. */
export const softenMask = (value: number, low = 0.3, high = 0.7): number => {
  if (value <= low) return 0;
  if (value >= high) return 1;
  const x = (value - low) / (high - low);
  return x * x * (3 - 2 * x);
};

/** Share of the picture the model believes is a person (0..1). */
export function personCoverage(mask: Float32Array | number[]): number {
  if (!mask.length) return 0;
  let sum = 0;
  for (let i = 0; i < mask.length; i++) sum += softenMask(mask[i]);
  return sum / mask.length;
}

/** Smaller than this and the model most likely found nobody: the photo is kept as it is instead of making the guest vanish. */
export const MIN_PERSON_COVERAGE = 0.03;

const sample = (mask: Float32Array | number[], mw: number, mh: number, u: number, v: number) => {
  const x = Math.min(mw - 1, Math.max(0, u * mw - 0.5)); const y = Math.min(mh - 1, Math.max(0, v * mh - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y); const x1 = Math.min(mw - 1, x0 + 1), y1 = Math.min(mh - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const a = mask[y0 * mw + x0], b = mask[y0 * mw + x1], c = mask[y1 * mw + x0], d = mask[y1 * mw + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
};

/**
 * Blends `frame` (RGBA, changed in place) over `background` (RGBA, same size as the frame) using the person mask.
 * Returns how much of the photo was kept as person (0..1).
 */
export function compositeWithMask(frame: Uint8ClampedArray, background: Uint8ClampedArray, width: number, height: number, mask: Float32Array | number[], maskWidth: number, maskHeight: number): { coverage: number } {
  if (frame.length !== width * height * 4 || background.length !== frame.length) throw new Error('Frame and background must be the same size');
  if (maskWidth < 1 || maskHeight < 1 || mask.length !== maskWidth * maskHeight) throw new Error('Invalid mask');
  let kept = 0;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const m = softenMask(sample(mask, maskWidth, maskHeight, (x + 0.5) / width, v));
      const i = (y * width + x) * 4;
      kept += m;
      if (m >= 1) { frame[i + 3] = 255; continue; }
      frame[i] = Math.round(frame[i] * m + background[i] * (1 - m));
      frame[i + 1] = Math.round(frame[i + 1] * m + background[i + 1] * (1 - m));
      frame[i + 2] = Math.round(frame[i + 2] * m + background[i + 2] * (1 - m));
      frame[i + 3] = 255;
    }
  }
  return { coverage: kept / (width * height) };
}
