import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Explain } from './ui-common';

/**
 * Touch screens. "Auto" turns touch mode on when the computer reports a touch screen; the owner can force it on or off.
 * Touch mode makes everything big enough for a finger (CSS under html.touch) and stops the things a finger does by accident:
 * pinch zoom, long-press menus, dragging pictures, selecting text.
 */
export type TouchSetting = 'auto' | 'on' | 'off';
const KEY = 'koko.touch-mode.v1';
export const touchSetting = (): TouchSetting => { try { const v = localStorage.getItem(KEY); return v === 'on' || v === 'off' ? v : 'auto'; } catch { return 'auto'; } };
export const hasTouchScreen = () => navigator.maxTouchPoints > 0 || window.matchMedia('(any-pointer: coarse)').matches;
/** Screens guests touch (guest mode, the full-screen shoot). In 'auto' only these get the big touch layout; 'on' makes every screen big. */
let guestFacing = false;
export const touchActive = (setting = touchSetting()) => setting === 'on' || (setting === 'auto' && guestFacing && hasTouchScreen());
export function setGuestFacing(value: boolean) { guestFacing = value; applyTouchMode(); }

export function setTouchSetting(value: TouchSetting) {
  try { if (value === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, value); } catch { /* private storage */ }
  applyTouchMode();
}

/** Sets html.touch and the gesture guards; call once at start and again when the setting changes. */
export function applyTouchMode() {
  document.documentElement.classList.toggle('touch', touchActive());
}

let guardsInstalled = false;
export function installTouchGuards() {
  if (guardsInstalled) return;
  guardsInstalled = true;
  applyTouchMode();
  window.matchMedia('(any-pointer: coarse)').addEventListener?.('change', applyTouchMode);
  // Long press opens no menu, pictures cannot be dragged away, pinch and ctrl+wheel never zoom the booth.
  document.addEventListener('contextmenu', event => { if (touchActive() && !(event.target as HTMLElement)?.closest('input, textarea')) event.preventDefault(); });
  document.addEventListener('dragstart', event => { if ((event.target as HTMLElement)?.tagName === 'IMG') event.preventDefault(); });
  document.addEventListener('wheel', event => { if (event.ctrlKey) event.preventDefault(); }, { passive: false });
  document.addEventListener('touchmove', event => { if (event.touches.length > 1) event.preventDefault(); }, { passive: false });
}

export function TouchSettingControl({ th }: { th: boolean }) {
  const [value, setValue] = useState<TouchSetting>(touchSetting);
  const detected = hasTouchScreen();
  const choose = (next: TouchSetting) => { setTouchSetting(next); setValue(next); };
  return <div className="touch-row">
    <span className="touch-row-text"><b>{th ? 'จอสัมผัส' : 'Touch screen'}</b>
      <Explain th={th} as="small" text={detected ? (th ? 'พบจอสัมผัสในเครื่องนี้' : 'This computer has a touch screen.') : (th ? 'ไม่พบจอสัมผัสในเครื่องนี้' : 'No touch screen found on this computer.')} more={th ? 'อัตโนมัติ: ปุ่มใหญ่เฉพาะหน้าที่แขกใช้ (โหมดแขก หน้าถ่ายหน้างาน) · เปิด: ปุ่มใหญ่ทุกหน้า มีแป้นตัวเลขบนจอ และกันการซูมหรือกดค้างโดยไม่ตั้งใจ' : 'Automatic: big touch layout only on guest screens (guest mode, on-site shoot). On: every screen, with an on-screen number pad and no accidental zoom or long-press menus.'} /></span>
    <div className="touch-choice" role="radiogroup" aria-label={th ? 'โหมดจอสัมผัส' : 'Touch mode'}>
      {(['auto', 'on', 'off'] as const).map(option => <button key={option} role="radio" aria-checked={value === option} className={value === option ? 'selected' : ''} onClick={() => choose(option)}>
        {option === 'auto' ? (th ? 'อัตโนมัติ' : 'Automatic') : option === 'on' ? (th ? 'เปิด' : 'On') : (th ? 'ปิด' : 'Off')}</button>)}
    </div>
  </div>;
}

/** On-screen number pad (PINs, copies): no physical keyboard needed. */
export function NumberPad({ value, onChange, maxLength = 12, th, onSubmit }: { value: string; onChange: (next: string) => void; maxLength?: number; th: boolean; onSubmit?: () => void }) {
  const press = (key: string) => {
    if (key === 'back') onChange(value.slice(0, -1));
    else if (key === 'ok') onSubmit?.();
    else if (value.length < maxLength) onChange(value + key);
  };
  return <div className="number-pad" role="group" aria-label={th ? 'แป้นตัวเลข' : 'Number pad'}>
    {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'ok'].map(key => <button key={key} type="button" className={key === 'ok' ? 'primary' : ''}
      aria-label={key === 'back' ? (th ? 'ลบ' : 'Delete') : key === 'ok' ? (th ? 'ตกลง' : 'OK') : key}
      onPointerDown={event => { event.preventDefault(); press(key); }}>{key === 'back' ? '⌫' : key === 'ok' ? (th ? 'ตกลง' : 'OK') : key}</button>)}
  </div>;
}

/** In-app confirmation with big buttons (the small system box is hard to hit with a finger). Resolves true when confirmed. */
export function confirmDialog(options: { title: string; detail?: string; confirm: string; cancel: string; danger?: boolean }): Promise<boolean> {
  return new Promise(resolve => {
    const host = document.createElement('div'); document.body.appendChild(host);
    const root = createRoot(host);
    const close = (answer: boolean) => { root.unmount(); host.remove(); resolve(answer); };
    root.render(<ConfirmBox {...options} onAnswer={close} />);
  });
}
function ConfirmBox({ title, detail, confirm, cancel, danger, onAnswer }: { title: string; detail?: string; confirm: string; cancel: string; danger?: boolean; onAnswer: (answer: boolean) => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onAnswer(false); } if (event.key === 'Enter') { event.stopPropagation(); onAnswer(true); } };
    window.addEventListener('keydown', onKey, true); return () => window.removeEventListener('keydown', onKey, true);
  }, [onAnswer]);
  return <div className="confirm-backdrop" role="presentation" onClick={() => onAnswer(false)}>
    <section className="confirm-box" role="alertdialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
      <h2>{title}</h2>{detail && <p>{detail}</p>}
      <div className="confirm-actions"><button className="camera-secondary" autoFocus onClick={() => onAnswer(false)}>{cancel}</button><button className={danger ? 'primary confirm-danger' : 'primary'} onClick={() => onAnswer(true)}>{confirm}</button></div>
    </section>
  </div>;
}
