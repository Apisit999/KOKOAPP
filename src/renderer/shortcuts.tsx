import { Explain } from './ui-common';
/**
 * Keyboard shortcuts, including the keys that booth hardware sends:
 * - USB arcade buttons / foot pedals are usually programmed as Space or Enter (Sparkbooth, Make "DIY photobooth" button).
 * - Breeze-style booth buttons send F4; wireless presenters (Kensington, Logitech) send PageDown / PageUp, F5 or the arrow keys.
 * Any of them starts a round on the capture screen, and confirms the photo on the review screen.
 */
export const CAPTURE_KEYS = ['Space', 'Enter', 'NumpadEnter', 'PageDown', 'PageUp', 'ArrowRight', 'ArrowDown', 'F4', 'F5'] as const;
export const RETAKE_KEYS = ['KeyR', 'Backspace'] as const;
/** Operator navigation: Ctrl + number, in sidebar order. */
export const NAV_KEYS: Record<string, string> = { Digit1: 'event', Digit2: 'events', Digit3: 'shoot', Digit4: 'studio', Digit5: 'sessions', Digit6: 'settings' };

/** Typing in a field must never trigger a shortcut (a barcode scanner or name field would start a round). */
export function isTypingTarget(target: EventTarget | null) {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return element.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName);
}

/** What a capture key does right now on the capture screen: confirm a finished round, start one, or nothing. */
export function captureKeyAction(doc: Document): HTMLButtonElement | null {
  const confirm = doc.querySelector<HTMLButtonElement>('.review-confirm');
  if (confirm && !confirm.disabled) return confirm;
  const disc = doc.querySelector<HTMLButtonElement>('.capture-disc');
  return disc && !disc.disabled ? disc : null;
}

type Row = { keys: string[]; th: string; en: string };
const GUEST_ROWS: Row[] = [
  { keys: ['Space', 'Enter', 'Page Down', 'F4', 'F5'], th: 'เริ่มถ่าย / กด “เสร็จแล้ว” หลังถ่าย (ใช้กับปุ่มกดไร้สาย รีโมตพรีเซนต์ ปุ่ม USB และแป้นเหยียบได้)', en: 'Start a round / press “Done” after a round (works with wireless buttons, presenters, USB buttons and foot pedals)' },
  { keys: ['R', 'Backspace'], th: 'ถ่ายใหม่ (ตอนดูภาพหลังถ่าย เฉพาะโหมดแขก)', en: 'Retake (on the review screen, guest mode only)' },
  { keys: ['Esc'], th: 'ยกเลิกการถ่ายที่กำลังนับ / ออกจากโหมดแขกทันที (ไม่ต้องใส่ PIN)', en: 'Cancel the countdown / leave guest mode at once (no PIN)' },
];
const OPERATOR_ROWS: Row[] = [
  { keys: ['Ctrl + 1 … 6'], th: 'ไปหน้า งานที่เปิดอยู่, งานของฉัน, ถ่ายโดยช่างภาพ, ทดสอบกล้อง, ผลงาน, ตั้งค่าเครื่อง', en: 'Go to Open event, My events, Photographer mode, Camera test, Results, This computer' },
  { keys: ['Ctrl + G'], th: 'เริ่มโหมดแขก', en: 'Start guest mode' },
  { keys: ['F11'], th: 'เต็มจอ / ออกจากเต็มจอ (หน้าพนักงาน)', en: 'Toggle full screen (operator screens)' },
  { keys: ['?', 'F1'], th: 'เปิดหน้ารวมคีย์ลัดนี้', en: 'Open this shortcut list' },
];

export function ShortcutList({ th }: { th: boolean }) {
  const section = (title: string, rows: Row[]) => <section className="shortcut-group"><h3>{title}</h3><dl>{rows.map(row => <div key={row.en}><dt>{row.keys.map(key => <kbd key={key}>{key}</kbd>)}</dt><dd>{th ? row.th : row.en}</dd></div>)}</dl></section>;
  return <div className="shortcut-list">
    {section(th ? 'ตอนแขกถ่ายรูป' : 'While guests shoot', GUEST_ROWS)}
    {section(th ? 'หน้าพนักงาน' : 'Operator', OPERATOR_ROWS)}
    <Explain th={th} className="muted" text={th ? 'ปุ่มกด USB และรีโมตส่วนใหญ่เสียบแล้วใช้ได้เลย' : 'Most USB buttons and remotes work as soon as they are plugged in.'} more={th ? 'ปุ่มส่วนใหญ่ตั้งมาเป็น Space, Enter หรือ Page Down อยู่แล้ว ถ้าปุ่มของคุณส่งปุ่มอื่น ให้ตั้งในโปรแกรมของปุ่มนั้นเป็น Space' : 'They already send Space, Enter or Page Down. If yours sends another key, set it to Space in the button\'s own utility.'} />
  </div>;
}

export function ShortcutDialog({ th, onClose }: { th: boolean; onClose: () => void }) {
  return <div className="photo-modal-backdrop" role="presentation" onClick={onClose}>
    <section className="photo-modal shortcut-dialog" role="dialog" aria-modal="true" aria-label={th ? 'คีย์ลัด' : 'Keyboard shortcuts'} onClick={event => event.stopPropagation()}>
      <header><h2>{th ? 'คีย์ลัด' : 'Keyboard shortcuts'}</h2><button type="button" className="camera-secondary" onClick={onClose}>{th ? 'ปิด' : 'Close'}</button></header>
      <ShortcutList th={th} />
    </section>
  </div>;
}
