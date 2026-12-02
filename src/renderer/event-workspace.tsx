import React, { useEffect, useState } from 'react';
import type { PhotoboothEventWithCount } from '../shared/contract';
import type { ReadinessItem } from './dashboard-parts';
import { summarizeEvent, type EventSummary } from './event-summary';
import { Icon } from './icons';
import { COUNTDOWN_KEY } from '../shared/account-settings';
import { savedCountdown } from './account-settings-apply';

export const EVENT_TABS = [
  { id: 'info', th: 'ข้อมูลงาน', en: 'Details' },
  { id: 'capture', th: 'ถ่ายภาพ', en: 'Capture' },
  { id: 'templates', th: 'เทมเพลต', en: 'Templates' },
  { id: 'share', th: 'แชร์', en: 'Sharing' },
  { id: 'print', th: 'พิมพ์', en: 'Print' },
  { id: 'screen', th: 'จอแขก', en: 'Guest screen' },
  { id: 'form', th: 'ฟอร์ม', en: 'Form' }
] as const;
export type EventTab = typeof EVENT_TABS[number]['id'];

/**
 * One place per event (like dslrBooth/LumaBooth): the event's own settings in tabs, and one big button that starts the booth.
 * The tab contents come from the caller, so every settings block keeps working exactly as it did on the old pages.
 */
export function EventWorkspace({ th, events, activeEventId, tab, onTab, readiness, onRefresh, onMessage, onStartBooth, onShoot, onTestCapture, onAllEvents, children }: {
  th: boolean; events: PhotoboothEventWithCount[]; activeEventId: string | null; tab: EventTab; onTab: (tab: EventTab) => void;
  readiness: ReadinessItem[]; onRefresh: () => Promise<void>; onMessage: (value: string) => void;
  onStartBooth: () => void; onShoot: () => void; onTestCapture: () => void; onAllEvents: () => void; children: React.ReactNode;
}) {
  const active = events.find(item => item.id === activeEventId) ?? null;
  const [busy, setBusy] = useState(false);
  async function open(id: string) {
    setBusy(true);
    try { await window.koko.setActiveEvent(id); await onRefresh(); }
    catch { onMessage(th ? 'เปิดงานไม่สำเร็จ' : 'Could not open the event.'); }
    finally { setBusy(false); }
  }
  if (!active) return <EventChooser th={th} events={events} busy={busy} onOpen={id => void open(id)} onRefresh={onRefresh} onMessage={onMessage} onAllEvents={onAllEvents} />;
  const missing = readiness.filter(item => item.state === 'todo');
  return <div className="event-workspace">
    <header className="event-hero">
      <div className="event-hero-title">
        <label className="event-switch"><span className="visually-hidden">{th ? 'สลับงาน' : 'Switch event'}</span>
          <select value={active.id} disabled={busy} onChange={event => event.target.value === '__all' ? onAllEvents() : void open(event.target.value)}>
            {events.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            <option value="__all">{th ? 'จัดการอีเวนต์ทั้งหมด…' : 'Manage all events…'}</option>
          </select>
        </label>
        <h1>{active.name}</h1>
        <small>{active.date || (th ? 'ไม่ระบุวันที่' : 'No date')} · {active.photoCount} {th ? 'ภาพ' : 'photos'}</small>
      </div>
      <div className="event-hero-actions">
        <button className="camera-secondary" onClick={onTestCapture}><Icon name="camera" size={16} />{th ? 'ทดสอบกล้อง' : 'Test camera'}</button>
        <button className="camera-secondary" onClick={onShoot}><Icon name="camera" size={16} />{th ? 'ถ่ายโดยช่างภาพ' : 'Photographer mode'}</button>
        <button className="primary start-booth" onClick={onStartBooth}><span aria-hidden="true">▶</span>{th ? 'เริ่มบูธ' : 'Start booth'}</button>
      </div>
    </header>
    {missing.length > 0 && <div className="event-readiness" role="status"><strong>{th ? `ยังไม่พร้อม ${missing.length} ข้อ` : `${missing.length} thing(s) to fix`}</strong>{missing.map(item => <button key={item.title} type="button" onClick={item.onClick}>{item.title}: {item.action} →</button>)}</div>}
    <nav className="segmented-control event-tabs" role="tablist" aria-label={th ? 'ตั้งค่าของงานนี้' : 'This event’s settings'}>
      {EVENT_TABS.map(item => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'selected' : ''} onClick={() => onTab(item.id)}>{th ? item.th : item.en}</button>)}
    </nav>
    <p className="event-scope-note">{th ? 'เฟรมที่ใช้ นับถอยหลัง โหมดอัตโนมัติ ฟอร์ม จำกัดการพิมพ์ ส่งรูปทางอีเมล เสียงนำแขก วิดีโอเกสต์บุ๊ก และจอวนเรียกแขก จำแยกตามงาน สลับงานแล้วเปลี่ยนตาม ส่วนอื่นใช้ร่วมกันทุกงาน' : 'The frame in use, countdown, auto mode, form, print limits, email sharing, voice guide, video guestbook and attract screen are kept per event and change when you switch; everything else is shared by all events.'}</p>
    {/* key: blocks read their settings when they mount, so a new event gets fresh copies */}
    <div className="event-tab-body" key={`${active.id}:${tab}`}>{tab === 'info' ? <EventInfo th={th} event={active} onRefresh={onRefresh} onMessage={onMessage} /> : children}</div>
  </div>;
}

