import { useState } from 'react';
import type { PhotoboothEventWithCount } from '../shared/contract';
import type { CameraStatus } from './camera/camera-adapter';
import { cameraReadinessText } from './dashboard-parts';
import { GuestFramePicker, QUICK_PRESETS, createTemplateFromPreset, loadSavedTemplates, type GuestTemplate } from './templates';
import { Icon } from './icons';

type Check = { id: string; label: string; ok: boolean; required: boolean; detail: string; fixLabel: string; fix: () => void };

/**
 * "Start an event" in four steps for a new operator: pick or create the event, pick the frame, see what is missing,
 * press one big button. Every step uses the same data as the other pages (nothing is stored twice).
 */
export function QuickStart({ th, events, activeEventId, onRefreshEvents, onMessage, guestTemplate, onTemplateChosen, storageReady, licenseOk, pinReady, cameraState, printerCount, onGo, onStartGuest }: {
  th: boolean; events: PhotoboothEventWithCount[]; activeEventId: string | null; onRefreshEvents: () => Promise<void>; onMessage: (value: string) => void;
  guestTemplate: GuestTemplate | null; onTemplateChosen: (template: GuestTemplate) => void;
  storageReady: boolean; licenseOk: boolean; pinReady: boolean; cameraState: CameraStatus; printerCount: number | null;
  onGo: (page: string) => void; onStartGuest: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const templates = loadSavedTemplates();
  const activeEvent = events.find(item => item.id === activeEventId) ?? null;

  async function choose(id: string) {
    setBusy(true);
    try { await window.koko.setActiveEvent(id); await onRefreshEvents(); } catch { onMessage(th ? 'เลือกงานไม่สำเร็จ' : 'Could not select the event.'); }
    finally { setBusy(false); }
  }
  async function create() {
    const value = name.trim();
    if (!value) return;
    setBusy(true);
    try {
      const created = await window.koko.createEvent({ name: value, date: null, notes: '', receiptMessage: '' });
      await window.koko.setActiveEvent(created.id); await onRefreshEvents(); setName('');
    } catch { onMessage(th ? 'สร้างงานไม่สำเร็จ' : 'Could not create the event.'); }
    finally { setBusy(false); }
  }

  const checks: Check[] = [
    { id: 'storage', label: th ? 'โฟลเดอร์เก็บภาพ' : 'Photo folder', ok: storageReady, required: true, detail: storageReady ? (th ? 'พร้อม' : 'Ready') : (th ? 'ยังไม่ได้เลือก ภาพจะไม่ถูกบันทึก' : 'Not chosen: photos would not be saved'), fixLabel: th ? 'เลือกโฟลเดอร์' : 'Choose', fix: () => onGo('settings') },
    { id: 'license', label: th ? 'การเปิดใช้งานโปรแกรม' : 'Program activation', ok: licenseOk, required: true, detail: licenseOk ? (th ? 'เปิดใช้งานแล้ว' : 'Active') : (th ? 'ยังไม่ได้เปิดใช้งาน (ต้องออนไลน์ครั้งแรก)' : 'Not activated (needs internet once)'), fixLabel: th ? 'เปิดใช้งาน' : 'Activate', fix: () => onGo('account') },
    { id: 'pin', label: th ? 'รหัส PIN ออกจากโหมดแขก' : 'Guest-mode exit PIN', ok: pinReady, required: true, detail: pinReady ? (th ? 'ตั้งแล้ว' : 'Set') : (th ? 'ยังไม่ได้ตั้ง กันแขกออกจากโหมดแขก' : 'Not set'), fixLabel: th ? 'ตั้ง PIN' : 'Set PIN', fix: () => onGo('settings') },
    { id: 'camera', label: th ? 'กล้อง' : 'Camera', ok: cameraState === 'ready', required: false, detail: cameraReadinessText(cameraState, th), fixLabel: th ? 'ตรวจกล้อง' : 'Check', fix: () => onGo('studio') },
    { id: 'printer', label: th ? 'เครื่องพิมพ์' : 'Printer', ok: (printerCount ?? 0) > 0, required: false, detail: (printerCount ?? 0) > 0 ? (th ? `พบ ${printerCount} เครื่อง` : `${printerCount} found`) : (th ? 'ไม่พบ (ไม่บังคับ ถ้าไม่พิมพ์)' : 'None found (optional)'), fixLabel: th ? 'ตั้งค่าการพิมพ์' : 'Print setup', fix: () => onGo('printing') },
  ];
  const missing: string[] = [];
  if (!activeEvent) missing.push(th ? 'เลือกหรือสร้างงาน' : 'choose or create an event');
  if (!guestTemplate) missing.push(th ? 'เลือกกรอบ' : 'choose a frame');
  for (const check of checks) if (check.required && !check.ok) missing.push(check.label);
  const ready = missing.length === 0;

  return <div className="quick-start">
    <p className="eyebrow">{th ? 'เริ่มงาน' : 'START'}</p>
    <h1>{th ? 'เริ่มงานใหม่ใน 4 ขั้นตอน' : 'Start an event in 4 steps'}</h1>
    <p className="lead">{th ? 'ทำทีละข้อจากบนลงล่าง ข้อที่ยังไม่พร้อมจะมีปุ่มพาไปแก้' : 'Go from top to bottom; anything missing has a button to fix it.'}</p>

    <section className="qs-step" aria-labelledby="qs-1">
      <h2 id="qs-1"><span className="qs-num">1</span>{th ? 'เลือกงาน' : 'Choose the event'}{activeEvent && <span className="qs-done"><Icon name="check" size={16} /> {activeEvent.name}</span>}</h2>
      {events.length > 0 && <div className="qs-choices" role="radiogroup" aria-label={th ? 'งาน' : 'Events'}>{events.map(item => <button key={item.id} type="button" role="radio" aria-checked={item.id === activeEventId} className={item.id === activeEventId ? 'on' : ''} disabled={busy} onClick={() => void choose(item.id)}><strong>{item.name}</strong><small>{item.date ?? (th ? 'ไม่ระบุวันที่' : 'No date')} · {item.photoCount} {th ? 'ภาพ' : 'photos'}</small></button>)}</div>}
      <form className="qs-create" onSubmit={event => { event.preventDefault(); void create(); }}>
        <input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder={th ? 'หรือพิมพ์ชื่องานใหม่ เช่น งานแต่ง นก & บีม' : 'Or type a new event name'} aria-label={th ? 'ชื่องานใหม่' : 'New event name'} />
        <button type="submit" className="camera-secondary" disabled={busy || !name.trim()}>{th ? 'สร้างงาน' : 'Create'}</button>
      </form>
    </section>

    <section className="qs-step" aria-labelledby="qs-2">
      <h2 id="qs-2"><span className="qs-num">2</span>{th ? 'เลือกกรอบภาพ' : 'Choose the frame'}{guestTemplate && <span className="qs-done"><Icon name="check" size={16} /> {guestTemplate.name}</span>}</h2>
      {templates.length === 0 ? <><p className="qs-note">{th ? 'เลือกกรอบสำเร็จรูปเพื่อเริ่มได้ทันที แก้ไขทีหลังได้ที่หน้าเทมเพลต' : 'Pick a ready-made frame to start now; edit it later in Templates.'}</p>
        <div className="qs-choices" role="radiogroup" aria-label={th ? 'กรอบสำเร็จรูป' : 'Ready-made frames'}>{QUICK_PRESETS.map(preset => <button key={preset.id} type="button" role="radio" aria-checked={false} disabled={busy} onClick={() => { const made = createTemplateFromPreset(preset.id, th ? 'th' : 'en'); if (made) { onTemplateChosen(made); onMessage(th ? `ใช้กรอบ “${made.name}” แล้ว` : `Using “${made.name}”.`); } else onMessage(th ? 'สร้างกรอบไม่สำเร็จ' : 'Could not create the frame.'); }}><strong>{th ? preset.name.th : preset.name.en}</strong><small>{th ? `${preset.count} ภาพ` : `${preset.count} photo${preset.count === 1 ? '' : 's'}`}</small></button>)}</div>
        <button type="button" className="camera-secondary" onClick={() => onGo('templates')}>{th ? 'ออกแบบกรอบเอง' : 'Design my own'}</button></>
        : templates.length === 1 ? <p className="qs-note">{th ? 'มี 1 เทมเพลต:' : 'One template:'} <strong>{templates[0].name}</strong> <button type="button" className="camera-secondary" onClick={() => onTemplateChosen(templates[0])}>{th ? 'ใช้เทมเพลตนี้' : 'Use it'}</button></p>
        : <GuestFramePicker th={th} activeId={guestTemplate?.id ?? null} locked={false} onChoose={onTemplateChosen} />}
    </section>

    <section className="qs-step" aria-labelledby="qs-3">
      <h2 id="qs-3"><span className="qs-num">3</span>{th ? 'ตรวจความพร้อม' : 'Check readiness'}</h2>
      <ul className="qs-checks">{checks.map(check => <li key={check.id} className={check.ok ? 'ok' : check.required ? 'bad' : 'warn'}>
        <span className="qs-mark" aria-hidden="true">{check.ok ? '✓' : check.required ? '!' : '–'}</span>
        <span className="qs-check-text"><strong>{check.label}{!check.required && <small> · {th ? 'ไม่บังคับ' : 'optional'}</small>}</strong><small>{check.detail}</small></span>
        {!check.ok && <button type="button" className="camera-secondary" onClick={check.fix}>{check.fixLabel}</button>}
      </li>)}</ul>
    </section>

    <section className="qs-step" aria-labelledby="qs-4">
      <h2 id="qs-4"><span className="qs-num">4</span>{th ? 'เริ่มเลย' : 'Go'}</h2>
      <button type="button" className="primary qs-go" disabled={!ready} onClick={onStartGuest}>{th ? 'เริ่มโหมดแขก' : 'Start guest mode'}</button>
      {!ready && <p className="qs-note" role="status">{th ? 'ยังขาด: ' : 'Still missing: '}{missing.join(th ? ', ' : ', ')}</p>}
    </section>
  </div>;
}
