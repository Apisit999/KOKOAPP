import { useEffect, useRef, useState } from 'react';
import { cameraManager } from './ui-common';
import { speakLine, loadVoice } from './voice-prompts';

/** Per event (see event-profile.ts): the video guestbook button on the guest screen, its question and length. */
export const GUESTBOOK_KEY = 'koko.guestbook.v1';
export type GuestbookSettings = { enabled: boolean; question: string; seconds: 15 | 30 | 60 };
const DEFAULT_QUESTION = 'ฝากคำอวยพรถึงเจ้าภาพหน่อยนะ';
export function loadGuestbook(): GuestbookSettings {
  try {
    const v = JSON.parse(localStorage.getItem(GUESTBOOK_KEY) ?? '{}') ?? {};
    return { enabled: v.enabled === true, question: typeof v.question === 'string' ? v.question.slice(0, 120) : DEFAULT_QUESTION, seconds: v.seconds === 15 || v.seconds === 60 ? v.seconds : 30 };
  } catch { return { enabled: false, question: DEFAULT_QUESTION, seconds: 30 }; }
}

/** Event tab "Capture": guestbook on/off, the question guests see and how long they may talk; how many messages so far. */
export function GuestbookSettingsSection({ th, eventId }: { th: boolean; eventId: string | null }) {
  const [settings, setSettings] = useState(loadGuestbook);
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { void window.koko.countGuestbookMessages(eventId).then(setCount).catch(() => setCount(null)); }, [eventId]);
  const save = (next: GuestbookSettings) => { setSettings(next); localStorage.setItem(GUESTBOOK_KEY, JSON.stringify(next)); };
  return <section className="storage-settings guestbook-settings">
    <div><strong>{th ? 'วิดีโอเกสต์บุ๊ก (ฝากคำอวยพร)' : 'Video guestbook'}</strong><p>{th
      ? 'จอแขกมีปุ่ม "ฝากคำอวยพร" ให้แขกอัดวิดีโอพร้อมเสียงถึงเจ้าภาพ ไฟล์อยู่ในโฟลเดอร์ภาพ → Guestbook → ชื่องาน ส่งต่อให้เจ้าภาพได้ทั้งโฟลเดอร์ ใช้กล้องสดของบูธและไมโครโฟนของเครื่อง'
      : 'The guest screen gets a "Leave a message" button: guests record a video with sound for the hosts. Files go to the photo folder → Guestbook → event name, ready to hand over. Uses the booth\'s live camera and the computer\'s microphone.'}</p>
      {count !== null && <p className="guestbook-count">{th ? `งานนี้มีคำอวยพรแล้ว ${count} คลิป` : `${count} message(s) for this event so far`} <button type="button" className="text-link" onClick={() => void window.koko.openGuestbookFolder(eventId).catch(() => setError(th ? 'เปิดโฟลเดอร์ไม่ได้ ตรวจว่าเลือกโฟลเดอร์เก็บภาพแล้ว' : 'Could not open the folder. Check the photo folder is set.'))}>{th ? 'เปิดโฟลเดอร์' : 'Open folder'}</button></p>}
      {error && <p className="voice-warning" role="alert">{error}</p>}
    </div>
    <label className="audio-toggle"><input type="checkbox" checked={settings.enabled} onChange={event => save({ ...settings, enabled: event.target.checked })} /> <span>{settings.enabled ? (th ? 'เปิดอยู่' : 'On') : (th ? 'ปิดอยู่' : 'Off')}</span></label>
    {settings.enabled && <div className="voice-options">
      <label>{th ? 'คำถามบนจอ' : 'Question on screen'}<input value={settings.question} maxLength={120} onChange={event => save({ ...settings, question: event.target.value })} /></label>
      <label>{th ? 'ความยาวสูงสุด' : 'Longest message'}<select value={settings.seconds} onChange={event => save({ ...settings, seconds: Number(event.target.value) as GuestbookSettings['seconds'] })}>
        {[15, 30, 60].map(value => <option key={value} value={value}>{th ? `${value} วินาที` : `${value} seconds`}</option>)}</select></label>
    </div>}
  </section>;
}

