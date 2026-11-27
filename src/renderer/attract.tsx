import { useEffect, useRef, useState } from 'react';

/**
 * Attract loop for guest mode: when nobody has touched the booth for a while, a looping video (or a picture) fills the
 * screen with "Tap to start". The owner picks the file; it is kept in this computer's IndexedDB (no size limit in
 * localStorage, nothing sent anywhere).
 */
export type AttractSettings = { enabled: boolean; idleSeconds: 15 | 30 | 60 | 120; caption: string };
const SETTINGS_KEY = 'koko.attract.v1';
const DB = 'koko-attract'; const STORE = 'media'; const ITEM = 'current';
export const MAX_ATTRACT_BYTES = 300 * 1024 * 1024;
const IDLE = [15, 30, 60, 120] as const;

export function loadAttract(): AttractSettings {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') ?? {};
    return { enabled: v.enabled === true, idleSeconds: (IDLE as readonly number[]).includes(v.idleSeconds) ? v.idleSeconds : 30, caption: typeof v.caption === 'string' ? v.caption.slice(0, 80) : 'แตะจอเพื่อเริ่มถ่ายรูป' };
  } catch { return { enabled: false, idleSeconds: 30, caption: 'แตะจอเพื่อเริ่มถ่ายรูป' }; }
}
const saveAttract = (value: AttractSettings) => localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try { return await new Promise<T>((resolve, reject) => { const tx = d.transaction(STORE, mode); const req = work(tx.objectStore(STORE)); tx.oncomplete = () => resolve(req.result); tx.onerror = () => reject(tx.error); }); }
  finally { d.close(); }
}
type Media = { blob: Blob; name: string };
export const readAttractMedia = () => run<Media | undefined>('readonly', s => s.get(ITEM) as IDBRequest<Media | undefined>);
const writeAttractMedia = (media: Media) => run('readwrite', s => s.put(media, ITEM));
const clearAttractMedia = () => run('readwrite', s => s.delete(ITEM));

