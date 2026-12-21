// AI photo styles, the window side: sends one photo through the main process (which holds the Gemini key) and returns a
// JPEG the rest of the booth can save, frame and print. See shared/ai-style.ts.
import type { AiStyleErrorCode, AiStyleId } from '../../shared/ai-style';

/** The error code from a failed restyle ('ai_style:<code>' crosses the window boundary as a plain message). */
export function aiStyleErrorCode(error: unknown): AiStyleErrorCode {
  const match = /ai_style:([a-z_]+)/.exec(error instanceof Error ? error.message : String(error));
  return (match?.[1] ?? 'failed') as AiStyleErrorCode;
}

export function aiStyleErrorText(error: unknown, th: boolean): string {
  const code = aiStyleErrorCode(error);
  const text: Record<AiStyleErrorCode, [string, string]> = {
    no_key: ['ยังไม่ได้ใส่คีย์ Google AI ที่ตั้งค่าเครื่อง > ทั่วไป', 'No Google AI key yet (Machine settings > General).'],
    bad_key: ['คีย์ Google AI ใช้ไม่ได้ ตรวจคีย์ที่ตั้งค่าเครื่อง', 'The Google AI key was refused. Check it in Machine settings.'],
    quota: ['ใช้ AI ครบโควตาของบัญชี Google แล้ว ลองใหม่ภายหลังหรือเพิ่มวงเงิน', 'The Google account reached its AI limit. Try later or raise the limit.'],
    blocked: ['AI ไม่แปลงภาพนี้ (ระบบความปลอดภัยของ Google)', 'The AI declined this photo (Google safety filter).'],
    no_image: ['AI ไม่ได้ส่งภาพกลับมา', 'The AI sent no picture back.'],
    offline: ['ต่ออินเทอร์เน็ตไม่ได้ จึงใช้รูปปกติ', 'No internet, so the normal photo was used.'],
    timeout: ['AI ใช้เวลานานเกินไป จึงใช้รูปปกติ', 'The AI took too long, so the normal photo was used.'],
    too_large: ['รูปใหญ่เกินกว่าจะส่งให้ AI', 'The photo is too large to send to the AI.'],
    failed: ['แปลงภาพด้วย AI ไม่สำเร็จ', 'The AI style could not be applied.'],
  };
  return th ? text[code][0] : text[code][1];
}

/** Restyled copy of a camera photo as a JPEG. Throws on any failure (callers keep the original photo). */
export async function applyAiStyle(photo: Blob, style: AiStyleId): Promise<Blob> {
  const result = await window.koko.aiStylePhoto(new Uint8Array(await photo.arrayBuffer()), style);
  const answer = new Blob([result.bytes.slice().buffer as ArrayBuffer], { type: result.mimeType });
  if (result.mimeType === 'image/jpeg') return answer;
  // PNG/WebP back from the AI: the photo store keeps JPEGs.
  const bitmap = await createImageBitmap(answer);
  try {
    const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode the photo')), 'image/jpeg', 0.94));
  } finally { bitmap.close(); }
}
