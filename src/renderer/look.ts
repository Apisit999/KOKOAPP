import { applyGlam } from '../shared/glam';
import { applyLut, type Lut } from '../shared/lut';

/**
 * Puts a look onto one area of a canvas that already holds the photo, in the right order:
 * 1. Glam first, on the real colours (skin can only be found before black & white or a colour look);
 * 2. the CSS look (built-in filter, brightness, contrast);
 * 3. the .cube LUT.
 */
export function applyLookToRegion(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, look: { css?: string; lut?: Lut | null; glam?: number }) {
  if (w < 1 || h < 1) return;
  const glam = look.glam && look.glam > 0 ? look.glam : 0;
  const css = look.css && look.css !== 'none' ? look.css : '';
  if (!glam && !css && !look.lut) return;
  if (glam) {
    const pixels = context.getImageData(x, y, w, h);
    const soft = document.createElement('canvas'); soft.width = w; soft.height = h;
    const softContext = soft.getContext('2d', { willReadFrequently: true });
    if (softContext) {
      softContext.filter = `blur(${Math.max(2, Math.round(Math.min(w, h) / 120))}px)`;
      softContext.drawImage(context.canvas, x, y, w, h, 0, 0, w, h);
      applyGlam(pixels.data, softContext.getImageData(0, 0, w, h).data, glam / 100);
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
