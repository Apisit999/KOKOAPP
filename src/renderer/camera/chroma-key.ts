// Green screen: turns a camera photo with a green backdrop into a photo of the guest on any picture.
// The key is "how much greener than red and blue is this pixel", which copes with uneven lighting better than
// a fixed colour distance. Pure pixel maths here (testable); the canvas wrapper is at the bottom.

export const GREEN_TOLERANCE_MIN = 10;
export const GREEN_TOLERANCE_MAX = 100;
export const DEFAULT_GREEN_TOLERANCE = 45;

/** method 'chroma' (default) removes a green backdrop; 'ai' finds the person with an on-device model, no green screen needed. */
export type GreenScreenSetting = { background: string; tolerance: number; method?: 'chroma' | 'ai' };

/** Alpha 0..255 for one pixel: 0 = pure backdrop, 255 = keep. Soft edge between the two thresholds. */
export function keyAlpha(r: number, g: number, b: number, tolerance: number): number {
  const dominance = g - Math.max(r, b);
  // Higher tolerance = more of the green range is removed. 0..100 maps to a hard threshold 80..10.
  const t = Math.min(GREEN_TOLERANCE_MAX, Math.max(GREEN_TOLERANCE_MIN, tolerance));
  const hard = 80 - ((t - GREEN_TOLERANCE_MIN) / (GREEN_TOLERANCE_MAX - GREEN_TOLERANCE_MIN)) * 70;
  const soft = hard * 0.45;
  if (dominance <= soft) return 255;
  if (dominance >= hard) return 0;
  return Math.round(255 * (1 - (dominance - soft) / (hard - soft)));
}

/**
 * Replaces the backdrop in `frame` (RGBA, modified in place) with the same-sized `background` (RGBA).
 * Edge pixels have their green spill pulled back to the neighbouring channels so the guest has no green outline.
 */
export function compositeGreenScreen(frame: Uint8ClampedArray, background: Uint8ClampedArray, tolerance: number): { removed: number } {
  let removed = 0;
  for (let i = 0; i < frame.length; i += 4) {
    const r = frame[i], g = frame[i + 1], b = frame[i + 2];
    const alpha = keyAlpha(r, g, b, tolerance);
    if (alpha === 0) removed++;
    let ng = g;
    if (alpha < 255) { const cap = Math.max(r, b); if (g > cap) ng = cap; }
    const a = alpha / 255;
    frame[i] = Math.round(r * a + background[i] * (1 - a));
    frame[i + 1] = Math.round(ng * a + background[i + 1] * (1 - a));
    frame[i + 2] = Math.round(b * a + background[i + 2] * (1 - a));
    frame[i + 3] = 255;
  }
  return { removed };
}

/** True when the setting stored in a template is usable. */
export function validGreenScreen(value: unknown): value is GreenScreenSetting {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.background === 'string' && /^data:image\/(jpeg|png);base64,/.test(item.background) && item.background.length <= 900_000
    && typeof item.tolerance === 'number' && item.tolerance >= GREEN_TOLERANCE_MIN && item.tolerance <= GREEN_TOLERANCE_MAX
    && (item.method === undefined || item.method === 'chroma' || item.method === 'ai');
}

/** The background picture scaled to fill (cover) and centred, as pixels the size of the photo. */
export function coverBackground(backdrop: ImageBitmap, width: number, height: number): ImageData {
  const bg = document.createElement('canvas');
  bg.width = width; bg.height = height;
  const context = bg.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is unavailable');
  const scale = Math.max(width / backdrop.width, height / backdrop.height);
  context.drawImage(backdrop, (width - backdrop.width * scale) / 2, (height - backdrop.height * scale) / 2, backdrop.width * scale, backdrop.height * scale);
  return context.getImageData(0, 0, width, height);
}

/** Camera JPEG in, camera JPEG out with the backdrop replaced. The photo keeps its size. */
export async function applyGreenScreen(photo: Blob, setting: GreenScreenSetting): Promise<Blob> {
  const [bitmap, backdrop] = await Promise.all([createImageBitmap(photo), fetch(setting.background).then(r => r.blob()).then(createImageBitmap)]);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(bitmap, 0, 0);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    compositeGreenScreen(frame.data, coverBackground(backdrop, canvas.width, canvas.height).data, setting.tolerance);
    context.putImageData(frame, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode the green screen photo')), 'image/jpeg', 0.94));
  } finally { bitmap.close(); backdrop.close(); }
}
