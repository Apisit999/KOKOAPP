// AR face props, the browser side: the on-device face model (MediaPipe Face Landmarker, shipped file, nothing sent anywhere)
// and drawing the props from face-props.ts onto a canvas, for the live camera picture and for the saved photo.
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { facePropById, placeProp, type FacePoint, type FacePropId } from './face-props';

const BASE = 'koko-ai://ai/';
/** Up to this many faces get props (a group in front of the booth). */
const MAX_FACES = 6;
const models: Partial<Record<'IMAGE' | 'VIDEO', Promise<FaceLandmarker>>> = {};

/** One model per mode (a still photo and the live picture use different modes); loaded once, a failed load can be retried. */
function faceModel(mode: 'IMAGE' | 'VIDEO') {
  models[mode] ??= (async () => {
    const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
    return FaceLandmarker.createFromOptions({ wasmLoaderPath: `${BASE}vision_wasm_internal.js`, wasmBinaryPath: `${BASE}vision_wasm_internal.wasm` },
      { baseOptions: { modelAssetPath: `${BASE}face_landmarker.task`, delegate: 'CPU' }, runningMode: mode, numFaces: MAX_FACES, minFaceDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
  })().catch(error => { delete models[mode]; throw error; });
  return models[mode]!;
}

const art = new Map<FacePropId, Promise<HTMLImageElement>>();
function propImage(id: FacePropId) {
  let image = art.get(id);
  if (!image) {
    const prop = facePropById(id);
    image = new Promise<HTMLImageElement>((resolve, reject) => {
      const item = new Image();
      item.onload = () => resolve(item); item.onerror = () => { art.delete(id); reject(new Error('Prop picture failed to load')); };
      item.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(prop?.svg ?? '')}`;
    });
    art.set(id, image);
  }
  return image;
}

/** Draws every chosen prop on every face. The canvas must be the size the face points were found on. */
export async function drawFaceProps(context: CanvasRenderingContext2D, faces: readonly (readonly FacePoint[])[], ids: readonly FacePropId[]) {
  const images = await Promise.all(ids.map(propImage));
  const { width, height } = context.canvas;
  for (const face of faces) {
    ids.forEach((id, index) => {
      const prop = facePropById(id);
      if (!prop) return;
      const place = placeProp(face, prop, width, height);
      context.save();
      context.translate(place.x, place.y); context.rotate(place.angle);
      context.drawImage(images[index], -place.width / 2, -place.height / 2, place.width, place.height);
      context.restore();
    });
  }
}

/** Puts the props on a saved camera photo. `found` is how many faces got them (0 = the photo is returned unchanged). */
export async function addFaceProps(photo: Blob, ids: readonly FacePropId[]): Promise<{ blob: Blob; found: number }> {
  if (!ids.length) return { blob: photo, found: 0 };
  const bitmap = await createImageBitmap(photo);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(bitmap, 0, 0);
    const faces = (await faceModel('IMAGE')).detect(canvas).faceLandmarks;
    if (!faces.length) return { blob: photo, found: 0 };
    await drawFaceProps(context, faces, ids);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode the photo')), 'image/jpeg', 0.94));
    return { blob, found: faces.length };
  } finally { bitmap.close(); }
}

/**
 * Live props over the camera picture: draws on `canvas` (laid exactly over the video, same size and fit) about every frame.
 * Returns a stop function. Model or drawing errors just leave the picture without props.
 */
export function startLiveFaceProps(video: HTMLVideoElement, canvas: HTMLCanvasElement, ids: readonly FacePropId[]): () => void {
  let stopped = false, frame = 0, lastTime = -1;
  const context = canvas.getContext('2d');
  let model: FaceLandmarker | null = null;
  const step = async () => {
    if (stopped || !context || !model) return;
    try {
      if (video.videoWidth && video.readyState >= 2 && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
        const faces = model.detectForVideo(video, performance.now()).faceLandmarks;
        context.clearRect(0, 0, canvas.width, canvas.height);
        if (faces.length) await drawFaceProps(context, faces, ids);
      }
    } catch { context.clearRect(0, 0, canvas.width, canvas.height); }
    if (!stopped) frame = requestAnimationFrame(() => void step());
  };
  // A model that cannot load stops the live props (the photo itself still tries again when it is saved).
  faceModel('VIDEO').then(loaded => { model = loaded; void step(); }, () => undefined);
  return () => { stopped = true; cancelAnimationFrame(frame); context?.clearRect(0, 0, canvas.width, canvas.height); };
}