export function AttractSettingsSection({ th, onMessage }: { th: boolean; onMessage: (value: string) => void }) {
  const [settings, setSettings] = useState<AttractSettings>(loadAttract);
  const [media, setMedia] = useState<{ url: string; name: string; video: boolean } | null>(null);
  useEffect(() => {
    let url = '';
    void readAttractMedia().then(item => { if (item) { url = URL.createObjectURL(item.blob); setMedia({ url, name: item.name, video: item.blob.type.startsWith('video/') }); } }).catch(() => undefined);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, []);
  const save = (next: AttractSettings) => { saveAttract(next); setSettings(next); };
  async function choose(file?: File) {
    if (!file) return;
    if (!/^(video\/(mp4|webm)|image\/(jpeg|png|gif|webp))$/.test(file.type)) { onMessage(th ? 'รองรับวิดีโอ MP4/WebM หรือรูป JPG/PNG/GIF' : 'Use an MP4/WebM video or a JPG/PNG/GIF picture.'); return; }
    if (file.size > MAX_ATTRACT_BYTES) { onMessage(th ? 'ไฟล์ใหญ่เกิน 300 MB' : 'The file is larger than 300 MB.'); return; }
    try {
      await writeAttractMedia({ blob: file, name: file.name.slice(0, 80) });
      if (media) URL.revokeObjectURL(media.url);
      setMedia({ url: URL.createObjectURL(file), name: file.name, video: file.type.startsWith('video/') });
      onMessage(th ? 'บันทึกวิดีโอหน้าแรกแล้ว' : 'Attract loop saved.');
    } catch { onMessage(th ? 'บันทึกไฟล์ไม่สำเร็จ (พื้นที่เครื่องอาจไม่พอ)' : 'Could not store the file (the disk may be full).'); }
  }
  async function remove() { await clearAttractMedia().catch(() => undefined); if (media) URL.revokeObjectURL(media.url); setMedia(null); }
  return <section className="storage-settings"><div><strong>{th ? 'วิดีโอดึงดูดคน (หน้าแรกของตู้)' : 'Attract loop (booth idle screen)'}</strong>
    <p>{th ? 'ในโหมดแขก ถ้าไม่มีใครแตะจอตามเวลาที่ตั้งไว้ ตู้จะเล่นวิดีโอหรือรูปนี้วนเต็มจอ แขกแตะแล้วกลับหน้าถ่ายรูป' : 'In guest mode, after the idle time the booth plays this video or picture full screen; a tap brings guests back to the camera.'}</p>
    <label className="audio-toggle"><input type="checkbox" checked={settings.enabled} onChange={event => save({ ...settings, enabled: event.target.checked })} /> <span>{th ? 'เปิดวิดีโอดึงดูดคน' : 'Turn on the attract loop'}</span></label>
    <div className="auto-mode-grid">
      <label>{th ? 'เริ่มเล่นเมื่อไม่มีคนแตะ' : 'Start after no touch for'}<select value={settings.idleSeconds} onChange={event => save({ ...settings, idleSeconds: Number(event.target.value) as AttractSettings['idleSeconds'] })}>{IDLE.map(value => <option key={value} value={value}>{th ? `${value} วินาที` : `${value} s`}</option>)}</select></label>
      <label>{th ? 'ข้อความบนจอ' : 'Text on screen'}<input value={settings.caption} maxLength={80} onChange={event => save({ ...settings, caption: event.target.value })} /></label>
    </div>
    <label className="camera-secondary attract-pick">{th ? 'เลือกวิดีโอหรือรูป' : 'Choose a video or picture'}<input type="file" accept="video/mp4,video/webm,image/jpeg,image/png,image/gif,image/webp" hidden onChange={event => { void choose(event.target.files?.[0]); event.target.value = ''; }} /></label>
    {media ? <div className="attract-preview">{media.video ? <video src={media.url} muted loop autoPlay playsInline /> : <img src={media.url} alt="" />}<span>{media.name}</span><button className="camera-secondary" onClick={() => void remove()}>{th ? 'เอาออก' : 'Remove'}</button></div>
      : <small>{th ? 'ยังไม่ได้เลือกไฟล์ (ถ้าไม่เลือก จะแสดงข้อความบนพื้นดำ)' : 'No file yet (without one the text shows on black).'}</small>}
  </div></section>;
}

/** Full-screen loop shown in guest mode after the idle time; `busy` (a round in progress or its result on screen) holds it off. */
export function AttractOverlay({ busy }: { busy: boolean }) {
  const [settings] = useState<AttractSettings>(loadAttract);
  const [showing, setShowing] = useState(false);
  const [media, setMedia] = useState<{ url: string; video: boolean } | null>(null);
  const last = useRef(Date.now());
  useEffect(() => {
    if (!settings.enabled) return;
    let url = '';
    void readAttractMedia().then(item => { if (item) { url = URL.createObjectURL(item.blob); setMedia({ url, video: item.blob.type.startsWith('video/') }); } }).catch(() => undefined);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [settings.enabled]);
  useEffect(() => {
    if (!settings.enabled) return;
    const touched = () => { last.current = Date.now(); };
    window.addEventListener('pointerdown', touched, true); window.addEventListener('keydown', touched, true);
    const dialogOpen = () => Boolean(document.querySelector('.guest-form, .photo-modal, .confirm-box, .guest-photo-picker'));
    const timer = window.setInterval(() => { if (dialogOpen()) { last.current = Date.now(); return; } if (!busy && Date.now() - last.current >= settings.idleSeconds * 1000) setShowing(true); }, 1000);
    return () => { window.removeEventListener('pointerdown', touched, true); window.removeEventListener('keydown', touched, true); window.clearInterval(timer); };
  }, [settings.enabled, settings.idleSeconds, busy]);
  useEffect(() => { if (busy) { setShowing(false); last.current = Date.now(); } }, [busy]);
  if (!settings.enabled || !showing) return null;
  return <div className="attract-overlay" role="button" tabIndex={0} aria-label={settings.caption}
    onPointerDown={event => { event.stopPropagation(); event.preventDefault(); last.current = Date.now(); setShowing(false); }}
    onKeyDown={() => { last.current = Date.now(); setShowing(false); }}>
    {media && (media.video ? <video src={media.url} muted loop autoPlay playsInline /> : <img src={media.url} alt="" />)}
    <p className="attract-caption">{settings.caption}</p>
  </div>;
}
