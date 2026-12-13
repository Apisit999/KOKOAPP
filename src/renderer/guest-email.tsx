import { useState } from 'react';
import { Explain } from './ui-common';

/** Per event (see event-profile.ts): whether guests may type an email address at the booth to get their round's link. */
export const GUEST_EMAIL_KEY = 'koko.guest-email.v1';
export type GuestEmailSettings = { enabled: boolean };
export function loadGuestEmail(): GuestEmailSettings {
  try { const value = JSON.parse(localStorage.getItem(GUEST_EMAIL_KEY) ?? '{}'); return { enabled: value?.enabled === true }; }
  catch { return { enabled: false }; }
}

/** Event tab "Share": the owner turns the email button on for this event. */
export function GuestEmailSettingsSection({ th }: { th: boolean }) {
  const [settings, setSettings] = useState(loadGuestEmail);
  const save = (next: GuestEmailSettings) => { setSettings(next); localStorage.setItem(GUEST_EMAIL_KEY, JSON.stringify(next)); };
  return <section className="storage-settings guest-email-settings"><div><strong>{th ? 'ส่งรูปทางอีเมล' : 'Email the photos'}</strong><Explain th={th} text={th ? 'แขกใส่อีเมลที่จอบูธ แล้วได้ลิงก์รูปของรอบนั้นทางอีเมล' : 'Guests type their email on the booth and get a link to their round.'} more={th ? 'ต้องใช้แพ็กเกจที่มีคลาวด์ มีแป้นพิมพ์บนจอ ถ้าเน็ตหลุด โปรแกรมจะจำอีเมลไว้แล้วส่งเองเมื่ออัปโหลดรูปครบ รอบละไม่เกิน 5 อีเมล และไม่เก็บอีเมลไว้หลังส่ง' : 'Needs a plan with the cloud. On-screen keyboard. When the internet is down, the address waits on this computer and the email goes out once the photos are uploaded. Up to 5 addresses per round; addresses are not kept after sending.'} /></div>
    <label className="audio-toggle"><input type="checkbox" checked={settings.enabled} onChange={event => save({ enabled: event.target.checked })} /> <span>{settings.enabled ? (th ? 'เปิดอยู่' : 'On') : (th ? 'ปิดอยู่' : 'Off')}</span></label>
  </section>;
}

const ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const QUICK = ['@gmail.com', '@hotmail.com', '@outlook.com', '@icloud.com', '.com', '.co.th'];
const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());

/**
 * Guest review screen: "Email me the photos" with an on-screen keyboard (booth screens usually have no keyboard).
 * onTyping pauses the automatic end of the round while the guest is typing.
 */
export function GuestEmailShare({ th, sessionId, onTyping }: { th: boolean; sessionId: string; onTyping?: (typing: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [sentTo, setSentTo] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const show = (next: boolean) => { setOpen(next); onTyping?.(next); if (next) setMessage(''); };
  const press = (key: string) => setValue(current => key === 'back' ? current.slice(0, -1) : (current + key).slice(0, 254));
  async function send() {
    if (!looksLikeEmail(value) || busy) { setMessage(th ? 'อีเมลยังไม่ถูกต้อง ลองตรวจอีกครั้ง' : 'That address does not look right yet.'); return; }
    setBusy(true);
    try {
      const result = await window.koko.queueGuestEmail(sessionId, value.trim(), th ? 'th' : 'en');
      if (result === 'queued' || result === 'duplicate') { setSentTo(list => list.includes(value.trim().toLowerCase()) ? list : [...list, value.trim().toLowerCase()]); setValue(''); show(false); }
      else setMessage(result === 'invalid' ? (th ? 'อีเมลยังไม่ถูกต้อง ลองตรวจอีกครั้ง' : 'That address does not look right yet.')
        : result === 'full' ? (th ? 'รอบนี้ส่งอีเมลครบ 5 รายการแล้ว ใช้ QR แทนได้เลย' : 'This round already has 5 addresses. Please use the QR code.')
        : (th ? 'รอบนี้ส่งทางอีเมลไม่ได้ กรุณาสแกน QR แทน' : 'This round cannot be emailed. Please scan the QR code.'));
    } catch { setMessage(th ? 'ส่งไม่สำเร็จ กรุณาสแกน QR แทน' : 'Could not send. Please scan the QR code.'); }
    finally { setBusy(false); }
  }
  return <div className="guest-email">
    {sentTo.length > 0 && <p className="guest-email-done" role="status">{th ? `จะส่งลิงก์รูปไปที่ ${sentTo.join(', ')} เมื่ออัปโหลดรูปครบ` : `We will email the link to ${sentTo.join(', ')} once the photos are uploaded.`}</p>}
    {!open ? <button type="button" className="camera-secondary guest-email-open" onClick={() => show(true)}>✉ {sentTo.length ? (th ? 'ส่งให้อีเมลอื่นอีก' : 'Send to another email') : (th ? 'รับรูปทางอีเมล' : 'Email me the photos')}</button>
      : <div className="guest-email-backdrop"><div className="guest-email-panel" role="dialog" aria-modal="true" aria-label={th ? 'กรอกอีเมล' : 'Type your email'}>
        <strong className="guest-email-title">{th ? 'กรอกอีเมลเพื่อรับลิงก์รูป' : 'Type your email to get the photo link'}</strong>
        <input className="guest-email-input" type="email" inputMode="none" autoComplete="off" spellCheck={false} value={value} placeholder={th ? 'อีเมลของคุณ' : 'your@email.com'}
          onChange={event => setValue(event.target.value.slice(0, 254))} onKeyDown={event => { if (event.key === 'Enter') void send(); }} autoFocus aria-label={th ? 'อีเมล' : 'Email'} />
        <div className="guest-email-quick">{QUICK.map(key => <button key={key} type="button" onPointerDown={event => { event.preventDefault(); press(key); }}>{key}</button>)}</div>
        <div className="guest-email-keys">
          {ROWS.map(row => <div key={row}>{row.split('').map(key => <button key={key} type="button" onPointerDown={event => { event.preventDefault(); press(key); }}>{key}</button>)}</div>)}
          <div>{['@', '.', '_', '-'].map(key => <button key={key} type="button" onPointerDown={event => { event.preventDefault(); press(key); }}>{key}</button>)}
            <button type="button" className="guest-email-back" aria-label={th ? 'ลบ' : 'Delete'} onPointerDown={event => { event.preventDefault(); press('back'); }}>⌫</button></div>
        </div>
        {message && <p className="guest-email-error" role="alert">{message}</p>}
        <div className="guest-email-actions"><button type="button" className="camera-secondary" onClick={() => { setValue(''); show(false); }}>{th ? 'ยกเลิก' : 'Cancel'}</button>
          <button type="button" className="primary" disabled={busy || !value.trim()} onClick={() => void send()}>{th ? 'ส่งลิงก์รูป' : 'Send the link'}</button></div>
      </div></div>}
  </div>;
}
