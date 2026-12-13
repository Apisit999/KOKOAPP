import { useState } from 'react';
import { Explain } from './ui-common';

/**
 * Real camera shutter through digiCamControl. When on, a round with the external camera counts down on screen and
 * Keepsake presses the shutter itself; the picture still arrives through the folder import (digiCamControl's session folder).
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
  // A Mac presses the shutter of the USB camera through gphoto2 instead of digiCamControl.
  if (window.koko.isMacOS) {
    if (code === 'timeout') return th ? 'กล้องไม่ถ่ายภายในเวลาที่กำหนด ตรวจว่ากล้องเปิดอยู่ โฟกัสได้ และมีการ์ด' : 'The camera did not take the picture in time. Check that it is on, can focus and has a card.';
    if (code === 'refused') return th ? 'กล้องถ่ายไม่สำเร็จ ตรวจกล้อง (แบตเตอรี่ การ์ด โฟกัส) แล้วลองใหม่' : 'The camera could not take the picture. Check the camera (battery, card, focus).';
    return th ? 'ยังไม่พบกล้อง USB เปิด "ดึงภาพจากกล้องผ่าน USB" ในตั้งค่า และรอจนขึ้นว่าพบกล้อง' : 'No USB camera is ready. Turn on “USB camera photo import” in Settings and wait until it finds the camera.';
  }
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
      onMessage(result.ok ? window.koko.isMacOS ? (th ? 'กล้องถ่ายแล้ว รูปกำลังเข้าคลังภาพ' : 'The camera took the picture; it is on its way to the library.') : (th ? 'สั่งกล้องถ่ายแล้ว ตรวจว่ารูปเข้ามาในโฟลเดอร์ของ digiCamControl' : 'The camera was told to shoot. Check that the photo reached the digiCamControl folder.') : shutterErrorText(result.code, th));
    } finally { setTesting(false); }
  }
  // A Mac has no digiCamControl: the USB camera import (gphoto2) presses the shutter, so there is no address to set.
  if (window.koko.isMacOS) return <section className="storage-settings"><div><strong>{th ? 'กดชัตเตอร์กล้องจริงอัตโนมัติ' : 'Automatic camera shutter'}</strong>
    <p>{th ? 'สำหรับโหมดกล้องภายนอก: โปรแกรมนับถอยหลังบนจอแล้วกดชัตเตอร์กล้องที่ต่อสาย USB ให้เอง ต้องเปิด "ดึงภาพจากกล้องผ่าน USB" ด้านล่างก่อน' : 'For the external camera mode: Keepsake counts down on screen and presses the shutter of the USB camera itself. Turn on “USB camera photo import” below first.'}</p>
    <label className="audio-toggle"><input type="checkbox" checked={settings.enabled} onChange={e => update({ ...settings, enabled: e.target.checked })} /> <span>{th ? 'เปิดใช้การกดชัตเตอร์อัตโนมัติ' : 'Press the shutter automatically'}</span></label>
    <button type="button" className="camera-secondary" disabled={testing} onClick={() => void test()}>{testing ? (th ? 'กำลังทดสอบ…' : 'Testing…') : (th ? 'ทดสอบถ่าย 1 รูป' : 'Test: take 1 photo')}</button>
  </div></section>;
  return <section className="storage-settings"><div><strong>{th ? 'กดชัตเตอร์กล้องจริงอัตโนมัติ (digiCamControl)' : 'Automatic camera shutter (digiCamControl)'}</strong>
    <Explain th={th} text={th ? 'โปรแกรมนับถอยหลังแล้วกดชัตเตอร์กล้องให้เอง ผ่าน digiCamControl (ฟรี)' : 'Keepsake counts down and presses the camera shutter itself, through digiCamControl (free).'} more={th ? 'ใช้กับโหมดกล้องภายนอก รองรับ Canon, Nikon, Sony ที่ต่อกับเครื่องนี้ ทำตามขั้นตอนด้านล่าง' : 'For the external camera mode. Works with Canon, Nikon and Sony on this computer; follow the steps below.'} />
    <ol>
      <li>{th ? 'ติดตั้งและเปิด digiCamControl ต่อกล้องด้วยสาย USB' : 'Install and open digiCamControl, connect the camera by USB.'}</li>
      <li>{th ? 'ใน digiCamControl: Settings → Webserver → เปิด "Use web server" (พอร์ต 5513)' : 'In digiCamControl: Settings → Webserver → turn on "Use web server" (port 5513).'}</li>
      <li>{th ? 'ตั้งโฟลเดอร์เซฟรูปของ digiCamControl ให้ตรงกับโฟลเดอร์ที่ Keepsake ดึงรูป (โหมดโฟลเดอร์)' : 'Point digiCamControl\'s save folder at the folder Keepsake imports from (folder mode).'}</li>
    </ol>
    <label className="audio-toggle"><input type="checkbox" checked={settings.enabled} onChange={e => update({ ...settings, enabled: e.target.checked })} /> <span>{th ? 'เปิดใช้การกดชัตเตอร์อัตโนมัติ' : 'Press the shutter automatically'}</span></label>
    <div className="auto-mode-grid">
      <label>{th ? 'ที่อยู่ digiCamControl' : 'digiCamControl address'}<input value={settings.url} maxLength={100} onChange={e => update({ ...settings, url: e.target.value })} /></label>
    </div>
    <button type="button" className="camera-secondary" disabled={testing} onClick={() => void test()}>{testing ? (th ? 'กำลังทดสอบ…' : 'Testing…') : (th ? 'ทดสอบถ่าย 1 รูป' : 'Test: take 1 photo')}</button>
  </div></section>;
}
