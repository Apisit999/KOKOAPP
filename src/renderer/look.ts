import { applyGlam } from '../shared/glam';
import { applyLut, type Lut } from '../shared/lut';
import { segmentSkin } from './camera/person-segmentation';

/** One value per pixel of a w x h area, sampled from the model's small mask; null when the model cannot run. */
async function skinWeights(area: HTMLCanvasElement): Promise<Float32Array | null> {
  try {
    const { mask, width, height } = await segmentSkin(area);
    const out = new Float32Array(area.width * area.height);
    for (let y = 0; y < area.height; y++) {
      const row = Math.min(height - 1, Math.floor((y * height) / area.height)) * width;
      for (let x = 0; x < area.width; x++) out[y * area.width + x] = mask[row + Math.min(width - 1, Math.floor((x * width) / area.width))];
    }
    return out;
  } catch { return null; }
}

/**
 * Puts a look onto one area of a canvas that already holds the photo, in the right order:
 * 1. Glam first, on the real colours, only where the person model sees skin (walls in skin colours are left alone;
 *    without the model it falls back to the colour test alone);
 * 2. the CSS look (built-in filter, brightness, contrast);
 * 3. the .cube LUT.
 */
export async function applyLookToRegion(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, look: { css?: string; lut?: Lut | null; glam?: number }) {
  if (w < 1 || h < 1) return;
  const glam = look.glam && look.glam > 0 ? look.glam : 0;
  const css = look.css && look.css !== 'none' ? look.css : '';
  if (!glam && !css && !look.lut) return;
  if (glam) {
    const area = document.createElement('canvas'); area.width = w; area.height = h;
    area.getContext('2d')?.drawImage(context.canvas, x, y, w, h, 0, 0, w, h);
    const skin = await skinWeights(area);
    const pixels = context.getImageData(x, y, w, h);
    const soft = document.createElement('canvas'); soft.width = w; soft.height = h;
    const softContext = soft.getContext('2d', { willReadFrequently: true });
    if (softContext) {
      softContext.filter = `blur(${Math.max(2, Math.round(Math.min(w, h) / 120))}px)`;
      softContext.drawImage(area, 0, 0);
      applyGlam(pixels.data, softContext.getImageData(0, 0, w, h).data, glam / 100, 0.06, skin ?? undefined);
      context.putImageData(pixels, x, y);
    }
  }
  if (css) {
    const copy = document.createElement('canvas'); copy.width = w; copy.height = h;
    copy.getContext('2d')?.drawImage(context.canvas, x, y, w, h, 0, 0, w, h);
    context.save(); context.filter = css; context.clearRect(x, y, w, h); context.drawImage(copy, x, y); context.restore();
  }
  if (look.lut) {
    const pixels = context.getImageData(x, y, w, h);
    applyLut(pixels.data, look.lut);
    context.putImageData(pixels, x, y);
  }
}
