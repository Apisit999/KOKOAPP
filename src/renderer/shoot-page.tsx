import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { submitAutoPrint } from './print-rotation';
import type { GuestDisplayPayload, PhotoRecord, SavedPhoto } from '../shared/contract';
import { printGuestReceipt } from './receipt';
import { AUTO_MODE_KEY, normalizeAutoMode } from '../shared/auto-mode';
import { cameraManager } from './ui-common';
import { applyTemplateLook, drawComposition, loadSavedTemplates, printableSheet, type GuestTemplate } from './templates';
import { swapBackground } from './camera/background-swap';
import { addFaceProps, startLiveFaceProps } from './camera/face-tracking';
import { aiStyleErrorText, applyAiStyle } from './camera/ai-style-apply';
import { confirmDialog } from './touch';
import { friendlyErrorText } from './error-text';
import { eventPrinted, loadPrintLimits, recordEventPrints } from './print-limits-store';
import { allowedCopies, printsLeft } from '../shared/print-limits';
import { GuestFormDialog, loadGuestForm, stampSignature } from './guest-form-ui';
import type { GuestAnswers } from '../shared/guest-form';

/**
 * On-site shooting, operator-driven: pick a prepared frame, press shoot, a 3-second countdown, look at the photo, keep it or
 * take it again, until every window of the frame is filled. Then the finished picture, choose how many copies, print.
 * Photos stay in memory until the round is finished, so a retake never leaves a stray photo in the library.
 */
type Step = 'frame' | 'shoot' | 'done';
const COUNTDOWN = 3;
const loadAutoMode = () => { try { return normalizeAutoMode(JSON.parse(localStorage.getItem(AUTO_MODE_KEY) ?? 'null')); } catch { return normalizeAutoMode(null); } };
const photoTemplates = () => loadSavedTemplates().filter(t => (t.mediaMode ?? 'photo') === 'photo');

type Props = {
  th: boolean; storageReady: boolean; onCapture: (photo: SavedPhoto) => Promise<void> | void; onOpenTemplates: () => void; onOpenPrinting: () => void;
  eventId: string | null; eventName: string | null; receiptMessage: string | null; guestDisplayActive: boolean; onOpenGuestDisplay: () => void;
};

