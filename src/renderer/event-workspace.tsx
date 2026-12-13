import React, { useEffect, useState } from 'react';
import type { PhotoboothEventWithCount } from '../shared/contract';
import type { ReadinessItem } from './dashboard-parts';
import { summarizeEvent, type EventSummary } from './event-summary';
import { Icon } from './icons';
import { COUNTDOWN_KEY } from '../shared/account-settings';
import { savedCountdown } from './account-settings-apply';
import type { GuestTemplate } from './templates';
import { EventPreview, type PreviewView } from './event-preview';

export const EVENT_TABS = [
  { id: 'info', th: 'ข้อมูลงาน', en: 'Details', hint: { th: 'ชื่อ วันที่ สรุปผล', en: 'Name, date, summary' } },
  { id: 'capture', th: 'การถ่ายภาพ', en: 'Capture', hint: { th: 'นับถอยหลัง เสียง โหมดอัตโนมัติ', en: 'Countdown, voice, auto mode' } },
  { id: 'templates', th: 'เลย์เอาต์ภาพ', en: 'Photo layout', hint: { th: 'กรอบ สี ตัวหนังสือ', en: 'Frame, colours, text' } },
  { id: 'screen', th: 'หน้าจอแขก', en: 'Guest screen', hint: { th: 'จอที่สอง จอวนเรียกแขก', en: 'Second display, attract' } },
  { id: 'share', th: 'การแชร์', en: 'Sharing', hint: { th: 'QR อีเมล แกลเลอรี', en: 'QR, email, gallery' } },
  { id: 'print', th: 'การพิมพ์', en: 'Printing', hint: { th: 'จำนวนพิมพ์ เครื่องพิมพ์', en: 'Limits, printer' } },
  { id: 'form', th: 'ฟอร์มและ PDPA', en: 'Form & consent', hint: { th: 'คำถาม ความยินยอม', en: 'Questions, consent' } }
] as const;
export type EventTab = typeof EVENT_TABS[number]['id'];
export type StatusLight = { label: string; state: 'good' | 'warn' | 'bad'; detail: string; onClick?: () => void };

/** Camera / printer / online lights: shown once, in the top bar of every page. A light with onClick opens its settings. */
export function StatusLights({ lights, className = '' }: { lights: StatusLight[]; className?: string }) {
  return <ul className={`status-lights ${className}`}>{lights.map(light => <li key={light.label} className={light.state} title={light.detail}>{light.onClick ? <button type="button" onClick={light.onClick}><i aria-hidden="true" />{light.label}</button> : <><i aria-hidden="true" />{light.label}</>}<span className="visually-hidden">: {light.detail}</span></li>)}</ul>;
}
const PREVIEW_FOR: Record<EventTab, PreviewView | null> = { info: 'welcome', capture: 'welcome', templates: null, screen: null, share: 'share', print: null, form: 'form' };

/**
 * One place per event: settings sections on the left, a sketch of the guest screen on the right, and on top one big
 * button that starts the booth (or says what to fix first). The status lights live in the app's top bar. The section contents come from the caller,
 * so every settings block keeps working exactly as it did on the old pages.
 */
