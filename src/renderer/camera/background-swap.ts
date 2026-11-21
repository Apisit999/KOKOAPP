import { applyGreenScreen, coverBackground, type GreenScreenSetting } from './chroma-key';
import { MIN_PERSON_COVERAGE, compositeWithMask } from './person-mask';
import { segmentPerson } from './person-segmentation';

/**
 * Replaces the background of a camera photo, either by removing a green backdrop or with the on-device person model.
 * `swapped` is false when the AI found nobody: the photo is returned unchanged rather than leaving an empty picture.
 */
export async function swapBackground(photo: Blob, setting: GreenScreenSetting): Promise<{ blob: Blob; swapped: boolean }> {
  if (setting.method !== 'ai') return { blob: await applyGreenScreen(photo, setting), swapped: true };
  const [bitmap, backdrop] = await Promise.all([createImageBitmap(photo), fetch(setting.background).then(r => r.blob()).then(createImageBitmap)]);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(bitmap, 0, 0);
    const { mask, width: maskWidth, height: maskHeight } = await segmentPerson(canvas);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    const { coverage } = compositeWithMask(frame.data, coverBackground(backdrop, canvas.width, canvas.height).data, canvas.width, canvas.height, mask, maskWidth, maskHeight);
    if (coverage < MIN_PERSON_COVERAGE) return { blob: photo, swapped: false };
    context.putImageData(frame, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode the photo')), 'image/jpeg', 0.94));
    return { blob, swapped: true };
  } finally { bitmap.close(); backdrop.close(); }
}