function EventChooser({ th, events, busy, onOpen, onRefresh, onMessage, onAllEvents }: {
  th: boolean; events: PhotoboothEventWithCount[]; busy: boolean; onOpen: (id: string) => void; onRefresh: () => Promise<void>; onMessage: (value: string) => void; onAllEvents: () => void;
}) {
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [creating, setCreating] = useState(false);
  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const created = await window.koko.createEvent({ name: name.trim(), date: date || null, notes: '', receiptMessage: '' });
      await window.koko.setActiveEvent(created.id); await onRefresh();
    } catch { onMessage(th ? 'สร้างงานไม่สำเร็จ' : 'Could not create the event.'); }
    finally { setCreating(false); }
  }
  const recent = [...events].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, 8);
  return <div className="event-chooser">
    <h1>{th ? 'วันนี้ถ่ายงานไหน?' : 'Which event today?'}</h1>
    <p className="lead">{th ? 'ทุกอย่างของบูธ (เฟรม ฟอร์ม การแชร์ การพิมพ์ จอแขก) ตั้งแยกตามงาน เปิดงานแล้วกด "เริ่มบูธ" ได้เลย' : 'Everything about the booth (frames, form, sharing, printing, guest screen) is set per event. Open one, then press “Start booth”.'}</p>
    <form className="event-create-inline" onSubmit={event => void create(event)}>
      <input required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder={th ? 'ชื่องานใหม่ เช่น งานแต่ง นก & บีม' : 'New event name, e.g. Anna & Ben wedding'} />
      <input type="date" value={date} onChange={event => setDate(event.target.value)} aria-label={th ? 'วันที่' : 'Date'} />
      <button className="primary" type="submit" disabled={creating || busy}>{creating ? (th ? 'กำลังสร้าง…' : 'Creating…') : (th ? '+ สร้างงานใหม่' : '+ New event')}</button>
    </form>
    {recent.length > 0 && <><h2>{th ? 'งานที่มีอยู่' : 'Your events'}</h2><div className="event-chooser-grid">{recent.map(item => <button key={item.id} className="event-chooser-card" disabled={busy} onClick={() => onOpen(item.id)}><strong>{item.name}</strong><small>{item.date || (th ? 'ไม่ระบุวันที่' : 'No date')} · {item.photoCount} {th ? 'ภาพ' : 'photos'}</small><span>{th ? 'เปิดงานนี้ →' : 'Open →'}</span></button>)}</div></>}
    <button className="text-link" onClick={onAllEvents}>{th ? 'อีเวนต์ทั้งหมดและอัลบั้มจากบัญชี →' : 'All events and account albums →'}</button>
  </div>;
}

