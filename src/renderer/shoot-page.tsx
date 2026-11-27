import { useCallback, useEffect, useRef, useState } from 'react';
import type { PhotoRecord, SavedPhoto } from '../shared/contract';
import { AUTO_MODE_KEY, normalizeAutoMode } from '../shared/auto-mode';
import { cameraManager } from './ui-common';
import { drawComposition, loadSavedTemplates, printableSheet, type GuestTemplate } from './templates';
import { swapBackground } from './camera/background-swap';

/**
 * On-site shooting, operator-driven: pick a prepared frame, press shoot, a 3-second countdown, look at the photo, keep it or
 * take it again, until every window of the frame is filled. Then the finished picture, choose how many copies, print.
 * Photos stay in memory until the round is finished, so a retake never leaves a stray photo in the library.
 */
type Step = 'frame' | 'shoot' | 'done';
const COUNTDOWN = 3;
const loadAutoMode = () => { try { return normalizeAutoMode(JSON.parse(localStorage.getItem(AUTO_MODE_KEY) ?? 'null')); } catch { return normalizeAutoMode(null); } };
const photoTemplates = () => loadSavedTemplates().filter(t => (t.mediaMode ?? 'photo') === 'photo');

export function ShootPage({ th, storageReady, onCapture, onOpenTemplates, onOpenPrinting }: { th: boolean; storageReady: boolean; onCapture: (photo: SavedPhoto) => Promise<void> | void; onOpenTemplates: () => void; onOpenPrinting: () => void }) {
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
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [result, setResult] = useState<{ url: string; bytes: Uint8Array } | null>(null);
  const [copies, setCopies] = useState(1);
  const [printed, setPrinted] = useState(0);
  const video = useRef<HTMLVideoElement | null>(null);
  const shooting = useRef(false);
  const auto = loadAutoMode();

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

  const reset = useCallback(() => {
    setUrls(list => { list.forEach(u => u && URL.revokeObjectURL(u)); return []; });
    setReview(r => { if (r) URL.revokeObjectURL(r.url); return null; });
    setResult(r => { if (r) URL.revokeObjectURL(r.url); return null; });
    setShots([]); setCurrent(0); setPrinted(0); setCopies(1); setMessage(''); setStep('frame');
  }, []);

  function chooseFrame(item: GuestTemplate) {
    if (!storageReady) { setMessage(t('เลือกโฟลเดอร์เก็บภาพก่อน (หน้า "เริ่มงาน")', 'Choose a photo storage folder first (Start page).')); return; }
    setTemplate(item); setShots(Array(item.count).fill(null)); setUrls(Array(item.count).fill(null)); setCurrent(0); setReview(null); setMessage(''); setStep('shoot');
  }

  async function shoot() {
    if (!template || shooting.current || review || !video.current || !cameraReady) return;
    shooting.current = true; setMessage('');
    try {
      for (let value = COUNTDOWN; value > 0; value--) { setTick(value); await new Promise(r => setTimeout(r, 1000)); }
      setTick(null);
      let blob = await cameraManager.captureStill(video.current);
      setFlash(true); window.setTimeout(() => setFlash(false), 220);
      if (template.greenScreen) { try { blob = (await swapBackground(blob, template.greenScreen)).blob; } catch { /* keep the original */ } }
      setReview({ blob, url: URL.createObjectURL(blob) });
    } catch { setTick(null); setMessage(t('ถ่ายไม่สำเร็จ ลองกดถ่ายอีกครั้ง', 'Could not take the photo. Press shoot again.')); }
    finally { shooting.current = false; }
  }
  function retake() { setReview(r => { if (r) URL.revokeObjectURL(r.url); return null; }); }
  function keep() {
    if (!review || !template) return;
    const index = current;
    setShots(list => list.map((b, i) => (i === index ? review.blob : b)));
    setUrls(list => list.map((u, i) => { if (i === index) { if (u) URL.revokeObjectURL(u); return review.url; } return u; }));
    setReview(null);
    // Next empty window; stay put when all are filled.
    const filled = shots.map((b, i) => (i === index ? review.blob : b));
    const nextEmpty = filled.findIndex((b, i) => !b && i > index);
    const firstEmpty = filled.findIndex(b => !b);
    setCurrent(nextEmpty >= 0 ? nextEmpty : firstEmpty >= 0 ? firstEmpty : index);
  }
  function selectWindow(index: number) { if (shooting.current) return; retake(); setCurrent(index); }

  const complete = shots.length > 0 && shots.every(Boolean);

  /** Saves the kept photos as one round, then makes the finished picture exactly as it will be printed. */
  async function finish() {
    if (!template || !complete || busy) return;
    setBusy(true); setMessage('');
    try {
      const grant = await window.koko.beginCapture(template.count, template, 'photo');
      const records: PhotoRecord[] = [];
      for (const blob of shots as Blob[]) {
        const saved = await window.koko.savePhoto(new Uint8Array(await blob.arrayBuffer()), grant.authorizationId);
        try { await onCapture(saved); } catch { /* the photo is saved; the library refresh can catch up */ }
        records.push((await window.koko.readPhoto(saved.id)).photo);
      }
      await window.koko.completeCaptureSession(grant.sessionId, 'confirmed').catch(() => undefined);
      const canvas = document.createElement('canvas');
      await drawComposition(canvas, records, template, th);
      const sheet = printableSheet(canvas, template, auto.stripTwoUp);
      const blob = await new Promise<Blob>((resolve, reject) => sheet.toBlob(b => (b ? resolve(b) : reject(new Error('encode'))), 'image/png'));
      setResult({ url: URL.createObjectURL(blob), bytes: new Uint8Array(await blob.arrayBuffer()) });
      setStep('done');
    } catch (error) { setMessage(error instanceof Error ? error.message : t('บันทึกรอบนี้ไม่สำเร็จ', 'Could not save this round.')); }
    finally { setBusy(false); }
  }

  async function print() {
    if (!result || busy) return;
    setBusy(true); setMessage('');
    try {
      await window.koko.submitPrintImage(result.bytes, { printerName: auto.printerName, paper: auto.paper, landscape: auto.landscape, copies });
      setPrinted(n => n + copies);
      setMessage(t(`ส่งพิมพ์ ${copies} ใบแล้ว${auto.printerName ? ` ไปที่ ${auto.printerName}` : ''}`, `Sent ${copies} ${copies === 1 ? 'copy' : 'copies'} to print${auto.printerName ? ` on ${auto.printerName}` : ''}.`));
    } catch (error) { setMessage(error instanceof Error ? error.message : t('พิมพ์ไม่สำเร็จ', 'Printing failed.')); }
    finally { setBusy(false); }
  }

  // Keyboard for the operator: Space = shoot / keep, R = retake.
  useEffect(() => {
    if (step !== 'shoot') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); if (review) keep(); else if (!complete) void shoot(); }
      else if (e.key === 'r' || e.key === 'R') retake();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (step === 'frame') return <section className="shoot-page">
    <header className="shoot-head"><h1>{t('ถ่ายหน้างาน', 'On-site shoot')}</h1><p className="lead">{t('เลือกกรอบที่เตรียมไว้ แล้วเริ่มถ่ายทีละรูป', 'Pick a prepared frame, then shoot one photo at a time.')}</p></header>
    {message && <p className="shoot-message" role="alert">{message}</p>}
    {templates.length === 0
      ? <div className="shoot-empty"><p>{t('ยังไม่มีกรอบรูป สร้างกรอบในหน้าเทมเพลตก่อน', 'No frames yet. Make one on the Templates page first.')}</p><button className="primary" onClick={onOpenTemplates}>{t('ไปหน้าเทมเพลต', 'Open Templates')}</button></div>
      : <div className="shoot-frames">{templates.map(item => <button key={item.id} className="shoot-frame" onClick={() => chooseFrame(item)}>
          {thumbs[item.id] ? <img src={thumbs[item.id]} alt="" /> : <span className="shoot-frame-blank" />}
          <b>{item.name}</b><small>{t(`${item.count} รูป`, `${item.count} ${item.count === 1 ? 'photo' : 'photos'}`)}</small></button>)}</div>}
  </section>;

  if (step === 'done' && result) return <section className="shoot-page shoot-done">
    <div className="shoot-result"><img src={result.url} alt={t('รูปที่จะพิมพ์', 'Picture to print')} /></div>
    <aside className="shoot-print">
      <h2>{t('พิมพ์รูป', 'Print')}</h2>
      <p className="shoot-printer">{auto.printerName ? t(`เครื่องพิมพ์: ${auto.printerName}`, `Printer: ${auto.printerName}`) : t('ยังไม่ได้เลือกเครื่องพิมพ์ (จะถามทุกครั้ง)', 'No printer chosen (you will be asked each time).')} · {auto.paper}</p>
      <button className="shoot-link" onClick={onOpenPrinting}>{t('ตั้งค่าเครื่องพิมพ์และกระดาษ', 'Printer and paper settings')}</button>
      <div className="shoot-copies" role="group" aria-label={t('จำนวนใบ', 'Copies')}>
        <button onClick={() => setCopies(c => Math.max(1, c - 1))} aria-label={t('ลดจำนวน', 'Fewer')}>−</button>
        <output aria-live="polite">{copies}<small>{t('ใบ', copies === 1 ? 'copy' : 'copies')}</small></output>
        <button onClick={() => setCopies(c => Math.min(10, c + 1))} aria-label={t('เพิ่มจำนวน', 'More')}>+</button>
      </div>
      <button className="primary shoot-print-button" disabled={busy} onClick={() => void print()}>{busy ? t('กำลังส่งพิมพ์…', 'Sending…') : t(`พิมพ์ ${copies} ใบ`, `Print ${copies}`)}</button>
      {printed > 0 && <p className="shoot-printed">{t(`พิมพ์ไปแล้ว ${printed} ใบ`, `${printed} printed so far`)}</p>}
      {message && <p className="shoot-message" role="status">{message}</p>}
      <button className="camera-secondary" onClick={reset}>{t('เริ่มรอบใหม่', 'Start a new round')}</button>
    </aside>
  </section>;

  return <section className="shoot-page shoot-live">
    <div className="shoot-stage">
      <video ref={video} className="shoot-video" playsInline muted autoPlay />
      {review && <img className="shoot-review" src={review.url} alt={t('รูปที่เพิ่งถ่าย', 'Photo just taken')} />}
      {tick !== null && <div className="shoot-tick" key={tick}>{tick}</div>}
      {flash && <div className="shoot-flash" />}
      <p className="shoot-badge">{template?.name} · {t(`ช่องที่ ${current + 1} จาก ${shots.length}`, `Window ${current + 1} of ${shots.length}`)}</p>
    </div>
    <div className="shoot-strip" role="list">{urls.map((url, index) => <button role="listitem" key={index} className={`shoot-slot ${index === current ? 'on' : ''} ${url ? 'filled' : ''}`} onClick={() => selectWindow(index)} aria-label={t(`ช่อง ${index + 1}${url ? ' (ถ่ายแล้ว แตะเพื่อถ่ายใหม่)' : ''}`, `Window ${index + 1}${url ? ' (taken, tap to retake)' : ''}`)}>
      {url ? <img src={url} alt="" /> : <span>{index + 1}</span>}{url && <i aria-hidden>✓</i>}</button>)}</div>
    {message && <p className="shoot-message" role="alert">{message}</p>}
    <div className="shoot-controls">
      <button className="camera-secondary" onClick={() => { if (window.confirm(t('ยกเลิกรอบนี้? รูปที่ถ่ายไว้จะหายไป', 'Cancel this round? The photos taken so far will be lost.'))) reset(); }}>{t('เปลี่ยนกรอบ', 'Change frame')}</button>
      {review
        ? <><button className="camera-secondary shoot-big" onClick={retake}>{t('ถ่ายใหม่', 'Retake')}</button><button className="primary shoot-big" onClick={keep}>{t('ใช้รูปนี้', 'Use this photo')}</button></>
        : complete
          // Every window filled: finish, or take the selected window again (tap a photo in the strip to choose it).
          ? <><button className="camera-secondary shoot-big" disabled={!cameraReady || tick !== null || busy} onClick={() => void shoot()}>{tick !== null ? t('เตรียมตัว…', 'Get ready…') : t(`ถ่ายช่อง ${current + 1} ใหม่`, `Retake window ${current + 1}`)}</button>
            <button className="primary shoot-big" disabled={busy || tick !== null} onClick={() => void finish()}>{busy ? t('กำลังจัดรูป…', 'Making the picture…') : t('เสร็จแล้ว ไปพิมพ์', 'Done, go to print')}</button></>
          : <button className="primary shoot-big shoot-shutter" disabled={!cameraReady || tick !== null} onClick={() => void shoot()}>{tick !== null ? t('เตรียมตัว…', 'Get ready…') : t('ถ่าย', 'Shoot')}</button>}
      <span className="shoot-hint">{t('แป้นเว้นวรรค = ถ่าย / ใช้รูปนี้ · R = ถ่ายใหม่', 'Space = shoot / keep · R = retake')}</span>
    </div>
  </section>;
}