export function EventWorkspace({ th, events, activeEventId, tab, onTab, readiness, template, onRefresh, onMessage, onStartBooth, onShoot, onTestCapture, onAllEvents, children }: {
  th: boolean; events: PhotoboothEventWithCount[]; activeEventId: string | null; tab: EventTab; onTab: (tab: EventTab) => void;
  readiness: ReadinessItem[]; template: GuestTemplate | null; onRefresh: () => Promise<void>; onMessage: (value: string) => void;
  onStartBooth: () => void; onShoot: () => void; onTestCapture: () => void; onAllEvents: () => void; children: React.ReactNode;
}) {
  const active = events.find(item => item.id === activeEventId) ?? null;
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<PreviewView>(PREVIEW_FOR[tab] ?? 'welcome');
  useEffect(() => { const next = PREVIEW_FOR[tab]; if (next) setView(next); }, [tab]);
  async function open(id: string) {
    setBusy(true);
    try { await window.koko.setActiveEvent(id); await onRefresh(); }
    catch { onMessage(th ? 'เปิดงานไม่สำเร็จ' : 'Could not open the event.'); }
    finally { setBusy(false); }
  }
  if (!active) return null; // the shell shows "My events" instead
  const missing = readiness.filter(item => item.state === 'todo');
  const blocker = missing.find(item => item.blocking);
  const showPreview = PREVIEW_FOR[tab] !== null;
  return <div className="event-workspace">
    <header className="event-hero">
      <div className="event-hero-title">
        {/* The event name is the title and the event switcher at once, so it is shown only once. */}
        <h1><label className="event-switch"><span className="visually-hidden">{th ? 'สลับงาน' : 'Switch event'}</span>
          <select value={active.id} disabled={busy} onChange={event => event.target.value === '__all' ? onAllEvents() : void open(event.target.value)}>
            {events.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            <option value="__all">{th ? 'ดูงานทั้งหมด…' : 'All events…'}</option>
          </select>
        </label></h1>
        <small>{active.date || (th ? 'ไม่ระบุวันที่' : 'No date')} · {active.photoCount} {th ? 'ภาพ' : 'photos'}</small>
      </div>
      <div className="event-hero-actions">
        <button className="camera-secondary" onClick={onTestCapture}><Icon name="camera" size={16} />{th ? 'ทดสอบกล้อง' : 'Test camera'}</button>
        <button className="camera-secondary" onClick={onShoot}><Icon name="camera" size={16} />{th ? 'ถ่ายโดยช่างภาพ' : 'Photographer mode'}</button>
        {blocker
          ? <button className="primary start-booth not-ready" onClick={blocker.onClick}><span className="start-booth-main">{th ? 'ยังเริ่มบูธไม่ได้' : 'Not ready yet'}</span><small>{th ? `เหลือ ${missing.length} ขั้น ดูด้านล่าง` : `${missing.length} step(s) left, see below`}</small></button>
          : <button className="primary start-booth" onClick={onStartBooth}><span aria-hidden="true">▶</span>{th ? 'เริ่มบูธ' : 'Start booth'}</button>}
      </div>
    </header>
    {/* Setup checklist: every step with a ✓ or its number, so a first-time owner sees what is done and what is next.
        It goes away once nothing is missing; then the start button turns gold. */}
    {missing.length > 0 && <section className="event-steps" aria-labelledby="event-steps-title">
      <h2 id="event-steps-title">{th ? 'เตรียมบูธให้พร้อม' : 'Get the booth ready'} <span>{th ? `พร้อมแล้ว ${readiness.length - missing.length} จาก ${readiness.length}` : `${readiness.length - missing.length} of ${readiness.length} done`}</span></h2>
      <ol>{readiness.map((item, index) => <li key={item.title} className={item.state === 'todo' ? (item === missing[0] ? 'todo next' : 'todo') : 'done'}>
        <span className="event-step-mark" aria-hidden="true">{item.state === 'todo' ? index + 1 : '✓'}</span>
        <span className="event-step-text"><b>{item.title}</b><small>{item.state === 'todo' ? (item.blocking ? (th ? 'ต้องทำก่อนเริ่มบูธ' : 'Needed to start') : (th ? 'แนะนำ' : 'Recommended')) : (th ? 'เรียบร้อย' : 'Done')}</small></span>
        {item.state === 'todo' && <button type="button" className={item === missing[0] ? 'primary' : 'camera-secondary'} onClick={item.onClick}>{item.action}</button>}
      </li>)}</ol>
    </section>}
    <div className={`event-body ${showPreview ? 'with-preview' : ''}`}>
      <nav className="event-sections" role="tablist" aria-orientation="vertical" aria-label={th ? 'ตั้งค่าของงานนี้' : 'This event’s settings'}>
        {EVENT_TABS.map(item => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'selected' : ''} onClick={() => onTab(item.id)}><span>{th ? item.th : item.en}</span><small>{th ? item.hint.th : item.hint.en}</small></button>)}
        <p className="event-scope-note">{th ? 'ค่าในหน้านี้จำแยกตามงาน สลับงานแล้วเปลี่ยนตาม กล้องและเครื่องพิมพ์อยู่ที่ "ตั้งค่าเครื่อง"' : 'Settings here are kept per event. Cameras and printers live in “This computer”.'}</p>
      </nav>
      {/* key: blocks read their settings when they mount, so a new event gets fresh copies */}
      <div className="event-tab-body" key={`${active.id}:${tab}`}>{tab === 'info' ? <EventInfo th={th} event={active} onRefresh={onRefresh} onMessage={onMessage} /> : children}</div>
      {showPreview && <EventPreview th={th} eventName={active.name} template={template} view={view} onView={setView} />}
    </div>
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