export function ShootPage({ th, storageReady, onCapture, onOpenTemplates, onOpenPrinting, eventId, eventName, receiptMessage, guestDisplayActive, onOpenGuestDisplay }: Props) {
  const t = (thai: string, english: string) => (th ? thai : english);
  const [step, setStep] = useState<Step>('frame');
  const [templates] = useState<GuestTemplate[]>(photoTemplates);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [template, setTemplate] = useState<GuestTemplate | null>(null);
  const [shots, setShots] = useState<(Blob | null)[]>([]);
  const [urls, setUrls] = useState<(string | null)[]>([]);
  const [current, setCurrent] = useState(0);
  const [review, setReview] = useState<{ blob: Blob; url: string } | null>(null);
  const [tick, setTick] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  const [snapping, setSnapping] = useState(false);
  /** Window being shot again after all were filled (null = showing the finished set). */
  const [redo, setRedo] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [result, setResult] = useState<{ url: string; bytes: Uint8Array } | null>(null);
  const [copies, setCopies] = useState(1);
  const [printed, setPrinted] = useState(0);
  const [sessionId, setSessionId] = useState('');
  const [share, setShare] = useState<{ url: string; qr: string } | null>(null);
  const [cloud, setCloud] = useState<'idle' | 'uploading' | 'done' | 'offline'>('idle');
  const video = useRef<HTMLVideoElement | null>(null);
  const propsCanvas = useRef<HTMLCanvasElement | null>(null);
  // AR face props follow the faces on the live picture while shooting.
  const livePropKey = step === 'shoot' ? template?.faceProps?.join(',') ?? '' : '';
  useEffect(() => {
    if (!livePropKey || !cameraReady || !video.current || !propsCanvas.current) return;
    return startLiveFaceProps(video.current, propsCanvas.current, livePropKey.split(',') as NonNullable<GuestTemplate['faceProps']>);
  }, [livePropKey, cameraReady]);
  const shooting = useRef(false);
  /** The guest form (agreement / PDPA, questions, signature) is filled before the frame opens, when the owner turned it on. */
  const [formFor, setFormFor] = useState<GuestTemplate | null>(null);
  const answers = useRef<GuestAnswers | null>(null);
  const auto = loadAutoMode();
  const limits = loadPrintLimits();
  const [eventUsed, setEventUsed] = useState(() => eventPrinted(eventId));
  useEffect(() => setEventUsed(eventPrinted(eventId)), [eventId, step]);
  const left = printsLeft(limits, printed, eventUsed);
  // Keep the chosen number inside what is still allowed.
  useEffect(() => { setCopies(c => Math.max(1, Math.min(c, Math.max(1, left)))); }, [left]);

  // Thumbnails of the prepared frames, drawn by the same code that makes the final picture.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const next: Record<string, string> = {};
      for (const item of templates) {
        try { const canvas = document.createElement('canvas'); await drawComposition(canvas, [], item, th); next[item.id] = canvas.toDataURL('image/jpeg', 0.7); } catch { /* the name still shows */ }
      }
      if (alive) setThumbs(next);
    })();
    return () => { alive = false; };
  }, [templates, th]);

  // Camera: the one chosen on the Capture page (the camera manager remembers it), shown full size.
  useEffect(() => {
    if (step !== 'shoot') return;
    let alive = true;
    void (async () => {
      try {
        const stream = cameraManager.getStream() ?? await cameraManager.connect();
        if (!alive || !stream || !video.current) return;
        await cameraManager.startPreview(video.current, stream);
        setCameraReady(true);
      } catch { if (alive) setMessage(t('เปิดกล้องไม่ได้ ตรวจการเชื่อมต่อกล้องที่หน้า "ถ่ายภาพ"', 'Could not open the camera. Check it on the Capture page.')); }
    })();
    return () => { alive = false; setCameraReady(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // Guest display (second screen): live camera while shooting, the big countdown, the photo just taken, then the finished picture and its QR.
  const reviewUrl = review?.url ?? '';
  useEffect(() => {
    if (!guestDisplayActive) return;
    const base: GuestDisplayPayload = { language: th ? 'th' : 'en', eventName: eventName ?? '', status: 'ready', mediaMode: 'photo', countdown: null, resultCount: shots.filter(Boolean).length, previewDataUrl: '', qrDataUrl: '', message: '' };
    const send = (payload: GuestDisplayPayload) => void window.koko.publishGuestDisplay(payload).catch(() => undefined);
    const still = async (url: string) => {
      const image = await createImageBitmap(await (await fetch(url)).blob());
      const canvas = document.createElement('canvas'); const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
      canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
      canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height); image.close();
      return canvas.toDataURL('image/jpeg', 0.8);
    };
    if (step === 'frame') { send({ ...base, message: t('รอสักครู่ ช่างภาพกำลังเตรียมกรอบรูป', 'One moment, the photographer is choosing the frame.') }); return; }
    if (step === 'done') {
      if (!result) return;
      void still(result.url).then(preview => send({ ...base, status: 'review', previewDataUrl: preview, qrDataUrl: share?.qr ?? '', message: share ? '' : t('กำลังเตรียมลิงก์รับรูป…', 'Preparing your photo link…') }));
      return;
    }
    if (reviewUrl) { void still(reviewUrl).then(preview => send({ ...base, status: 'capturing', previewDataUrl: preview, message: t('รูปนี้โอเคไหม?', 'How does this one look?') })); return; }
    // Live camera, about 6 frames a second.
    const v = video.current; const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 540; const ctx = canvas.getContext('2d');
    let busySend = false;
    const timer = window.setInterval(() => {
      if (!v || !ctx || busySend || !v.videoWidth) return;
      busySend = true;
      const scale = Math.min(canvas.width / v.videoWidth, canvas.height / v.videoHeight); const w = v.videoWidth * scale, h = v.videoHeight * scale;
      ctx.fillStyle = '#080808'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.save(); ctx.translate(canvas.width, 0); ctx.scale(-1, 1); ctx.drawImage(v, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h); ctx.restore();
      send({ ...base, status: tick !== null ? 'countdown' : 'ready', countdown: tick, previewDataUrl: canvas.toDataURL('image/jpeg', 0.6), message: tick !== null ? '' : t(`รูปที่ ${current + 1} จาก ${shots.length}`, `Photo ${current + 1} of ${shots.length}`) });
      busySend = false;
    }, 160);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestDisplayActive, step, tick, reviewUrl, current, result, share, th, eventName]);

  const reset = useCallback(() => {
    setUrls(list => { list.forEach(u => u && URL.revokeObjectURL(u)); return []; });
    setReview(r => { if (r) URL.revokeObjectURL(r.url); return null; });
    setResult(r => { if (r) URL.revokeObjectURL(r.url); return null; });
    setShots([]); setCurrent(0); setPrinted(0); setCopies(1); setMessage(''); setShare(null); setSessionId(''); setCloud('idle'); setStep('frame'); answers.current = null;
  }, []);

  function chooseFrame(item: GuestTemplate) {
    if (storageReady && loadGuestForm().enabled && !answers.current) { setFormFor(item); return; }
    if (!storageReady) { setMessage(t('เลือกโฟลเดอร์เก็บภาพก่อน (หน้า "เริ่มงาน")', 'Choose a photo storage folder first (Start page).')); return; }
    setTemplate(item); setShots(Array(item.count).fill(null)); setUrls(Array(item.count).fill(null)); setCurrent(0); setReview(null); setMessage(''); setStep('shoot');
  }

  async function shoot() {
    if (!template || shooting.current || review || !video.current || !cameraReady) return;
    shooting.current = true; setMessage('');
    try {
      for (let value = COUNTDOWN; value > 0; value--) { setTick(value); await new Promise(r => setTimeout(r, 1000)); }
      setTick(null); setSnapping(true);
      let blob = await cameraManager.captureStill(video.current);
      setFlash(true); window.setTimeout(() => setFlash(false), 220);
      if (template.greenScreen) { try { blob = (await swapBackground(blob, template.greenScreen)).blob; } catch { /* keep the original */ } }
      if (template.aiStyle) { setMessage(t('กำลังแปลงภาพด้วย AI…', 'Applying the AI style…')); try { blob = await applyAiStyle(blob, template.aiStyle); setMessage(''); } catch (error) { setMessage(aiStyleErrorText(error, th)); } }
      if (template.faceProps?.length) { try { blob = (await addFaceProps(blob, template.faceProps)).blob; } catch { /* keep the photo without props */ } }
      setReview({ blob, url: URL.createObjectURL(blob) });
    } catch { setTick(null); setMessage(t('ถ่ายไม่สำเร็จ ลองกดถ่ายอีกครั้ง', 'Could not take the photo. Press shoot again.')); }
    finally { shooting.current = false; setSnapping(false); }
  }
  function retake() { setReview(r => { if (r) URL.revokeObjectURL(r.url); return null; }); }
  function keep() {
    if (!review || !template) return;
    const index = current;
    setShots(list => list.map((b, i) => (i === index ? review.blob : b)));
    setUrls(list => list.map((u, i) => { if (i === index) { if (u) URL.revokeObjectURL(u); return review.url; } return u; }));
    setReview(null); setRedo(null);
    // Next empty window; stay put when all are filled.
    const filled = shots.map((b, i) => (i === index ? review.blob : b));
    const nextEmpty = filled.findIndex((b, i) => !b && i > index);
    const firstEmpty = filled.findIndex(b => !b);
    setCurrent(nextEmpty >= 0 ? nextEmpty : firstEmpty >= 0 ? firstEmpty : index);
  }

  const complete = shots.length > 0 && shots.every(Boolean);
  // Every window filled: go straight to the finished picture and printing.
  // The program window goes full screen while shooting and back afterwards.
  useEffect(() => {
    if (step !== 'shoot') return;
    let keepFullscreen = false;
    void window.koko.getStatus().then(status => { keepFullscreen = status.settings.fullscreen || status.guestModeActive; }).catch(() => undefined);
    void window.koko.setFullscreen(true).catch(() => undefined);
    const overflow = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = overflow; if (!keepFullscreen) void window.koko.setFullscreen(false).catch(() => undefined); };
  }, [step]);
  async function exitShoot() {
    if (await confirmDialog({ title: t('ยกเลิกรอบนี้?', 'Cancel this round?'), detail: t('รูปที่ถ่ายไว้ในรอบนี้จะหายไป', 'The photos taken in this round will be lost.'), confirm: t('ยกเลิกรอบ', 'Cancel round'), cancel: t('ถ่ายต่อ', 'Keep shooting'), danger: true })) reset();
  }

  /** Saves the kept photos as one round, then makes the finished picture exactly as it will be printed. */
  async function finish() {
    if (!template || !complete || busy) return;
    setBusy(true); setMessage('');
    try {
      const grant = await window.koko.beginCapture(template.count, template, 'photo');
      if (answers.current) void window.koko.saveGuestAnswers(grant.sessionId, answers.current).catch(() => setMessage(t('บันทึกคำตอบของแขกไม่สำเร็จ', 'Could not save the guest answers.')));
      const records: PhotoRecord[] = [];
      for (const shot of shots as Blob[]) {
        // The template look goes onto each photo before saving, so the photos in the cloud / QR page match the print.
        let blob = shot; try { blob = await applyTemplateLook(shot, template); } catch { /* keep the untouched photo */ }
        const saved = await window.koko.savePhoto(new Uint8Array(await blob.arrayBuffer()), grant.authorizationId);
        try { await onCapture(saved); } catch { /* the photo is saved; the library refresh can catch up */ }
        records.push((await window.koko.readPhoto(saved.id)).photo);
      }
      // A round goes capturing -> review -> confirmed; the guest link only opens once it is past capturing.
      await window.koko.completeCaptureSession(grant.sessionId, 'review');
      const canvas = document.createElement('canvas');
      await drawComposition(canvas, records, template, th, { lookApplied: true });
      if (answers.current?.signature && loadGuestForm().signatureOnPhoto) await stampSignature(canvas, answers.current.signature, template.background);
      // The finished picture goes into the library and the guest's QR page too (not only on paper).
      try { const jpeg = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.94)); await window.koko.saveComposition(new Uint8Array(await jpeg.arrayBuffer()), grant.sessionId); } catch { setMessage(t('บันทึกรูปแล้ว แต่เก็บสำเนารูปที่จัดเสร็จไม่สำเร็จ', 'Photos saved, but the copy of the finished picture was not.')); }
      await window.koko.completeCaptureSession(grant.sessionId, 'confirmed');
      setSessionId(grant.sessionId); void uploadAndLink(grant.sessionId);
      const sheet = printableSheet(canvas, template, auto.stripTwoUp);
      const blob = await new Promise<Blob>((resolve, reject) => sheet.toBlob(b => (b ? resolve(b) : reject(new Error('encode'))), 'image/png'));
      setResult({ url: URL.createObjectURL(blob), bytes: new Uint8Array(await blob.arrayBuffer()) });
      setStep('done');
    } catch (error) { setMessage(error instanceof Error ? friendlyErrorText(error.message, th) : t('บันทึกรอบนี้ไม่สำเร็จ', 'Could not save this round.')); }
    finally { setBusy(false); }
  }

  /** Uploads the round (cloud plan or the booth's own gallery) and shows the guest link as a QR code. */
  async function uploadAndLink(id: string) {
    setCloud('uploading');
    try {
      const result = await window.koko.syncPhotoCloudSession(id);
      if (result.shareUrl) {
        setShare({ url: result.shareUrl, qr: await QRCode.toDataURL(result.shareUrl, { errorCorrectionLevel: 'M', margin: 1, width: 420 }) });
        setCloud(result.mediaCount > 0 && result.uploadedCount === result.mediaCount ? 'done' : 'uploading');
        void window.koko.getReceiptSettings().then(value => { if (value.autoPrint) void printReceipt(id); }).catch(() => undefined);
      } else setCloud('offline');
    } catch { setCloud('offline'); }
  }
  async function printReceipt(id = sessionId) {
    if (!id) return;
    try { await printGuestReceipt(id, { name: eventName, receiptMessage }, th); setMessage(t('พิมพ์ใบเสร็จ QR แล้ว', 'QR receipt printed.')); }
    catch (error) { setMessage(error instanceof Error ? error.message : t('พิมพ์ใบเสร็จไม่สำเร็จ', 'Could not print the receipt.')); }
  }

  async function print() {
    if (!result || busy) return;
    const count = allowedCopies(limits, copies, printed, eventPrinted(eventId));
    if (count < 1) { setMessage(t('พิมพ์ครบตามที่จำกัดไว้แล้ว', 'The print limit has been reached.')); return; }
    setBusy(true); setMessage('');
    try {
      const usedPrinter = await submitAutoPrint(result.bytes, auto, count);
      recordEventPrints(eventId, count); setEventUsed(eventPrinted(eventId));
      if (sessionId) void window.koko.reportPrints(sessionId, count).catch(() => undefined);
      setPrinted(n => n + count);
      setMessage(t(`ส่งพิมพ์ ${count} ใบแล้ว${usedPrinter && usedPrinter !== '__koko_simulated_printer__' ? ` ไปที่ ${usedPrinter}` : ''}`, `Sent ${count} ${count === 1 ? 'copy' : 'copies'} to print${usedPrinter && usedPrinter !== '__koko_simulated_printer__' ? ` on ${usedPrinter}` : ''}.`));
    } catch (error) { setMessage(error instanceof Error ? error.message : t('พิมพ์ไม่สำเร็จ', 'Printing failed.')); }
    finally { setBusy(false); }
  }

  // Keyboard for the operator: Space = shoot / keep, R = retake.
  useEffect(() => {
    if (step !== 'shoot') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); if (review) keep(); else if (!complete || redo !== null) void shoot(); }
      else if (e.key === 'r' || e.key === 'R') retake();
      else if (e.key === 'Escape') void exitShoot();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (step === 'frame') return <section className="shoot-page">
    <header className="shoot-head"><h1>{t('ถ่ายหน้างาน', 'On-site shoot')}</h1><p className="lead">{t('เลือกกรอบที่เตรียมไว้ แล้วเริ่มถ่ายทีละรูป', 'Pick a prepared frame, then shoot one photo at a time.')}</p>
      <p className="shoot-display">{guestDisplayActive ? t('จอแขกเปิดอยู่: แขกจะเห็นกล้อง การนับถอยหลัง และ QR', 'Guest screen on: guests see the camera, the countdown and the QR.') : <button className="camera-secondary" onClick={onOpenGuestDisplay}>{t('เปิดจอแขก (จอที่สอง)', 'Open guest screen (second display)')}</button>}</p></header>
    {message && <p className="shoot-message" role="alert">{message}</p>}
    {templates.length === 0
      ? <div className="shoot-empty"><p>{t('ยังไม่มีกรอบรูป สร้างกรอบในหน้าเทมเพลตก่อน', 'No frames yet. Make one on the Templates page first.')}</p><button className="primary" onClick={onOpenTemplates}>{t('ไปหน้าเทมเพลต', 'Open Templates')}</button></div>
      : <div className="shoot-frames">{templates.map(item => <button key={item.id} className="shoot-frame" onClick={() => chooseFrame(item)}>
          {thumbs[item.id] ? <img src={thumbs[item.id]} alt="" /> : <span className="shoot-frame-blank" />}
          <b>{item.name}</b><small>{t(`${item.count} รูป`, `${item.count} ${item.count === 1 ? 'photo' : 'photos'}`)}</small></button>)}</div>}
    {formFor && <GuestFormDialog th={th} form={loadGuestForm()} onCancel={() => setFormFor(null)} onDone={given => { const item = formFor; answers.current = given; setFormFor(null); chooseFrame(item); }} />}
  </section>;

  if (step === 'done' && result) return <section className="shoot-page shoot-done">
    <div className="shoot-result"><img src={result.url} alt={t('รูปที่จะพิมพ์', 'Picture to print')} /></div>
    <aside className="shoot-print">
      <h2>{t('พิมพ์รูป', 'Print')}</h2>
      <p className="shoot-printer">{auto.printerName === '__koko_simulated_printer__' ? t('เครื่องพิมพ์จำลอง (ทดสอบ ไม่ออกกระดาษ)', 'Simulated printer (test, no paper)') : auto.printerName ? t(`เครื่องพิมพ์: ${auto.printerName}`, `Printer: ${auto.printerName}`) : t('ยังไม่ได้เลือกเครื่องพิมพ์ (จะถามทุกครั้ง)', 'No printer chosen (you will be asked each time).')} · {auto.paper}</p>
      <button className="shoot-link" onClick={onOpenPrinting}>{t('ตั้งค่าเครื่องพิมพ์และกระดาษ', 'Printer and paper settings')}</button>
      <div className="shoot-copies" role="group" aria-label={t('จำนวนใบ', 'Copies')}>
        <button onClick={() => setCopies(c => Math.max(1, c - 1))} aria-label={t('ลดจำนวน', 'Fewer')}>−</button>
        <output aria-live="polite">{copies}<small>{t('ใบ', copies === 1 ? 'copy' : 'copies')}</small></output>
        <button onClick={() => setCopies(c => Math.min(Math.max(1, left), c + 1))} disabled={copies >= left} aria-label={t('เพิ่มจำนวน', 'More')}>+</button>
      </div>
      <button className="primary shoot-print-button" disabled={busy || left < 1} onClick={() => void print()}>{busy ? t('กำลังส่งพิมพ์…', 'Sending…') : left < 1 ? t('พิมพ์ครบตามที่จำกัดแล้ว', 'Print limit reached') : t(`พิมพ์ ${copies} ใบ`, `Print ${copies}`)}</button>
      <p className="shoot-printer">{t(`รอบนี้พิมพ์ได้อีก ${left === Infinity ? '-' : left} ใบ`, `${left} more allowed this round`)}{limits.perEvent ? t(` · งานนี้ใช้ไป ${eventUsed}/${limits.perEvent}`, ` · event ${eventUsed}/${limits.perEvent}`) : ''}</p>
      <div className="shoot-share">
        {share ? <><img src={share.qr} alt={t('QR รับรูป', 'QR code for the photos')} /><div><b>{t('ให้แขกสแกนรับรูป', 'Guests scan to get the photos')}</b><small>{cloud === 'done' ? t('อัปโหลดครบแล้ว', 'All uploaded') : t('กำลังอัปโหลด…', 'Uploading…')}</small><button className="camera-secondary" onClick={() => void printReceipt()}>{t('พิมพ์ใบเสร็จ QR', 'Print QR receipt')}</button></div></>
          : <p>{cloud === 'offline' ? t('ไม่มีลิงก์รับรูป (แพ็กเกจนี้ไม่มีอัลบั้มออนไลน์ หรือยังไม่ได้เปิดแกลเลอรีของแขก)', 'No guest link (no online album on this plan, or the guest gallery is off).') : t('กำลังเตรียมลิงก์รับรูป…', 'Preparing the guest link…')}</p>}
      </div>
      {printed > 0 && <p className="shoot-printed">{t(`พิมพ์ไปแล้ว ${printed} ใบ`, `${printed} printed so far`)}</p>}
      {message && <p className="shoot-message" role="status">{message}</p>}
      <button className="camera-secondary" onClick={reset}>{t('เริ่มรอบใหม่', 'Start a new round')}</button>
    </aside>
  </section>;

  // Shooting faces the guests: the whole screen is the camera, with only the shutter (or keep / retake after each photo).
  return <section className="shoot-full" aria-label={t('ถ่ายภาพ', 'Shooting')}>
    <video ref={video} className="shoot-video" playsInline muted autoPlay />
    {livePropKey && <canvas ref={propsCanvas} className="shoot-video face-props-live" aria-hidden="true" />}
    {review && <img className="shoot-review" src={review.url} alt={t('รูปที่เพิ่งถ่าย', 'Photo just taken')} />}
    {tick !== null && <div className="shoot-tick" key={tick}>{tick}</div>}
    {flash && <div className="shoot-flash" />}
    <ol className="shoot-dots" aria-label={t(`รูปที่ ${current + 1} จาก ${shots.length}`, `Photo ${current + 1} of ${shots.length}`)}>{shots.map((b, i) => <li key={i} className={b ? 'done' : i === current ? 'now' : ''} />)}</ol>
    <button className="shoot-exit" aria-label={t('ออก (Esc)', 'Exit (Esc)')} onClick={() => void exitShoot()}>×</button>
    {message && <p className="shoot-full-message" role="alert">{message}</p>}
    {complete && redo === null && !review && !busy && tick === null && !snapping && <div className="shoot-check" role="group" aria-label={t('รูปครบแล้ว', 'All photos taken')}>
      <p>{t('ครบแล้ว! แตะรูปที่อยากถ่ายใหม่ หรือไปพิมพ์ได้เลย', 'All done! Tap a photo to take it again, or go to print.')}</p>
      <div className="shoot-check-row">{urls.map((url, index) => url && <button key={index} onClick={() => { setRedo(index); setCurrent(index); }} aria-label={t(`ถ่ายรูปที่ ${index + 1} ใหม่`, `Retake photo ${index + 1}`)}><img src={url} alt="" /><span>{t(`ถ่ายรูปที่ ${index + 1} ใหม่`, `Retake ${index + 1}`)}</span></button>)}</div>
      <button className="shoot-pill" onClick={() => void finish()}>{message ? t('บันทึกอีกครั้ง แล้วไปพิมพ์', 'Save again and print') : t('เสร็จแล้ว ไปพิมพ์', 'Done, go to print')}</button>
    </div>}
    <div className="shoot-full-controls">
      {review
        ? <><button className="shoot-pill ghost" onClick={retake}>{t('ถ่ายใหม่', 'Retake')}</button><button className="shoot-pill" onClick={keep}>{t('ใช้รูปนี้', 'Use this photo')}</button></>
        : busy ? <p className="shoot-full-busy">{t('กำลังจัดรูป…', 'Making your picture…')}</p>
        : snapping ? <p className="shoot-full-busy">{t('แชะ! กำลังถ่าย…', 'Snap! Taking the photo…')}</p>
        : complete && redo === null ? null
        : tick === null && <button className="shoot-shutter-round" disabled={!cameraReady} onClick={() => void shoot()} aria-label={t('ถ่าย', 'Shoot')}><span>{t('ถ่าย', 'Shoot')}</span></button>}
    </div>
  </section>;
}
