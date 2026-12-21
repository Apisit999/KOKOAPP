// AI photo styles (cartoon, anime, painting…): the booth sends each guest photo to Google Gemini ("Nano Banana") with the
// owner's own API key and gets the restyled picture back. Internet needed; about 1-2 baht a photo on the owner's Google bill.
// The key and the request live in the main process only (main/index.ts); this file is the pure part (tested in
// tests/ai-style.test.cjs): styles, request body, reading the answer, errors. The request takes `fetch` so tests can fake it.

/** Change here when Google renames the model (docs: ai.google.dev/gemini-api/docs/image-generation). */
export const GEMINI_IMAGE_MODEL = 'gemini-nano-banana-3';
export const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1/models/${GEMINI_IMAGE_MODEL}:generateContent`;
/** Bigger photos are refused before sending (the booth sends its camera JPEG, usually well under this). */
export const MAX_AI_PHOTO_BYTES = 15 * 1024 * 1024;
export const AI_STYLE_TIMEOUT_MS = 90_000;

export type AiStyleId = 'cartoon' | 'anime' | 'watercolor' | 'oil-painting' | 'comic' | 'sketch';
const KEEP = 'Keep every person exactly recognisable: same faces, identity, skin tone, hair, expressions, poses, clothing, number of people and the same framing. Do not add or remove people, text, logos, borders or watermarks.';
export const AI_STYLES: readonly { id: AiStyleId; name: [string, string]; prompt: string }[] = [
  { id: 'cartoon', name: ['การ์ตูน 3 มิติ', '3D cartoon'], prompt: 'Turn this photo into a bright, friendly 3D animated movie style picture with soft lighting and smooth stylised shapes.' },
  { id: 'anime', name: ['อนิเมะ', 'Anime'], prompt: 'Redraw this photo as a clean, colourful hand-drawn Japanese anime illustration with crisp line art and soft cel shading.' },
  { id: 'watercolor', name: ['สีน้ำ', 'Watercolour'], prompt: 'Repaint this photo as a delicate watercolour painting on textured paper, with soft washes and gentle colours.' },
  { id: 'oil-painting', name: ['ภาพสีน้ำมัน', 'Oil painting'], prompt: 'Repaint this photo as a classic oil painting on canvas with visible brush strokes and rich, warm colours.' },
  { id: 'comic', name: ['คอมิก', 'Comic book'], prompt: 'Redraw this photo as a bold comic book panel with strong ink outlines, halftone shading and vivid flat colours.' },
  { id: 'sketch', name: ['ลายเส้นดินสอ', 'Pencil sketch'], prompt: 'Redraw this photo as a detailed black and white graphite pencil sketch on white paper with fine shading.' },
];
export const isAiStyle = (value: unknown): value is AiStyleId => AI_STYLES.some(style => style.id === value);
export const aiStyleById = (id: AiStyleId) => AI_STYLES.find(style => style.id === id)!;

/** A Google AI Studio key looks like this; anything else is refused before saving. */
export const validGeminiKey = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{30,60}$/.test(value);

/** Closest output shape Gemini offers to the photo's shape, so the restyled picture still fits the template's photo slot. */
const RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'] as const;
export function closestAspectRatio(width: number, height: number): typeof RATIOS[number] {
  const wanted = Math.log(width / height);
  let best: typeof RATIOS[number] = '1:1', bestGap = Infinity;
  for (const ratio of RATIOS) { const [w, h] = ratio.split(':').map(Number); const gap = Math.abs(Math.log(w / h) - wanted); if (gap < bestGap) { best = ratio; bestGap = gap; } }
  return best;
}

export function geminiStyleRequest(photoBase64: string, mimeType: 'image/jpeg' | 'image/png', style: AiStyleId, width: number, height: number) {
  return {
    contents: [{ parts: [{ inline_data: { mime_type: mimeType, data: photoBase64 } }, { text: `${aiStyleById(style).prompt} ${KEEP}` }] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: closestAspectRatio(width, height), imageSize: '2K' } }
  };
}

/** Error codes the booth shows in words (renderer: aiStyleErrorText). */
export type AiStyleErrorCode = 'no_key' | 'bad_key' | 'quota' | 'blocked' | 'no_image' | 'offline' | 'timeout' | 'too_large' | 'failed';
export class AiStyleError extends Error {
  readonly code: AiStyleErrorCode;
  constructor(code: AiStyleErrorCode, message: string = code) { super(message); this.code = code; }
}

/** The first picture in Gemini's answer (REST answers use inlineData; inline_data is accepted too). */
export function imageFromGeminiAnswer(answer: unknown): { mimeType: string; data: string } {
  const root = answer as { candidates?: { finishReason?: string; content?: { parts?: Record<string, unknown>[] } }[]; promptFeedback?: { blockReason?: string } };
  if (root?.promptFeedback?.blockReason) throw new AiStyleError('blocked');
  for (const candidate of root?.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      const inline = (part.inlineData ?? part.inline_data) as { mimeType?: string; mime_type?: string; data?: string } | undefined;
      const mimeType = inline?.mimeType ?? inline?.mime_type;
      if (inline?.data && typeof inline.data === 'string' && (mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/webp')) return { mimeType, data: inline.data };
    }
    if (candidate.finishReason && /SAFETY|PROHIBITED|BLOCK|RECITATION|IMAGE_SAFETY/.test(candidate.finishReason)) throw new AiStyleError('blocked');
  }
  throw new AiStyleError('no_image');
}

export function errorFromGeminiStatus(status: number): AiStyleError {
  if (status === 400 || status === 401 || status === 403) return new AiStyleError('bad_key', `Gemini answered ${status}`);
  if (status === 429) return new AiStyleError('quota', 'Gemini answered 429');
  return new AiStyleError('failed', `Gemini answered ${status}`);
}

/** Sends one photo and returns the restyled picture's bytes. Never logs or returns the key. */
export async function styleWithGemini(fetchImpl: typeof fetch, key: string, photo: Uint8Array, mimeType: 'image/jpeg' | 'image/png', style: AiStyleId, size: { width: number; height: number }) {
  if (!validGeminiKey(key)) throw new AiStyleError('no_key');
  if (photo.byteLength > MAX_AI_PHOTO_BYTES) throw new AiStyleError('too_large');
  let response: Response;
  try {
    response = await fetchImpl(GEMINI_ENDPOINT, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(AI_STYLE_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(geminiStyleRequest(Buffer.from(photo).toString('base64'), mimeType, style, size.width, size.height))
    });
  } catch (error) {
    throw new AiStyleError(error instanceof Error && /timeout|abort/i.test(error.name + error.message) ? 'timeout' : 'offline');
  }
  if (!response.ok) throw errorFromGeminiStatus(response.status);
  const image = imageFromGeminiAnswer(await response.json());
  return { mimeType: image.mimeType, bytes: new Uint8Array(Buffer.from(image.data, 'base64')) };
}
