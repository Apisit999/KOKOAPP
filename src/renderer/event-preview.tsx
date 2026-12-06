import React, { useEffect, useState } from 'react';
import type { GuestTemplate } from './templates';
import { defaultPhotoSlots } from './template-layout';
import { canvasSize } from '../shared/template-size';
import { loadAttract } from './attract';
import { loadGuestEmail } from './guest-email';
import { loadGuestForm } from './guest-form-ui';

export type PreviewView = 'welcome' | 'share' | 'sheet' | 'form';
const VIEWS: { id: PreviewView; th: string; en: string }[] = [
  { id: 'welcome', th: 'หน้าต้อนรับ', en: 'Welcome' },
  { id: 'sheet', th: 'ภาพที่ได้', en: 'Photo' },
  { id: 'share', th: 'หน้ารับรูป', en: 'Share' },
  { id: 'form', th: 'ฟอร์ม', en: 'Form' }
];
const DEMO = ['./demo/portrait-one.svg', './demo/portrait-two.svg', './demo/portrait-three.svg', './demo/portrait-four.svg'];

/** Settings blocks save to localStorage without telling anyone, so the preview re-reads them every second. */
function useGuestSettings() {
  const read = () => ({ caption: loadAttract().caption, email: loadGuestEmail().enabled, form: loadGuestForm() });
  const [value, setValue] = useState(read);
  useEffect(() => {
    const timer = window.setInterval(() => setValue(previous => { const next = read(); return JSON.stringify(next) === JSON.stringify(previous) ? previous : next; }), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return value;
}

/** The event's framed picture drawn with sample photos: background, frame colour, photo openings, PNG overlay, title and footer. */
export function SheetMini({ template, maxWidth, maxHeight }: { template: GuestTemplate; maxWidth: number; maxHeight: number }) {
  const { width, height } = canvasSize(template.size, template.count);
  const scale = Math.min(maxWidth / width, maxHeight / height);
  const slots = template.slots?.length === template.count ? template.slots : defaultPhotoSlots(template.count, template.title, template.logo, template.footer, template.showDate, template.size);
  const font = Math.max(7, Math.round(height * scale * 0.035));
  return <div className="sheet-mini" style={{ width: Math.round(width * scale), height: Math.round(height * scale), background: template.background, borderColor: template.frame }}>
    {slots.map((slot, index) => <img key={index} src={DEMO[index % DEMO.length]} alt="" style={{ left: `${slot.x}%`, top: `${slot.y}%`, width: `${slot.width}%`, height: `${slot.height}%` }} />)}
    {template.overlay && <img className="sheet-mini-overlay" src={template.overlay} alt="" />}
    {template.title && !template.overlay && <span className="sheet-mini-text top" style={{ color: template.frame, fontSize: font }}>{template.title}</span>}
    {template.footer && !template.overlay && <span className="sheet-mini-text bottom" style={{ color: template.frame, fontSize: Math.round(font * 0.8) }}>{template.footer}</span>}
  </div>;
}

/**
 * Right-hand preview on the event page: roughly what guests will see for the section being edited.
 * It is a sketch from the saved settings (sample photos, no camera); the real guest screens are reworked in U3/U4.
 */
export function EventPreview({ th, eventName, template, view, onView }: { th: boolean; eventName: string; template: GuestTemplate | null; view: PreviewView; onView: (view: PreviewView) => void }) {
  const settings = useGuestSettings();
  const bg = template?.background ?? '#f6f3ee';
  const ink = template?.frame ?? '#8a6420';
  return <aside className="event-preview" aria-label={th ? 'ตัวอย่างจอแขก' : 'Guest screen preview'}>
    <div className="event-preview-head"><strong>{th ? 'ตัวอย่างจอแขก' : 'Guest screen preview'}</strong><small>{th ? 'ภาพตัวอย่าง ใช้รูปตัวอย่างแทนกล้อง' : 'Sketch with sample photos'}</small></div>
    <div className="event-preview-screen" style={{ background: bg, color: ink }}>
      {view === 'welcome' && <div className="pv-welcome">
        <span className="pv-title">{template?.title || eventName}</span>
        <span className="pv-tap">{settings.caption || (th ? 'แตะจอเพื่อเริ่มถ่ายรูป' : 'Tap to start')}</span>
        <span className="pv-button" style={{ background: ink, color: bg }}>{th ? 'เริ่มถ่าย' : 'Start'}</span>
      </div>}
      {view === 'sheet' && (template ? <SheetMini template={template} maxWidth={300} maxHeight={170} /> : <span className="pv-empty">{th ? 'ยังไม่ได้เลือกเลย์เอาต์' : 'No layout chosen yet'}</span>)}
      {view === 'share' && <div className="pv-share">
        {template ? <SheetMini template={template} maxWidth={130} maxHeight={150} /> : <span />}
        <div className="pv-share-side">
          <span className="pv-qr" aria-hidden="true" />
          <small>{th ? 'สแกนรับรูป' : 'Scan for photos'}</small>
          {settings.email && <span className="pv-chip" style={{ borderColor: ink }}>{th ? 'ส่งอีเมล' : 'Email'}</span>}
          <span className="pv-chip solid" style={{ background: ink, color: bg }}>{th ? 'เสร็จแล้ว' : 'Done'}</span>
        </div>
      </div>}
      {view === 'form' && (settings.form.enabled
        ? <div className="pv-form"><strong>{th ? 'ก่อนถ่าย' : 'Before we start'}</strong>{settings.form.questions.slice(0, 3).map((question, index) => <span key={index} className="pv-field">{question.label}</span>)}{settings.form.agreement && <span className="pv-agree">☐ {settings.form.agreement.slice(0, 40)}{settings.form.agreement.length > 40 ? '…' : ''}</span>}</div>
        : <span className="pv-empty">{th ? 'งานนี้ไม่ได้เปิดฟอร์ม แขกเริ่มถ่ายได้ทันที' : 'No form: guests start right away'}</span>)}
    </div>
    <div className="event-preview-views" role="tablist">{VIEWS.map(item => <button key={item.id} type="button" role="tab" aria-selected={view === item.id} className={view === item.id ? 'selected' : ''} onClick={() => onView(item.id)}>{th ? item.th : item.en}</button>)}</div>
  </aside>;
}
