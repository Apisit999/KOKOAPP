import React, { useState } from 'react';
import type { PhotoboothEvent } from '../shared/contract';
import { applyEventProfile, forgetEventProfile } from '../shared/event-profile';
import { canvasSize, sizeInfo } from '../shared/template-size';
import { TEMPLATE_PRESETS, isLightBackground, type TemplatePreset } from './template-presets';
import { createTemplateFromPreset, type GuestTemplate } from './templates';
import { Icon } from './icons';

type EventListItem = PhotoboothEvent & { photoCount: number };

/** Plain Thai/English date ("12 ธ.ค. 2569"), not the raw yyyy-mm-dd. */
export function eventDateText(date: string | null | undefined, th: boolean) {
  if (!date) return th ? 'ไม่ระบุวันที่' : 'No date';
  const value = new Date(`${date}T12:00:00`);
  return Number.isNaN(value.getTime()) ? date : value.toLocaleDateString(th ? 'th-TH' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Soft warm tones of the operator theme: the cover is a light gradient so the dark date stays readable. */
const COVER_TONES: [string, string][] = [['#f3e3bf', '#d6aa5a'], ['#e3ebdc', '#9db394'], ['#f5e1dc', '#d79a9f'], ['#ece4d7', '#bea27e'], ['#dfe5ee', '#93a6c2'], ['#f3e0cf', '#cf9467']];
function coverStyle(id: string): React.CSSProperties {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const [light, deep] = COVER_TONES[hash % COVER_TONES.length];
  return { background: `linear-gradient(140deg, ${light} 0%, ${light} 35%, ${deep} 100%)` };
}
/** The cover shows the event's date (big day number, month and year); a camera when the event has no date. */
function CoverDate({ date, th }: { date: string | null | undefined; th: boolean }) {
  const parsed = date ? new Date(`${date}T00:00:00`) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return <span className="cover-nodate"><Icon name="camera" size={30} /><small>{th ? 'ยังไม่ระบุวัน' : 'No date yet'}</small></span>;
  return <span className="cover-date"><b>{parsed.getDate()}</b><small>{parsed.toLocaleDateString(th ? 'th-TH' : 'en-GB', { month: 'short', year: 'numeric' })}</small></span>;
}

/**
 * "My events": the home of the app (UI plan U1). One card per event, a big "new event" button that opens the
 * three-step wizard, and the account's web albums tucked under a fold.
 */
export function MyEventsPage({ events, activeEventId, onRefresh, onMessage, onOpen, onTemplateChosen, th }: {
  events: EventListItem[]; activeEventId: string | null; onRefresh: () => Promise<void>; onMessage: (value: string) => void;
  onOpen: (id: string) => void; onTemplateChosen: (template: GuestTemplate | null) => void; th: boolean;
}) {
  const [wizard, setWizard] = useState(false);
  const [error, setError] = useState('');
  const sorted = [...events].sort((a, b) => (a.id === activeEventId ? -1 : b.id === activeEventId ? 1 : (b.date ?? '').localeCompare(a.date ?? '')));
  async function remove(item: EventListItem) {
    if (!window.confirm(th ? `ลบงาน “${item.name}” ใช่ไหม` : `Delete “${item.name}”?`)) return;
    setError('');
    try { await window.koko.deleteEvent(item.id); forgetEventProfile(localStorage, item.id); await onRefresh(); onMessage(th ? 'ลบงานแล้ว' : 'Event deleted.'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : (th ? 'ลบงานไม่สำเร็จ' : 'Could not delete this event.')); }
  }
  return <div className="my-events">
    <header className="my-events-head">
      <div><h1>{th ? 'งานของฉัน' : 'My events'}</h1><p>{th ? 'แต่ละงานเก็บเฟรม ฟอร์ม การแชร์ และการพิมพ์ของตัวเอง เปิดงานแล้วกด "เริ่มบูธ" ได้เลย' : 'Each event keeps its own frame, form, sharing and printing. Open one and press “Start booth”.'}</p></div>
      <button className="primary my-events-new" type="button" onClick={() => setWizard(true)}><span aria-hidden="true">+</span>{th ? 'สร้างงานใหม่' : 'New event'}</button>
    </header>
    {error && <p className="event-error" role="alert">{error}</p>}
    {sorted.length ? <div className="my-events-grid">{sorted.map(item => {
      const active = item.id === activeEventId;
      const canDelete = item.photoCount === 0 && !active;
      return <article key={item.id} className={`my-event-card ${active ? 'is-active' : ''}`}>
        <div className="my-event-cover" style={coverStyle(item.id)} aria-hidden="true"><CoverDate date={item.date} th={th} />{active && <span className="tag">{th ? 'เปิดอยู่' : 'Open'}</span>}</div>
        <div className="my-event-body"><strong>{item.name}</strong><small>{eventDateText(item.date, th)} · {item.photoCount} {th ? 'ภาพ' : item.photoCount === 1 ? 'photo' : 'photos'}</small></div>
        <div className="my-event-actions">
          <button className={active ? 'primary' : 'camera-secondary'} type="button" onClick={() => onOpen(item.id)}>{active ? (th ? 'ไปที่งานนี้' : 'Go to event') : (th ? 'เปิดงาน' : 'Open')}</button>
          {canDelete && <button className="camera-secondary icon-only" type="button" onClick={() => void remove(item)} title={th ? 'ลบงาน' : 'Delete event'} aria-label={th ? `ลบงาน ${item.name}` : `Delete ${item.name}`}><Icon name="trash" size={17} /></button>}
        </div>
      </article>;
    })}</div> : <div className="my-events-empty">
      <strong>{th ? 'ยังไม่มีงาน' : 'No events yet'}</strong>
      <p>{th ? 'สร้างงานแรกได้ใน 3 ขั้น: ตั้งชื่อ เลือกธีม เลือกเลย์เอาต์' : 'Create your first event in 3 steps: name, theme, layout.'}</p>
      <button className="primary my-events-new" type="button" onClick={() => setWizard(true)}><span aria-hidden="true">+</span>{th ? 'สร้างงานใหม่' : 'New event'}</button>
    </div>}
    <details className="my-events-more"><summary>{th ? 'อัลบั้มจากบัญชีบนเว็บ' : 'Albums from your web account'}</summary><AccountAlbums th={th} activeEventId={activeEventId} onRefresh={onRefresh} onMessage={onMessage} /></details>
    {wizard && <NewEventWizard th={th} onClose={() => setWizard(false)} onCreated={async (id, template) => { await onRefresh(); onTemplateChosen(template); setWizard(false); onMessage(th ? 'สร้างงานแล้ว พร้อมเริ่มบูธ' : 'Event created and ready.'); onOpen(id); }} />}
  </div>;
}

function AccountAlbums({ th, activeEventId, onRefresh, onMessage }: { th: boolean; activeEventId: string | null; onRefresh: () => Promise<void>; onMessage: (value: string) => void }) {
  const [albums, setAlbums] = useState<Awaited<ReturnType<typeof window.koko.listCloudAlbums>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setBusy(true); setError('');
    try { setAlbums(await window.koko.listCloudAlbums()); }
    catch { setAlbums(null); setError(th ? 'ดึงอัลบั้มจากบัญชีไม่สำเร็จ ตรวจว่าเชื่อมบัญชีแล้ว แพ็กเกจมีอัลบั้มออนไลน์ และต่ออินเทอร์เน็ตอยู่' : 'Could not load albums. Check that the account is linked, the plan has online albums, and the internet is on.'); }
    finally { setBusy(false); }
  }
  async function use(clientEventId: string) {
    setError('');
    try { const active = await window.koko.useCloudAlbum(clientEventId); await onRefresh(); onMessage(th ? `เริ่มใช้อัลบั้ม “${active?.name ?? ''}” แล้ว รูปที่ถ่ายต่อจากนี้จะขึ้นอัลบั้มนี้บนเว็บ` : `Album “${active?.name ?? ''}” is now active. New photos go to this album on the web.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message.replace(/^Error invoking remote method [^:]+: (Error: )?/, '') : 'Could not use this album.'); }
  }
  return <section className="event-list">
    <p className="lead">{th ? 'อัลบั้มที่สร้างบนเว็บ KOKO MEMORY (หรือที่ตู้อื่นในบัญชีเดียวกันใช้อยู่) เลือกแล้วรูปจากตู้นี้จะขึ้นอัลบั้มเดียวกัน' : 'Albums made on the KOKO MEMORY website (or used by another booth on this account). Pick one and this booth uploads into the same album.'}</p>
    <button className="camera-secondary" type="button" onClick={() => void load()} disabled={busy}>{busy ? (th ? 'กำลังโหลด…' : 'Loading…') : albums ? (th ? 'โหลดใหม่' : 'Refresh') : (th ? 'ดึงอัลบั้มจากบัญชี' : 'Load albums')}</button>
    {error && <p className="event-error" role="alert">{error}</p>}
    {albums && (albums.length ? albums.map(album => <article className={`event-card ${album.clientEventId === activeEventId ? 'active' : ''}`} key={album.clientEventId}>
      <div className="event-card-heading"><div><h3>{album.name}</h3><small>{eventDateText(album.date, th)} · {album.photoCount} {th ? 'ภาพบนเว็บ' : 'photos online'}</small></div></div>
      <div className="event-card-actions">{album.clientEventId === activeEventId ? <span>{th ? 'กำลังใช้อยู่' : 'In use'}</span> : <button className="camera-secondary" type="button" onClick={() => void use(album.clientEventId)}>{th ? 'ใช้อัลบั้มนี้' : 'Use this album'}</button>}</div>
    </article>) : <div className="event-empty">{th ? 'ยังไม่มีอัลบั้มในบัญชี สร้างได้ที่เว็บ หน้า Keepsake Studio > + สร้างอัลบั้มใหม่' : 'No albums yet. Create one on the website: Keepsake Studio > + New album.'}</div>)}
  </section>;
}

/** Starter themes: each points at the ready-made layouts that suit it (data from template-presets.ts). */
export const EVENT_THEMES = [
  { id: 'wedding', th: 'งานแต่ง', en: 'Wedding', hintTh: 'ครีม ทอง อบอุ่น', hintEn: 'Cream and gold', background: '#f4f0e6', ink: '#8a6420', sample: 'Our Day', presets: ['strip-wedding', 'wedding', 'landscape-group', 'strip-4'] },
  { id: 'birthday', th: 'วันเกิด', en: 'Birthday', hintTh: 'ชมพู สดใส', hintEn: 'Bright pink', background: '#e9c9c3', ink: '#a3394f', sample: 'Happy Day', presets: ['strip-birthday', 'birthday', 'story-3', 'square-social'] },
  { id: 'corporate', th: 'องค์กร', en: 'Corporate', hintTh: 'สุภาพ ใส่โลโก้ได้', hintEn: 'Smart, logo-ready', background: '#171714', ink: '#9db4d6', sample: 'Company', presets: ['corporate', 'landscape-row', 'landscape-group', 'graduation'] },
  { id: 'party', th: 'ปาร์ตี้', en: 'Party', hintTh: 'ดำ ทอง สนุก', hintEn: 'Black and gold', background: '#171714', ink: '#e0b84c', sample: 'Party!', presets: ['party', 'strip-4', 'strip-3', 'story-3'] },
  { id: 'simple', th: 'เรียบ ๆ', en: 'Simple', hintTh: 'ใช้ได้กับทุกงาน', hintEn: 'Fits any event', background: '#c7d0bd', ink: '#3f5a3b', sample: 'Hello', presets: ['strip-3', 'landscape-row', 'baby', 'square-social'] }
] as const;

/** A tiny drawing of a print layout: the sheet in the preset's colours with the photo boxes in place. */
export function LayoutMini({ preset }: { preset: TemplatePreset }) {
  const { width, height } = canvasSize(preset.size, preset.count);
  const flow = sizeInfo(preset.size).flow;
  // Fit inside 120 x 104 so landscape layouts stay within the narrowest card.
  const scale = Math.min(104 / height, 120 / width);
  const boxHeight = Math.round(height * scale);
  const boxWidth = Math.round(width * scale);
  const grid = preset.count === 4 && flow !== 'strip' ? '1fr 1fr' : flow === 'landscape' ? `repeat(${preset.count}, 1fr)` : '1fr';
  return <div className={`layout-mini ${isLightBackground(preset.background) ? 'light' : ''}`} style={{ width: boxWidth, height: boxHeight, background: preset.background, border: `2px solid ${preset.frame}`, gridTemplateColumns: grid }}>
    {Array.from({ length: preset.count }, (_, index) => <i key={index} />)}
  </div>;
}

const STEPS = [{ th: 'ชื่องาน', en: 'Name' }, { th: 'ธีม', en: 'Theme' }, { th: 'เลย์เอาต์', en: 'Layout' }] as const;

function NewEventWizard({ th, onClose, onCreated }: { th: boolean; onClose: () => void; onCreated: (id: string, template: GuestTemplate | null) => Promise<void> }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [date, setDate] = useState(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10));
  const [themeId, setThemeId] = useState<string>(EVENT_THEMES[0].id);
  const [presetId, setPresetId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const theme = EVENT_THEMES.find(item => item.id === themeId) ?? EVENT_THEMES[0];
  const layouts = theme.presets.map(id => TEMPLATE_PRESETS.find(preset => preset.id === id)).filter((preset): preset is TemplatePreset => Boolean(preset));
  const chosenPreset = layouts.find(preset => preset.id === presetId) ?? layouts[0];
  const canNext = step === 0 ? name.trim().length > 0 : true;

  async function finish() {
    setBusy(true); setError('');
    try {
      const created = await window.koko.createEvent({ name: name.trim(), date: date || null, notes: '', receiptMessage: '' });
      // Put the new event's settings in place first, so the chosen frame is saved as this event's frame.
      applyEventProfile(localStorage, created.id);
      const template = chosenPreset ? createTemplateFromPreset(chosenPreset.id, th ? 'th' : 'en') : null;
      await window.koko.setActiveEvent(created.id);
      await onCreated(created.id, template);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message.replace(/^Error invoking remote method [^:]+: (Error: )?/, '') : (th ? 'สร้างงานไม่สำเร็จ' : 'Could not create the event.'));
      setBusy(false);
    }
  }
  function next(event?: React.FormEvent) {
    event?.preventDefault();
    if (!canNext || busy) return;
    if (step < 2) setStep(step + 1); else void finish();
  }

  return <div className="wizard-backdrop" role="presentation" onKeyDown={event => { if (event.key === 'Escape' && !busy) onClose(); }}>
    <form className="wizard" role="dialog" aria-modal="true" aria-labelledby="wizard-title" onSubmit={next}>
      <header className="wizard-head">
        <h2 id="wizard-title">{th ? 'สร้างงานใหม่' : 'New event'}</h2>
        <ol className="wizard-steps">{STEPS.map((item, index) => <li key={item.en} className={index < step ? 'done' : index === step ? 'current' : ''}><b>{index < step ? '✓' : index + 1}</b>{th ? item.th : item.en}</li>)}</ol>
      </header>
      <div className="wizard-body">
        {step === 0 && <>
          <label>{th ? 'ชื่องาน' : 'Event name'}<input autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder={th ? 'เช่น งานแต่ง นก & บีม' : 'e.g. Anna & Ben wedding'} /></label>
          <p className="wizard-hint">{th ? 'ชื่อนี้ใช้ในโปรแกรมและบนหน้ารับรูปของแขก แก้ทีหลังได้' : 'Shown in the app and on the guests’ photo page. You can change it later.'}</p>
          <label style={{ marginTop: 20 }}>{th ? 'วันที่จัดงาน' : 'Event date'}<input type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
        </>}
        {step === 1 && <div className="wizard-themes" role="radiogroup" aria-label={th ? 'ธีม' : 'Theme'}>{EVENT_THEMES.map(item => <button key={item.id} type="button" role="radio" aria-checked={themeId === item.id} className="wizard-choice" onClick={() => { setThemeId(item.id); setPresetId(''); }}>
          <div className="wizard-swatch" style={{ background: item.background, color: item.ink }}>{item.sample}</div>
          <span>{th ? item.th : item.en}</span><small>{th ? item.hintTh : item.hintEn}</small>
        </button>)}</div>}
        {step === 2 && <>
          <div className="wizard-layouts" role="radiogroup" aria-label={th ? 'เลย์เอาต์' : 'Layout'}>{layouts.map(preset => <button key={preset.id} type="button" role="radio" aria-checked={chosenPreset?.id === preset.id} className="wizard-choice" onClick={() => setPresetId(preset.id)}>
            <LayoutMini preset={preset} />
            <span>{th ? preset.name.th : preset.name.en}</span><small>{preset.count} {th ? 'ภาพต่อรอบ' : preset.count === 1 ? 'photo per round' : 'photos per round'}</small>
          </button>)}</div>
          <p className="wizard-hint" style={{ marginTop: 16 }}>{th ? 'เปลี่ยนสี ข้อความ ใส่โลโก้ หรือกรอบ PNG ของตัวเองได้ที่หัวข้อ "เลย์เอาต์ภาพ" ของงาน' : 'Change colours and text, or add a logo or your own PNG frame, in the event’s Photo layout section.'}</p>
        </>}
        {error && <p className="wizard-error" role="alert">{error}</p>}
      </div>
      <footer className="wizard-foot">
        <button type="button" className="ghost" disabled={busy} onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>{step === 0 ? (th ? 'ยกเลิก' : 'Cancel') : (th ? '← ย้อนกลับ' : '← Back')}</button>
        <button type="submit" className="go" disabled={!canNext || busy}>{busy ? (th ? 'กำลังสร้าง…' : 'Creating…') : step < 2 ? (th ? 'ถัดไป →' : 'Next →') : (th ? 'สร้างงาน' : 'Create event')}</button>
      </footer>
    </form>
  </div>;
}