type Phase = 'intro' | 'countdown' | 'recording' | 'review' | 'saving' | 'saved' | 'error';
function pickMime() {
  for (const type of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']) if (MediaRecorder.isTypeSupported(type)) return type;
  return '';
}

/** Full-screen recorder on the guest screen: question, 3-2-1, record with a timer, watch it back, send or redo. */
export function GuestbookRecorder({ th, eventId, onClose }: { th: boolean; eventId: string | null; onClose: () => void }) {
  const settings = useRef(loadGuestbook()).current;
  const [phase, setPhase] = useState<Phase>('intro');
  const [count, setCount] = useState(3);
  const [left, setLeft] = useState<number>(settings.seconds);
  const [clipUrl, setClipUrl] = useState('');
  const [message, setMessage] = useState('');
  const [ready, setReady] = useState(false);
  const live = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const ownVideo = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const blob = useRef<Blob | null>(null);
  const timers = useRef<number[]>([]);
  const clearTimers = () => { timers.current.forEach(id => window.clearInterval(id)); timers.current = []; };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // The booth's live camera is reused (no second camera open); without one (shoot-on-camera mode) the default webcam is opened.
        const shared = cameraManager.getStream();
        let videoTracks = shared?.getVideoTracks().filter(track => track.readyState === 'live') ?? [];
        if (!videoTracks.length) { ownVideo.current = await navigator.mediaDevices.getUserMedia({ video: true }); videoTracks = ownVideo.current.getVideoTracks(); }
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) { mic.getTracks().forEach(track => track.stop()); return; }
        stream.current = new MediaStream([...videoTracks, ...mic.getAudioTracks()]);
        if (live.current) { live.current.srcObject = new MediaStream(videoTracks); void live.current.play().catch(() => undefined); }
        setReady(true);
      } catch { if (!cancelled) { setPhase('error'); setMessage(th ? 'เปิดกล้องหรือไมโครโฟนไม่ได้ กรุณาแจ้งเจ้าหน้าที่' : 'The camera or microphone could not be opened. Please ask the staff.'); } }
    })();
    return () => {
      cancelled = true; clearTimers();
      if (recorder.current?.state === 'recording') recorder.current.stop();
      // Only the microphone (and a webcam opened here) are stopped; the booth's own camera keeps running.
      stream.current?.getAudioTracks().forEach(track => track.stop());
      ownVideo.current?.getTracks().forEach(track => track.stop());
    };
  }, [th]);
  useEffect(() => () => { if (clipUrl) URL.revokeObjectURL(clipUrl); }, [clipUrl]);

  function start() {
    if (!stream.current) return;
    setPhase('countdown'); setCount(3);
    const voice = loadVoice();
    speakLine('n3', '3', voice);
    let n = 3;
    timers.current.push(window.setInterval(() => {
      n -= 1;
      if (n > 0) { setCount(n); speakLine(`n${n}` as 'n1' | 'n2', String(n), voice); return; }
      clearTimers(); record();
    }, 1000));
  }
  function record() {
    const chunks: Blob[] = [];
    const mime = pickMime();
    const item = new MediaRecorder(stream.current!, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 3_000_000, audioBitsPerSecond: 128_000 });
    item.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    item.onstop = () => {
      clearTimers();
      blob.current = new Blob(chunks, { type: item.mimeType || 'video/webm' });
      setClipUrl(URL.createObjectURL(blob.current)); setPhase('review');
    };
    recorder.current = item; item.start(1000);
    setPhase('recording'); setLeft(settings.seconds);
    speakLine('video', loadVoice().texts.video);
    let remaining = settings.seconds;
    timers.current.push(window.setInterval(() => { remaining -= 1; setLeft(remaining); if (remaining <= 0 && item.state === 'recording') item.stop(); }, 1000));
  }
  function redo() { if (clipUrl) URL.revokeObjectURL(clipUrl); setClipUrl(''); blob.current = null; start(); }
  async function send() {
    if (!blob.current) return;
    setPhase('saving');
    try {
      await window.koko.saveGuestbookMessage(eventId, new Uint8Array(await blob.current.arrayBuffer()));
      setPhase('saved');
      timers.current.push(window.setTimeout(onClose, 3500));
    } catch { setPhase('review'); setMessage(th ? 'บันทึกไม่สำเร็จ ลองอีกครั้ง หรือแจ้งเจ้าหน้าที่' : 'Could not save. Try again or ask the staff.'); }
  }

  return <div className="guestbook" role="dialog" aria-modal="true" aria-label={th ? 'ฝากคำอวยพร' : 'Leave a message'}>
    <p className="guestbook-question">{settings.question || (th ? 'ฝากคำอวยพร' : 'Leave a message')}</p>
    <div className="guestbook-stage">
      <video ref={live} muted playsInline className={`guestbook-live ${phase === 'review' || phase === 'saving' ? 'is-hidden' : ''}`} />
      {(phase === 'review' || phase === 'saving') && clipUrl && <video src={clipUrl} controls autoPlay playsInline className="guestbook-playback" />}
      {phase === 'countdown' && <span className="guestbook-number" aria-live="assertive">{count}</span>}
      {phase === 'recording' && <span className="guestbook-rec" aria-live="polite">● REC {left}s</span>}
      {phase === 'saved' && <span className="guestbook-saved" role="status">{th ? 'ขอบคุณสำหรับคำอวยพร 💛' : 'Thank you for your message 💛'}</span>}
    </div>
    {message && <p className="guestbook-error" role="alert">{message}</p>}
    <div className="guestbook-actions">
      {phase === 'intro' && <><button type="button" className="camera-secondary" onClick={onClose}>{th ? 'ยกเลิก' : 'Cancel'}</button><button type="button" className="primary" onClick={start} disabled={!ready}>{th ? `● เริ่มอัด (สูงสุด ${settings.seconds} วินาที)` : `● Start (up to ${settings.seconds}s)`}</button></>}
      {phase === 'recording' && <button type="button" className="primary" onClick={() => recorder.current?.stop()}>{th ? '■ จบการอัด' : '■ Finish'}</button>}
      {phase === 'review' && <><button type="button" className="camera-secondary" onClick={onClose}>{th ? 'ไม่ส่ง' : 'Discard'}</button><button type="button" className="camera-secondary" onClick={redo}>{th ? 'อัดใหม่' : 'Record again'}</button><button type="button" className="primary" onClick={() => void send()}>{th ? 'ส่งคำอวยพร' : 'Send message'}</button></>}
      {phase === 'saving' && <span role="status">{th ? 'กำลังบันทึก…' : 'Saving…'}</span>}
      {phase === 'error' && <button type="button" className="primary" onClick={onClose}>{th ? 'ปิด' : 'Close'}</button>}
    </div>
  </div>;
}