function EventInfo({ th, event, onRefresh, onMessage }: { th: boolean; event: PhotoboothEventWithCount; onRefresh: () => Promise<void>; onMessage: (value: string) => void }) {
  const [form, setForm] = useState({ name: event.name, date: event.date ?? '', notes: event.notes, receiptMessage: event.receiptMessage ?? '' });
  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<EventSummary | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const all: import('../shared/contract').CaptureSessionRecord[] = [];
      for (let offset = 0; ; offset += 100) { const page = await window.koko.listCaptureSessions(100, offset); all.push(...page); if (page.length < 100) break; }
      if (alive) setSummary(summarizeEvent(all, event.id));
    })().catch(() => undefined);
    return () => { alive = false; };
  }, [event.id]);
  async function save(submit: React.FormEvent) {
    submit.preventDefault();
    setSaving(true);
    try { await window.koko.updateEvent(event.id, { ...form, date: form.date || null }); await onRefresh(); onMessage(th ? 'บันทึกข้อมูลงานแล้ว' : 'Event details saved.'); }
    catch (reason) { onMessage(reason instanceof Error ? reason.message : (th ? 'บันทึกไม่สำเร็จ' : 'Could not save.')); }
    finally { setSaving(false); }
  }
  return <div className="event-info-grid">
    <form className="event-form" onSubmit={submit => void save(submit)}>
      <label>{th ? 'ชื่องาน' : 'Event name'}<input required maxLength={80} value={form.name} onChange={e => setForm(c => ({ ...c, name: e.target.value }))} /></label>
      <label>{th ? 'วันที่' : 'Date'}<input type="date" value={form.date} onChange={e => setForm(c => ({ ...c, date: e.target.value }))} /></label>
      <label>{th ? 'ข้อความท้ายใบเสร็จ (ไม่บังคับ)' : 'Receipt message (optional)'}<input maxLength={80} value={form.receiptMessage} onChange={e => setForm(c => ({ ...c, receiptMessage: e.target.value }))} /></label>
      <label>{th ? 'บันทึกเพิ่มเติม' : 'Notes'}<textarea maxLength={500} rows={3} value={form.notes} onChange={e => setForm(c => ({ ...c, notes: e.target.value }))} /></label>
      <div className="event-form-actions"><button className="primary" type="submit" disabled={saving}>{saving ? (th ? 'กำลังบันทึก…' : 'Saving…') : (th ? 'บันทึก' : 'Save')}</button></div>
    </form>
    <section className="event-stats"><h2>{th ? 'สรุปงานนี้' : 'This event so far'}</h2>{summary ? <dl>
      <div><dt>{th ? 'รอบที่ถ่ายสำเร็จ' : 'Completed rounds'}</dt><dd>{summary.confirmed}</dd></div>
      <div><dt>{th ? 'ภาพ / คลิป' : 'Photos / clips'}</dt><dd>{summary.photos} / {summary.videos}</dd></div>
      <div><dt>{th ? 'ถ่ายใหม่ / ยกเลิก' : 'Retaken / cancelled'}</dt><dd>{summary.retaken} / {summary.cancelled}</dd></div>
      <div><dt>{th ? 'ช่วงที่คนเยอะสุด' : 'Busiest hour'}</dt><dd>{summary.busiestHour === null ? '-' : `${String(summary.busiestHour).padStart(2, '0')}:00`}</dd></div>
    </dl> : <p className="muted">{th ? 'กำลังนับ…' : 'Counting…'}</p>}</section>
  </div>;
}

/** The countdown the booth starts with for this event (3, 5 or 10 s; the account's web settings can still change it). */
export function EventCountdownSetting({ th }: { th: boolean }) {
  const [value, setValue] = useState(savedCountdown);
  const choose = (next: number) => { try { localStorage.setItem(COUNTDOWN_KEY, String(next)); } catch { /* storage full */ } setValue(next); };
  return <section className="storage-settings"><div><strong>{th ? 'นับถอยหลังก่อนถ่าย' : 'Countdown before each photo'}</strong><p>{th ? 'เวลาที่แขกมีให้จัดท่าก่อนกล้องถ่ายแต่ละภาพ' : 'How long guests get to pose before each photo.'}</p></div>
    <div className="segmented-control countdown-choice" role="radiogroup" aria-label={th ? 'นับถอยหลัง' : 'Countdown'}>{[3, 5, 10].map(seconds => <button key={seconds} type="button" role="radio" aria-checked={value === seconds} className={value === seconds ? 'selected' : ''} onClick={() => choose(seconds)}>{seconds} {th ? 'วิ' : 's'}</button>)}</div></section>;
}
