// On-device person segmentation. Nothing is sent anywhere. Two MediaPipe models are combined, because each one misses something the other finds:
//  - Selfie Multiclass (background / hair / skin / clothes / accessories): keeps overlapping people and costume hats, but drops dark held props.
//  - Selfie Segmenter (person / background): keeps held props, but loses parts of crowded groups and hats.
// A pixel counts as person if either model says so. The runtime and models are shipped files served by the internal koko-ai:// protocol (see assets/ai/README.md).
import type { ImageSegmenter } from '@mediapipe/tasks-vision';

const BASE = 'koko-ai://ai/';
let segmenters: Promise<{ multiclass: ImageSegmenter; selfie: ImageSegmenter }> | null = null;

async function load() {
  const { ImageSegmenter } = await import('@mediapipe/tasks-vision');
  const fileset = { wasmLoaderPath: `${BASE}vision_wasm_internal.js`, wasmBinaryPath: `${BASE}vision_wasm_internal.wasm` };
  const make = (model: string) => ImageSegmenter.createFromOptions(fileset, { baseOptions: { modelAssetPath: `${BASE}${model}`, delegate: 'CPU' }, runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false });
  const [multiclass, selfie] = await Promise.all([make('selfie_multiclass_256x256.tflite'), make('selfie_segmenter.tflite')]);
  return { multiclass, selfie };
}

/** Loads the models once (about a second); later photos reuse them. A failed load can be retried. */
export function getSegmenters() {
  if (!segmenters) segmenters = load().catch(error => { segmenters = null; throw error; });
  return segmenters;
}

/** Combines the two models' answers (both 256x256): person if either one says so. Pure, so it is tested. */
export function unionPersonMask(multiclassBackground: ArrayLike<number>, selfiePerson: ArrayLike<number>): Float32Array {
  if (multiclassBackground.length !== selfiePerson.length) throw new Error('The two masks differ in size');
  const out = new Float32Array(selfiePerson.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(1 - multiclassBackground[i], selfiePerson[i]);
  return out;
}

/** Skin confidence 0..1 (face skin or body skin, multiclass categories 3 and 2) for every mask pixel. */
export async function segmentSkin(image: ImageBitmap | HTMLCanvasElement): Promise<{ mask: Float32Array; width: number; height: number }> {
  const { multiclass } = await getSegmenters();
  const result = multiclass.segment(image);
  try {
    const masks = result.confidenceMasks;
    if (!masks || masks.length < 4) throw new Error('The model returned no skin mask');
    const body = masks[2].getAsFloat32Array(); const face = masks[3].getAsFloat32Array();
    const mask = new Float32Array(face.length);
    for (let i = 0; i < mask.length; i++) mask[i] = Math.max(body[i], face[i]);
    return { mask, width: masks[3].width, height: masks[3].height };
  } finally { result.close(); }
}

/** Person confidence 0..1 for every mask pixel of the photo. */
export async function segmentPerson(image: ImageBitmap | HTMLCanvasElement): Promise<{ mask: Float32Array; width: number; height: number }> {
  const { multiclass, selfie } = await getSegmenters();
  const a = multiclass.segment(image);
  try {
    const b = selfie.segment(image);
    try {
      const background = a.confidenceMasks?.[0];
      const personMasks = b.confidenceMasks;
      const person = personMasks?.[personMasks.length - 1];
      if (!background || (a.confidenceMasks?.length ?? 0) < 2 || !person) throw new Error('A model returned no mask');
      return { mask: unionPersonMask(background.getAsFloat32Array(), person.getAsFloat32Array()), width: background.width, height: background.height };
    } finally { b.close(); }
  } finally { a.close(); }
}
