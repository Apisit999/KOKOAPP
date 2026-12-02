import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Video guestbook: short messages guests record for the hosts. Saved as plain video files in
 * <photo folder>/Guestbook/<event>/, so the owner can hand the whole folder to the couple.
 */
export const MAX_GUESTBOOK_BYTES = 150 * 1024 * 1024;
const VIDEO_EXT = /\.(webm|mp4)$/i;

export function detectGuestbookFormat(bytes: Uint8Array): 'webm' | 'mp4' | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  if (String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp') return 'mp4';
  return null;
}

/** A folder name people can read: the event's date and name, with characters Windows and macOS refuse removed. */
export function guestbookFolderName(event: { id: string; name: string; date?: string | null } | null) {
  if (!event) return 'No event';
  const name = event.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/[. ]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Event';
  return `${event.date ? `${event.date} ` : ''}${name} (${event.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 6)})`;
}

const pad = (n: number) => String(n).padStart(2, '0');
export class GuestbookStore {
  private readonly root: string;
  constructor(photoRoot: string) { this.root = path.join(photoRoot, 'Guestbook'); }
  /** The event keeps its first folder after a rename (matched by the id at the end of the name). */
  folder(event: { id: string; name: string; date?: string | null } | null) {
    const wanted = guestbookFolderName(event);
    const tail = wanted.slice(wanted.lastIndexOf(' ('));
    if (event) {
      try { const existing = readdirSync(this.root).find(name => name.endsWith(tail)); if (existing) return path.join(this.root, existing); } catch { /* no Guestbook folder yet */ }
    }
    return path.join(this.root, wanted);
  }
  save(event: { id: string; name: string; date?: string | null } | null, bytes: Uint8Array, now = new Date()) {
    if (bytes.byteLength > MAX_GUESTBOOK_BYTES) throw new Error('The video message is too large.');
    const format = detectGuestbookFormat(bytes);
    if (!format) throw new Error('Unsupported video message');
    const folder = this.folder(event);
    mkdirSync(folder, { recursive: true });
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    let file = path.join(folder, `message-${stamp}.${format}`);
    for (let n = 2; existsSync(file); n++) file = path.join(folder, `message-${stamp}-${n}.${format}`);
    const temporary = `${file}.part`;
    writeFileSync(temporary, bytes);
    renameSync(temporary, file);
    return { fileName: path.basename(file) };
  }
  count(event: { id: string; name: string; date?: string | null } | null) {
    try { return readdirSync(this.folder(event)).filter(name => VIDEO_EXT.test(name)).length; } catch { return 0; }
  }
}
