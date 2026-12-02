import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Short recorded or imported voice lines for the guest voice guide ("3", "2", "1", "done, scan the QR"…). */
export const MAX_VOICE_CLIP_BYTES = 2 * 1024 * 1024;
export const VOICE_CLIP_ID = /^[0-9a-f]{32}\.(webm|ogg|mp3|wav|m4a)$/;
export type VoiceClipFormat = 'webm' | 'ogg' | 'mp3' | 'wav' | 'm4a';
const MIME: Record<VoiceClipFormat, string> = { webm: 'audio/webm', ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4' };

/** Recognises common audio containers from their first bytes; anything else is refused. */
export function detectVoiceClipFormat(bytes: Uint8Array): VoiceClipFormat | null {
  if (bytes.length < 12) return null;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  if (ascii(0, 4) === 'OggS') return 'ogg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
  if (ascii(4, 8) === 'ftyp') return 'm4a';
  if (ascii(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'mp3';
  return null;
}

/** Clips are kept by content hash (the same clip is stored once); settings refer to them by file name. */
export class VoiceClipStore {
  private readonly directory: string;
  constructor(directory: string) { this.directory = directory; }
  save(bytes: Uint8Array): { id: string; mime: string } {
    if (bytes.byteLength < 12 || bytes.byteLength > MAX_VOICE_CLIP_BYTES) throw new Error('Voice clips are up to 2 MB.');
    const format = detectVoiceClipFormat(bytes);
    if (!format) throw new Error('Use a WebM, OGG, MP3, WAV or M4A sound file.');
    const id = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${format}`;
    const file = path.join(this.directory, id);
    if (!existsSync(file)) {
      mkdirSync(this.directory, { recursive: true });
      const temporary = `${file}.tmp`;
      writeFileSync(temporary, bytes);
      renameSync(temporary, file);
    }
    return { id, mime: MIME[format] };
  }
  read(id: string): { bytes: Uint8Array; mime: string } {
    if (!VOICE_CLIP_ID.test(id)) throw new Error('Invalid voice clip');
    const format = id.split('.')[1] as VoiceClipFormat;
    return { bytes: new Uint8Array(readFileSync(path.join(this.directory, id))), mime: MIME[format] };
  }
}
