import { useState } from 'react';

/**
 * Real camera shutter through digiCamControl. When on, a round with the external camera counts down on screen and
 * KOKO presses the shutter itself; the picture still arrives through the folder import (digiCamControl's session folder).
 */
export type RemoteShutterSettings = { enabled: boolean; url: string };
const KEY = 'koko.remoteShutter.v1';
const DEFAULT_URL = 'http://127.0.0.1:5513';

export function loadRemoteShutter(): RemoteShutterSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {};
    return { enabled: v.enabled === true, url: typeof v.url === 'string' && v.url.length <= 100 ? v.url : DEFAULT_URL };
  } catch { return { enabled: false, url: DEFAULT_URL }; }
}
const save = (value: RemoteShutterSettings) => localStorage.setItem(KEY, JSON.stringify(value));

export function shutterErrorText(code: string, th: boolean) {
  if (code === 'invalid_url') return th ? 'ที่อยู่ digiCamControl ไม่ถูกต้อง ต้องเป็นเครื่องนี้ เช่น http://127.0.0.1:5513' : 'The digiCamControl address must be on this computer, e.g. http://127.0.0.1:5513';
  if (code === 'timeout') return th ? 'digiCamControl ไม่ตอบ ตรวจว่ากล้องเปิดอยู่และต่อสาย USB แล้ว' : 'digiCamControl did not answer. Check that the camera is on and connected.';
  if (code === 'refused') return th ? 'digiCamControl ถ่ายไม่สำเร็จ ตรวจกล้อง (แบตเตอรี่ การ์ด โฟกัส) แล้วลองใหม่' : 'digiCamControl could not take the picture. Check the camera (battery, card, focus).';
  return th ? 'ติดต่อ digiCamControl ไม่ได้ เปิดโปรแกรม digiCamControl และเปิด "Use web server" ในการตั้งค่า' : 'Cannot reach digiCamControl. Open it and turn on "Use web server" in its settings.';
}

export function RemoteShutterSettingsSection({ th, onMessage }: { th: boolean; onMessage: (value: string) => void }) {
  const [settings, setSettings] = useState<RemoteShutterSettings>(loadRemoteShutter);
  const [testing, setTesting] = useState(false);
  const update = (next: RemoteShutterSettings) => { setSettings(next); save(next); };
  async function test() {
    setTesting(true);
    try {
      const result = await window.koko.remoteShutter(settings.url);
      onMessage(result.ok ? (th ? 'สั่งกล้องถ่ายแล้ว ตรวจว่ารูปเข้ามาในโฟลเดอร์ของ digiCamControl' : 'The camera was told to shoot. Check that the photo reached the digiCamControl folder.') : shutterErrorText(result.code, th));
    } finally { setTesting(false); }
  }
  // digiCamControl is Windows-only and must run on this computer.
  if (window.koko.isMacOS) return <section className="storage-settings"><div><strong>{th ? 'กดชัตเตอร์กล้องจริงอัตโนมัติ (digiCamControl)' : 'Automatic camera shutter (digiCamControl)'}</strong><p>{th ? 'บน Mac ใช้ไม่ได้ เพราะ digiCamControl มีแค่บน Windows ให้กดชัตเตอร์ที่ตัวกล้องหรือใช้รีโมตของกล้องแทน' : 'Not available on a Mac: digiCamControl runs on Windows only. Press the camera’s shutter or use its remote instead.'}</p></div></section>;
  return <section className="storage-settings"><div><strong>{th ? 'กดชัตเตอร์กล้องจริงอัตโนมัติ (digiCamControl)' : 'Automatic camera shutter (digiCamControl)'}</strong>
    <p>{th
      ? 'สำหรับโหมดกล้องภายนอก: โปรแกรมนับถอยหลังบนจอแล้วกดชัตเตอร์กล้องให้เอง รองรับ Canon, Nikon, Sony ผ่าน digiCamControl (ฟรี) ในเครื่องนี้'
      : 'For the external camera mode: KOKO counts down on screen and presses the camera shutter itself. Works with Canon, Nikon and Sony through digiCamControl (free) on this computer.'}</p>
    <ol>
      <li>{th ? 'ติดตั้งและเปิด digiCamControl ต่อกล้องด้วยสาย USB' : 'Install and open digiCamControl, connect the camera by USB.'}</li>
      <li>{th ? 'ใน digiCamControl: Settings → Webserver → เปิด "Use web server" (พอร์ต 5513)' : 'In digiCamControl: Settings → Webserver → turn on "Use web server" (port 5513).'}</li>
      <li>{th ? 'ตั้งโฟลเดอร์เซฟรูปของ digiCamControl ให้ตรงกับโฟลเดอร์ที่ KOKO ดึงรูป (โหมดโฟลเดอร์)' : 'Point digiCamControl\'s save folder at the folder KOKO imports from (folder mode).'}</li>
    </ol>
    <label className="audio-toggle"><input type="checkbox" checked={settings.enabled} onChange={e => update({ ...settings, enabled: e.target.checked })} /> <span>{th ? 'เปิดใช้การกดชัตเตอร์อัตโนมัติ' : 'Press the shutter automatically'}</span></label>
    <div className="auto-mode-grid">
      <label>{th ? 'ที่อยู่ digiCamControl' : 'digiCamControl address'}<input value={settings.url} maxLength={100} onChange={e => update({ ...settings, url: e.target.value })} /></label>
    </div>
    <button type="button" className="camera-secondary" disabled={testing} onClick={() => void test()}>{testing ? (th ? 'กำลังทดสอบ…' : 'Testing…') : (th ? 'ทดสอบถ่าย 1 รูป' : 'Test: take 1 photo')}</button>
  </div></section>;
}
