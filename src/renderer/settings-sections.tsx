import { useEffect, useState } from 'react';
import { guestExtraShots, guestPickFrameEnabled, setGuestExtraShots, setGuestPickFrameEnabled } from './templates';
import { AUTO_MODE_KEY, normalizeAutoMode, type AutoModeSettings as AutoModeSettingsValue } from '../shared/auto-mode';
import QRCode from 'qrcode';
import { eventPrinted, loadPrintLimits, resetEventPrints, savePrintLimits } from './print-limits-store';
import type { PrintLimits } from '../shared/print-limits';
import type { CameraFolderWatchStatus, CameraUsbStatus, GalleryCheck, GalleryInfo, KokoMemoryStatus, PhoneCameraStatus, FtpReceiverStatus, TabletFrameStatus } from '../shared/contract';
import { Explain } from './ui-common';

export function GuestGallerySettings({ th, storageReady, onMessage }: { th: boolean; storageReady: boolean; onMessage: (value: string) => void }) {
  const [info, setInfo] = useState<GalleryInfo | null>(null);
  const [address, setAddress] = useState('');
  const [days, setDays] = useState(30);
  const [check, setCheck] = useState<GalleryCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const load = (value: GalleryInfo) => { setInfo(value); setAddress(value.config.publicBaseUrl ?? ''); setDays(value.config.ttlDays); };
  useEffect(() => { void window.koko.getGalleryStatus().then(load).catch(() => undefined); }, []);
  useEffect(() => {
    if (!info?.server.enabled) return;
    const timer = window.setInterval(() => { void window.koko.getGalleryStatus().then(value => setInfo(value)).catch(() => undefined); }, 4000);
    return () => window.clearInterval(timer);
  }, [info?.server.enabled]);
  async function save(enabled: boolean) {
    setBusy(true); setCheck(null);
    try { load(await window.koko.configureGallery({ enabled, publicBaseUrl: address.trim() || null, ttlDays: days })); }
    catch (error) { onMessage(error instanceof Error ? error.message : (th ? 'ตั้งค่าแกลเลอรีไม่สำเร็จ' : 'Could not save the gallery settings.')); }
    finally { setBusy(false); }
  }
  async function test() {
    setBusy(true);
    try { setCheck(await window.koko.checkGalleryPublicAddress()); } catch { setCheck({ ok: false, reason: 'error' }); } finally { setBusy(false); }
  }
  const enabled = Boolean(info?.server.enabled);
  const target = info?.config.publicBaseUrl ?? info?.lanUrl ?? null;
  return <section className="storage-settings"><div><strong>{th ? 'แกลเลอรีของแขก (QR ให้ทุกคนโหลดรูป)' : 'Guest gallery (QR for everyone to download)'}</strong>
    <Explain th={th} text={th ? 'จบรอบแล้วมี QR ให้แขกสแกนดูและบันทึกรูปลงมือถือ ไม่ต้องลงแอป' : 'After each round a QR code lets guests view and save their photos, no app needed.'} more={th ? 'รูปถูกส่งจากเครื่องนี้โดยตรง จึงต้องเปิดเครื่องและแอปไว้ตลอด แขกไม่ต้องล็อกอิน' : 'Photos are served from this computer, so keep it and the app running. Guests do not log in.'} />
    {/* Most booths use venue Wi‑Fi: the internet address and link lifetime are for the few who set up a tunnel. */}
    <details className="inline-advanced" open={Boolean(address)}><summary>{th ? 'ตั้งค่าขั้นสูง' : 'Advanced settings'}</summary>
      <label>{th ? 'ที่อยู่สาธารณะ (เช่น https://photos.โดเมนของคุณ.com) — เว้นว่างถ้าใช้เฉพาะ Wi‑Fi ในงาน' : 'Public address (e.g. https://photos.yourdomain.com) — leave empty for venue Wi‑Fi only'}<input value={address} onChange={event => setAddress(event.target.value)} placeholder="https://photos.example.com" disabled={enabled} /></label>
      <label>{th ? 'เก็บลิงก์ไว้กี่วัน' : 'Keep links for (days)'}<input type="number" min={1} max={365} value={days} onChange={event => setDays(Math.max(1, Math.min(365, Number(event.target.value) || 30)))} disabled={enabled} /></label>
    </details>
    {enabled && target && <small style={{ wordBreak: 'break-all' }}>{th ? `QR จะชี้ไปที่: ${target}` : `QR points to: ${target}`}</small>}
    {enabled && !info?.config.publicBaseUrl && <small>{th ? 'ตอนนี้เปิดได้เฉพาะคนที่ต่อ Wi‑Fi เดียวกับเครื่องนี้ ถ้าต้องการให้เปิดได้จากทุกที่ ใส่ที่อยู่สาธารณะแล้วทำตามขั้นตอน Cloudflare Tunnel ในคู่มือ' : 'Right now only people on the same Wi‑Fi can open it. To open it from anywhere, enter a public address and follow the Cloudflare Tunnel guide.'}</small>}
    {enabled && <small>{th ? `เปิดหน้าแกลเลอรี ${info?.server.servedPages ?? 0} ครั้ง · ส่งรูป ${info?.server.servedPhotos ?? 0} ไฟล์` : `${info?.server.servedPages ?? 0} page view(s) · ${info?.server.servedPhotos ?? 0} photo(s) served`}</small>}
    {check && <small className={check.ok ? undefined : 'storage-warning'}>{check.ok ? (th ? '✓ เปิดจากอินเทอร์เน็ตได้แล้ว' : '✓ Reachable from the internet') : (th ? `✗ เปิดจากอินเทอร์เน็ตไม่ได้ (${check.reason ?? check.status ?? ''}) ${check.reason === 'ENOTFOUND' ? 'เครื่องนี้ยังไม่เห็นชื่อโดเมน (DNS เพิ่งสร้าง) รอสักครู่แล้วลองใหม่ หรือลองสแกนด้วยมือถือที่ใช้ 4G' : 'ตรวจว่า Tunnel ทำงานอยู่'}` : `✗ Not reachable from the internet (${check.reason ?? check.status ?? ''}). Check that the tunnel is running.`)}</small>}
    {info?.server.lastError && <small className="storage-warning">{info.server.lastError}</small>}</div>
    <div><button className="camera-secondary" onClick={() => void save(!enabled)} disabled={busy || (!storageReady && !enabled)}>{busy ? (th ? 'กำลังตั้งค่า…' : 'Working…') : enabled ? (th ? 'ปิดแกลเลอรี' : 'Turn off') : (th ? 'เปิดแกลเลอรีของแขก' : 'Turn on guest gallery')}</button> {enabled && info?.config.publicBaseUrl && <button className="camera-secondary" onClick={() => void test()} disabled={busy}>{th ? 'ตรวจว่าเปิดจากข้างนอกได้' : 'Check public access'}</button>}</div></section>;
}

export function PhoneCameraSettings({ th, storageReady, onMessage }: { th: boolean; storageReady: boolean; onMessage: (value: string) => void }) {
  const [phone, setPhone] = useState<PhoneCameraStatus>({ enabled: false, url: null, receivedCount: 0, lastError: null });
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void window.koko.getPhoneCameraStatus().then(setPhone).catch(() => undefined); }, []);
  useEffect(() => {
    if (!phone.enabled) return;
    const timer = window.setInterval(() => { void window.koko.getPhoneCameraStatus().then(setPhone).catch(() => undefined); }, 2000);
    return () => window.clearInterval(timer);
  }, [phone.enabled]);
  useEffect(() => {
    let current = true;
    if (!phone.url) { setQr(''); return; }
    void QRCode.toDataURL(phone.url, { errorCorrectionLevel: 'M', margin: 2, width: 220 }).then(value => { if (current) setQr(value); }).catch(() => { if (current) setQr(''); });
    return () => { current = false; };
  }, [phone.url]);
  async function toggle() {
    setBusy(true);
    try { setPhone(phone.enabled ? await window.koko.stopPhoneCamera() : await window.koko.startPhoneCamera()); }
    catch (error) { onMessage(error instanceof Error ? error.message : (th ? 'เปิดโหมดมือถือเป็นกล้องไม่สำเร็จ' : 'Could not start phone camera.')); }
    finally { setBusy(false); }
  }
  return <section className="storage-settings"><div><strong>{th ? 'ใช้มือถือเป็นกล้อง' : 'Phone as camera'}</strong><Explain th={th} text={th ? 'ใช้มือถือเครื่องไหนก็ได้ถ่ายรูปส่งเข้าแอป โดยสแกน QR' : 'Any phone can shoot and send photos in by scanning a QR code.'} more={th ? 'ใช้ได้ทั้ง iPhone และ Android ต้องเชื่อม Wi‑Fi เดียวกับคอมพิวเตอร์เครื่องนี้ ไม่ต้องใช้อินเทอร์เน็ต และไม่ต้องลงแอปในมือถือ' : 'iPhone or Android. It must be on the same Wi‑Fi as this computer. No internet and no phone app needed.'} />{phone.enabled && qr && <img src={qr} alt={th ? 'QR สำหรับเปิดกล้องมือถือ' : 'QR code to open the phone camera'} width={180} height={180} style={{ background: '#fff', borderRadius: 8, margin: '8px 0' }} />}{phone.enabled && phone.url && <small style={{ wordBreak: 'break-all' }}>{phone.url}</small>}{phone.enabled && <small>{th ? `รับรูปจากมือถือแล้ว ${phone.receivedCount} ภาพ · QR นี้ใช้ได้จนกว่าจะหยุดหรือปิดแอป อย่าแชร์ให้คนนอก` : `${phone.receivedCount} photo(s) received · this QR works until you stop or quit; do not share it outside the venue`}</small>}{phone.lastError && <small className="storage-warning">{phone.lastError}</small>}{phone.enabled && <small>{th ? 'ถ้า Windows ถามเรื่อง Firewall ให้กดอนุญาตสำหรับเครือข่ายส่วนตัว' : 'If Windows asks about the firewall, allow private networks.'}</small>}</div><button className="camera-secondary" onClick={() => void toggle()} disabled={busy || (!storageReady && !phone.enabled)}>{busy ? (th ? 'กำลังตั้งค่า…' : 'Working…') : phone.enabled ? (th ? 'หยุด' : 'Stop') : (th ? 'เปิดโหมดมือถือเป็นกล้อง' : 'Start phone camera')}</button></section>;
}

export function AutoModeSettings({ th, onMessage }: { th: boolean; onMessage: (value: string) => void }) {
  const [auto, setAuto] = useState<AutoModeSettingsValue>(() => { try { return normalizeAutoMode(JSON.parse(localStorage.getItem(AUTO_MODE_KEY) ?? 'null')); } catch { return normalizeAutoMode(null); } });
  const [printers, setPrinters] = useState<{ name: string; displayName: string }[]>([]);
  useEffect(() => { void window.koko.listPrintPrinters().then(list => setPrinters(list)).catch(() => undefined); }, []);
  function save(next: AutoModeSettingsValue) {
    const value = normalizeAutoMode(next);
    try { localStorage.setItem(AUTO_MODE_KEY, JSON.stringify(value)); setAuto(value); }
    catch { onMessage(th ? 'บันทึกโหมดอัตโนมัติไม่สำเร็จ' : 'Could not save auto mode.'); }
  }
  const finishOptions = [0, 15, 30, 45, 60] as const;
  return <section className="storage-settings"><div><strong>{th ? 'โหมดอัตโนมัติ (ไม่ต้องมีเจ้าหน้าที่)' : 'Auto mode (unattended)'}</strong>
    <Explain th={th} text={th ? 'แขกถ่ายเสร็จแล้ว บูธทำต่อให้เองจนจบรอบ รวมถึงพิมพ์รูป' : 'After the guest shoots, the booth finishes the round by itself, printing included.'} more={th ? 'ลำดับ: ใส่เทมเพลต → แสดงภาพและ QR ให้สแกน → จบรอบเองตามเวลา → พิมพ์รูปจากเทมเพลต ถ้าแขกกด “ถ่ายใหม่” จะไม่พิมพ์รูปที่ไม่ใช้ ใบเสร็จ QR ตั้งพิมพ์อัตโนมัติได้ในส่วนเครื่องพิมพ์ใบเสร็จ' : 'Order: template → result and QR on screen → the round ends on its own → the template picture prints. A retake is never printed. The QR receipt has its own auto-print switch in the receipt printer settings.'} />
    <label className="audio-toggle"><input type="checkbox" checked={auto.enabled} onChange={event => save({ ...auto, enabled: event.target.checked })} /> <span>{th ? 'เปิดโหมดอัตโนมัติ' : 'Turn on auto mode'}</span></label>
    {auto.enabled && <>
      <label className="audio-toggle"><input type="checkbox" checked={auto.printPhoto} onChange={event => save({ ...auto, printPhoto: event.target.checked })} /> <span>{th ? 'พิมพ์รูปจากเทมเพลตอัตโนมัติ' : 'Print the template picture automatically'}</span></label>
      {auto.printPhoto && <div className="auto-mode-grid">
        <label>{th ? 'เครื่องพิมพ์รูป' : 'Photo printer'}<select value={auto.printerName} onChange={event => save({ ...auto, printerName: event.target.value })}><option value="">{th ? 'เครื่องพิมพ์หลักของ Windows' : 'Windows default printer'}</option><option value="__koko_simulated_printer__">{th ? 'จำลองการพิมพ์ (ไม่ใช้กระดาษ)' : 'Simulated (no paper)'}</option>{printers.map(printer => <option key={printer.name} value={printer.name}>{printer.displayName || printer.name}</option>)}</select></label>
        <label>{th ? 'เครื่องพิมพ์ที่ 2 (พิมพ์สลับกัน)' : 'Second printer (alternate)'}<select value={auto.secondPrinterName} onChange={event => save({ ...auto, secondPrinterName: event.target.value })}><option value="">{th ? 'ไม่ใช้' : 'None'}</option><option value="__koko_simulated_printer__">{th ? 'จำลองการพิมพ์ (ไม่ใช้กระดาษ)' : 'Simulated (no paper)'}</option>{printers.map(printer => <option key={printer.name} value={printer.name}>{printer.displayName || printer.name}</option>)}</select></label>
        {auto.secondPrinterName && <small className="auto-mode-note">{th ? 'แต่ละรอบจะสลับเครื่องพิมพ์กัน ช่วยให้คิวพิมพ์ไม่ยาวในงานที่คนเยอะ ถ้าส่งงานเข้าเครื่องหนึ่งไม่ได้ จะส่งไปอีกเครื่องเอง ใส่กระดาษขนาดเดียวกันทั้งสองเครื่อง' : 'Rounds alternate between the two printers so the queue stays short at busy events. If a job cannot be sent to one, it goes to the other. Load the same paper in both.'}</small>}
        <label>{th ? 'กระดาษ' : 'Paper'}<select value={auto.paper} onChange={event => save({ ...auto, paper: event.target.value as AutoModeSettingsValue['paper'] })}><option value="4x6">4×6</option><option value="A5">A5</option><option value="A4">A4</option><option value="Letter">Letter</option></select></label>
        <label>{th ? 'จำนวนแผ่น' : 'Copies'}<select value={auto.copies} onChange={event => save({ ...auto, copies: Number(event.target.value) })}>{[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="audio-toggle"><input type="checkbox" checked={auto.landscape} onChange={event => save({ ...auto, landscape: event.target.checked })} /> <span>{th ? 'แนวนอน' : 'Landscape'}</span></label>
        <label className="audio-toggle"><input type="checkbox" checked={auto.stripTwoUp} onChange={event => save({ ...auto, stripTwoUp: event.target.checked })} /> <span>{th ? 'แถบ 2×6: พิมพ์ 2 แถบต่อแผ่น 4×6' : '2×6 strips: two per 4×6 sheet'}</span></label>
      </div>}
      <label>{th ? 'แสดงผลและ QR ให้แขกนานเท่าไรก่อนจบรอบเอง' : 'How long the result and QR stay before the round finishes'}<select value={auto.finishSeconds} onChange={event => save({ ...auto, finishSeconds: Number(event.target.value) as AutoModeSettingsValue['finishSeconds'] })}>{finishOptions.map(value => <option key={value} value={value}>{value === 0 ? (th ? 'ไม่จบเอง (รอแขกกด)' : 'Never (wait for a tap)') : (th ? `${value} วินาที` : `${value} seconds`)}</option>)}</select></label>
      <small>{th ? 'ต้องเลือกเทมเพลตสำหรับแขกไว้ และใช้โหมดแขก รูปจะพิมพ์เมื่อแขกกด “ยืนยันจบรอบ” หรือเมื่อหมดเวลา' : 'Choose a guest template and use guest mode. Printing happens when the guest taps Finish or the timer ends.'}</small>
    </>}
  </div></section>;
}

/** Print limits: copies per round, prints per event, and whether guests pick their own number of copies. */
export function PrintLimitsSettings({ th, activeEventId, activeEventName, onMessage }: { th: boolean; activeEventId: string | null; activeEventName: string | null; onMessage: (value: string) => void }) {
  const [limits, setLimits] = useState<PrintLimits>(loadPrintLimits);
  const [used, setUsed] = useState(() => eventPrinted(activeEventId));
  useEffect(() => setUsed(eventPrinted(activeEventId)), [activeEventId]);
  function save(next: PrintLimits) { try { savePrintLimits(next); setLimits(loadPrintLimits()); } catch { onMessage(th ? 'บันทึกการจำกัดการพิมพ์ไม่สำเร็จ' : 'Could not save print limits.'); } }
  return <section className="storage-settings"><div><strong>{th ? 'จำกัดการพิมพ์' : 'Print limits'}</strong>
    <p>{th ? 'คุมต้นทุนกระดาษ: จำนวนใบสูงสุดต่อรอบ (รวมพิมพ์ซ้ำ) และต่องาน ใช้ทั้งหน้าถ่ายหน้างานและโหมดแขก' : 'Keep paper costs in check: most copies per round (reprints included) and per event. Applies to on-site shooting and guest mode.'}</p>
    <div className="auto-mode-grid">
      <label>{th ? 'สูงสุดต่อรอบ' : 'Most per round'}<select value={limits.perRound} onChange={event => save({ ...limits, perRound: Number(event.target.value) })}>{[1, 2, 3, 4, 5, 6, 8, 10].map(value => <option key={value} value={value}>{th ? `${value} ใบ` : value}</option>)}</select></label>
      <label>{th ? 'สูงสุดต่องาน (0 = ไม่จำกัด)' : 'Most per event (0 = no limit)'}<input type="number" min={0} max={100000} step={10} value={limits.perEvent} onChange={event => save({ ...limits, perEvent: Number(event.target.value) || 0 })} /></label>
    </div>
    <label className="audio-toggle"><input type="checkbox" checked={limits.guestChoose} onChange={event => save({ ...limits, guestChoose: event.target.checked })} /> <span>{th ? 'ให้แขกเลือกจำนวนใบเองบนจอ (โหมดแขก + โหมดอัตโนมัติ)' : 'Guests choose how many copies on screen (guest mode + auto mode)'}</span></label>
    <div className="print-limits-used"><small>{th ? `งาน "${activeEventName ?? 'ไม่ระบุงาน'}" พิมพ์ไปแล้ว ${used} ใบ${limits.perEvent ? ` จาก ${limits.perEvent}` : ''}` : `"${activeEventName ?? 'No event'}" has printed ${used}${limits.perEvent ? ` of ${limits.perEvent}` : ''}.`}</small>
    {used > 0 && <button className="camera-secondary" onClick={() => { resetEventPrints(activeEventId); setUsed(0); }}>{th ? 'เริ่มนับใหม่สำหรับงานนี้' : 'Reset the count for this event'}</button>}</div>
  </div></section>;
}

export function GuestFramePickSettings({ th }: { th: boolean }) {
  const [on, setOn] = useState(() => guestPickFrameEnabled());
  return <section className="storage-settings"><div><strong>{th ? 'ให้แขกเลือกกรอบเองบนจอตู้' : 'Guests choose the frame on the booth screen'}</strong><p>{th ? 'ในโหมดแขก จะมีการ์ดกรอบทุกแบบที่คุณสร้างไว้ให้แขกแตะเลือกก่อนถ่าย ระหว่างถ่ายจะล็อกไว้ (ต้องมีเทมเพลตอย่างน้อย 2 แบบ)' : 'In guest mode, every frame you made is shown as a card the guest taps before shooting; it is locked during a round (needs at least 2 templates).'}</p></div><label className="audio-toggle"><input type="checkbox" checked={on} onChange={event => { setGuestPickFrameEnabled(event.target.checked); setOn(event.target.checked); }} /> <span>{on ? (th ? 'เปิดอยู่' : 'On') : (th ? 'ปิดอยู่' : 'Off')}</span></label></section>;
}

export function GuestExtraShotsSettings({ th }: { th: boolean }) {
  const [extra, setExtra] = useState(() => guestExtraShots());
  return <section className="storage-settings"><div><strong>{th ? 'ถ่ายเผื่อให้แขกเลือกภาพเอง' : 'Spare shots: guests choose their photos'}</strong><Explain th={th} text={th ? 'ถ่ายมากกว่าช่องในกรอบ แล้วให้แขกเลือกภาพที่ชอบ' : 'Shoot more photos than the frame has boxes; the guest picks the ones to keep.'} more={th ? 'ตัวอย่าง: กรอบ 3 ภาพ ถ่าย 5 เลือก 3 ภาพที่ไม่ได้เลือกยังอยู่ในคลังและใน QR ของแขก รวมไม่เกิน 6 ภาพต่อรอบ ใช้กับโหมดแขกที่เป็นภาพนิ่ง' : 'Example: 3-box frame, shoot 5, pick 3. Unchosen photos stay in the library and the guest QR. At most 6 photos per round. Guest mode, still photos only.'} /></div><label>{th ? 'ภาพเผื่อ' : 'Spare shots'}<select value={extra} onChange={event => { const value = Number(event.target.value); setGuestExtraShots(value); setExtra(value); }}><option value={0}>{th ? 'ไม่ใช้' : 'Off'}</option><option value={1}>+1</option><option value={2}>+2</option></select></label></section>;
}

export function TabletFrameSettings({ th, onMessage }: { th: boolean; onMessage: (value: string) => void }) {
  const [tablet, setTablet] = useState<TabletFrameStatus>({ enabled: false, url: null, chosenCount: 0, lastError: null });
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void window.koko.getTabletFrameStatus().then(setTablet).catch(() => undefined); }, []);
  useEffect(() => {
    if (!tablet.enabled) return;
    const timer = window.setInterval(() => { void window.koko.getTabletFrameStatus().then(setTablet).catch(() => undefined); }, 2000);
    return () => window.clearInterval(timer);
  }, [tablet.enabled]);
  useEffect(() => {
    let current = true;
    if (!tablet.url) { setQr(''); return; }
    void QRCode.toDataURL(tablet.url, { errorCorrectionLevel: 'M', margin: 2, width: 220 }).then(value => { if (current) setQr(value); }).catch(() => { if (current) setQr(''); });
    return () => { current = false; };
  }, [tablet.url]);
  async function toggle() {
    setBusy(true);
    try { setTablet(tablet.enabled ? await window.koko.stopTabletFrames() : await window.koko.startTabletFrames()); }
    catch (error) { onMessage(error instanceof Error ? error.message : (th ? 'เปิดหน้าเลือกกรอบบน iPad ไม่สำเร็จ' : 'Could not start the tablet frame chooser.')); }
    finally { setBusy(false); }
  }
  return <section className="storage-settings"><div><strong>{th ? 'iPad ให้แขกเลือกกรอบภาพ' : 'iPad frame chooser'}</strong><Explain th={th} text={th ? 'ให้แขกเลือกกรอบจาก iPad หรือแท็บเล็ตที่วางข้างตู้' : 'Guests choose the frame on an iPad or tablet next to the booth.'} more={th ? 'สแกน QR นี้ด้วยแท็บเล็ตเครื่องนั้น แขกแตะกรอบที่ชอบ ตู้จะใช้กรอบนั้นในรอบถัดไป ต้องเชื่อม Wi‑Fi เดียวกับคอมพิวเตอร์เครื่องนี้ ไม่ต้องใช้อินเทอร์เน็ต' : 'Scan this QR with that tablet. Guests tap a frame and the booth uses it for the next round. Same Wi‑Fi as this computer; no internet needed.'} />{tablet.enabled && qr && <img src={qr} alt={th ? 'QR สำหรับเปิดหน้าเลือกกรอบ' : 'QR code to open the frame chooser'} width={180} height={180} style={{ background: '#fff', borderRadius: 8, margin: '8px 0' }} />}{tablet.enabled && tablet.url && <small style={{ wordBreak: 'break-all' }}>{tablet.url}</small>}{tablet.enabled && <small>{th ? `แขกเลือกกรอบแล้ว ${tablet.chosenCount} ครั้ง · QR นี้ใช้ได้จนกว่าจะหยุดหรือปิดแอป อย่าแชร์ให้คนนอก · ถ้าเปลี่ยนกรอบระหว่างรอบถ่าย จะมีผลกับรอบถัดไป` : `${tablet.chosenCount} choice(s) so far · this QR works until you stop or quit; do not share it outside the venue · a change during a round applies to the next one`}</small>}{tablet.lastError && <small className="storage-warning">{tablet.lastError}</small>}</div><button className="camera-secondary" onClick={() => void toggle()} disabled={busy}>{busy ? (th ? 'กำลังตั้งค่า…' : 'Working…') : tablet.enabled ? (th ? 'หยุด' : 'Stop') : (th ? 'เปิดหน้าเลือกกรอบ' : 'Start frame chooser')}</button></section>;
}

export function FtpReceiverSettings({ th, storageReady, onMessage }: { th: boolean; storageReady: boolean; onMessage: (value: string) => void }) {
  const [ftp, setFtp] = useState<FtpReceiverStatus>({ enabled: false, port: null, user: 'koko', password: '', host: null, receivedCount: 0, lastError: null });
  const [busy, setBusy] = useState(false);
  useEffect(() => { void window.koko.getFtpReceiverStatus().then(setFtp).catch(() => undefined); }, []);
  useEffect(() => {
    if (!ftp.enabled) return;
    const timer = window.setInterval(() => { void window.koko.getFtpReceiverStatus().then(setFtp).catch(() => undefined); }, 2000);
    return () => window.clearInterval(timer);
  }, [ftp.enabled]);
  async function toggle() {
    setBusy(true);
    try { setFtp(ftp.enabled ? await window.koko.stopFtpReceiver() : await window.koko.startFtpReceiver()); }
    catch (error) { onMessage(error instanceof Error ? error.message : (th ? 'เปิดตัวรับรูปทาง FTP ไม่สำเร็จ' : 'Could not start the FTP receiver.')); }
    finally { setBusy(false); }
  }
  return <section className="storage-settings"><div><strong>{th ? 'รับรูปจากกล้องทาง FTP' : 'Receive photos by FTP'}</strong><Explain th={th} text={th ? 'รับรูปจากกล้อง Wi‑Fi/FTP หรือโปรแกรมของช่างภาพเข้าอัลบั้มทันที' : 'Photos from a Wi‑Fi/FTP camera or a photographer tool join the album straight away.'} more={th ? 'รองรับ Canon / Nikon / Sony ที่มี FTP หรือ Wi‑Fi ส่งรูป JPEG เข้ามาที่คอมพิวเตอร์เครื่องนี้ผ่านเครือข่ายเดียวกัน ไม่ต้องใช้อินเทอร์เน็ต' : 'Canon / Nikon / Sony with FTP or Wi‑Fi send JPEG photos to this computer over the same network. No internet needed.'} />
    {ftp.enabled && ftp.host && ftp.port && <small style={{ display: 'block', userSelect: 'all' }}>{th ? 'ตั้งค่าในกล้อง' : 'Camera settings'}: {th ? 'เซิร์ฟเวอร์' : 'Server'} <b>{ftp.host}</b> · {th ? 'พอร์ต' : 'Port'} <b>{ftp.port}</b> · {th ? 'ผู้ใช้' : 'User'} <b>{ftp.user}</b> · {th ? 'รหัสผ่าน' : 'Password'} <b>{ftp.password}</b> · {th ? 'โหมด Passive' : 'Passive mode'}</small>}
    {ftp.enabled && !ftp.host && <small className="storage-warning">{th ? 'ไม่พบที่อยู่เครือข่าย ต่อ Wi‑Fi หรือสาย LAN เดียวกับกล้อง' : 'No network address found. Join the same Wi‑Fi or LAN as the camera.'}</small>}
    {ftp.enabled && <small>{th ? `รับรูปแล้ว ${ftp.receivedCount} ภาพ · รับเฉพาะไฟล์ JPEG (RAW จะถูกปฏิเสธ) · อย่าบอกรหัสผ่านคนนอก · ถ้า Windows ถามเรื่อง Firewall ให้กดอนุญาตสำหรับเครือข่ายส่วนตัว` : `${ftp.receivedCount} photo(s) received · JPEG only (RAW is refused) · keep the password private · if Windows asks about the firewall, allow private networks`}</small>}
    {ftp.lastError && <small className="storage-warning">{ftp.lastError}</small>}</div><button className="camera-secondary" onClick={() => void toggle()} disabled={busy || (!storageReady && !ftp.enabled)}>{busy ? (th ? 'กำลังตั้งค่า…' : 'Working…') : ftp.enabled ? (th ? 'หยุด' : 'Stop') : (th ? 'เปิดตัวรับรูป FTP' : 'Start FTP receiver')}</button></section>;
}

export function CameraUsbSettings({ th, storageReady, onMessage }: { th: boolean; storageReady: boolean; onMessage: (value: string) => void }) {
  const [usb, setUsb] = useState<CameraUsbStatus>({ enabled: false, camera: null, state: 'off', importedCount: 0, lastError: null });
  const [busy, setBusy] = useState(false);
  useEffect(() => { void window.koko.getCameraUsbStatus().then(setUsb).catch(() => undefined); }, []);
  useEffect(() => {
    if (!usb.enabled) return;
    const timer = window.setInterval(() => { void window.koko.getCameraUsbStatus().then(setUsb).catch(() => undefined); }, 2000);
    return () => window.clearInterval(timer);
  }, [usb.enabled]);
  async function toggle() {
    setBusy(true);
    try { setUsb(usb.enabled ? await window.koko.stopCameraUsb() : await window.koko.startCameraUsb()); }
    catch (error) { onMessage(error instanceof Error ? error.message : (th ? 'เปิดการดึงภาพผ่าน USB ไม่สำเร็จ' : 'Could not start USB photo import.')); }
    finally { setBusy(false); }
  }
  const mac = window.koko.isMacOS;
  const stateText = usb.state === 'ready' ? (th ? `พบกล้อง: ${usb.camera ?? ''}` : `Camera found: ${usb.camera ?? ''}`)
    : usb.state === 'busy' ? (mac
      ? (th ? 'พบกล้องแต่ยังเปิดไม่ได้ ปิดโปรแกรมอื่นที่ใช้กล้อง (Image Capture, Photos, EOS Utility, EOS Webcam Utility) แล้วถอดสาย USB เสียบใหม่' : 'Camera found but it cannot be opened. Quit other apps using it (Image Capture, Photos, EOS Utility, EOS Webcam Utility), then unplug and replug the USB cable.')
      : (th ? 'พบกล้องแต่เข้าถึงรูปไม่ได้ ปิดโปรแกรมอื่นที่ใช้กล้องอยู่ (เช่น EOS Webcam Utility) หรือปิดแล้วเปิดกล้องใหม่' : 'Camera found but its photos are not reachable. Close other programs using it (e.g. EOS Webcam Utility) or power-cycle the camera.'))
    : usb.state === 'searching' ? (th ? 'กำลังหากล้องที่เสียบสาย USB…' : 'Looking for a USB camera…')
    : usb.state === 'missing' ? (th ? 'ยังไม่ได้ติดตั้ง gphoto2: เปิด Terminal พิมพ์ brew install gphoto2 (ติดตั้ง Homebrew จาก brew.sh ก่อนถ้ายังไม่มี) แล้วกดหยุดและเริ่มใหม่' : 'gphoto2 is not installed: open Terminal and run brew install gphoto2 (install Homebrew from brew.sh first if needed), then press Stop and start again.')
    : usb.state === 'error' ? (th ? 'หยุดทำงาน' : 'Stopped') : '';
  // Windows reads the camera through the Shell; a Mac drives it with gphoto2 (Homebrew), which also presses the shutter.
  const intro = mac
    ? (th ? 'เสียบสาย USB แล้วกดชัตเตอร์ที่ตัวกล้อง หรือให้โปรแกรมกดให้ (ตั้งค่า "กดชัตเตอร์กล้องจริงอัตโนมัติ") ภาพเต็มความละเอียดจะเข้าคลังเอง ใช้ gphoto2 ซึ่งรองรับ Canon, Nikon, Sony, Fujifilm (ติดตั้งครั้งเดียว: brew install gphoto2) ภาพยังเก็บไว้ในการ์ดกล้องด้วย' : 'Plug the camera in by USB and press its shutter, or let Keepsake press it (“Automatic camera shutter”). Full-resolution photos arrive on their own. Uses gphoto2, which supports Canon, Nikon, Sony and Fujifilm (install once: brew install gphoto2). Photos also stay on the card.')
    : (th ? 'เสียบสาย USB แล้วกดชัตเตอร์ที่ตัวกล้อง ภาพเต็มความละเอียดจะเข้าคลังเอง ไม่ต้องลงโปรแกรมเพิ่ม (Windows)' : 'Plug the camera in by USB and press its shutter. Full-resolution photos arrive on their own, no extra software (Windows).');
  return <section className="storage-settings"><div><strong>{th ? 'ดึงภาพจากกล้องผ่าน USB' : 'USB camera photo import'}</strong><p>{intro}</p>{usb.enabled && stateText && <small className={usb.state === 'busy' || usb.state === 'missing' ? 'storage-warning' : undefined}>{stateText}</small>}{usb.enabled && <small>{th ? `นำเข้าแล้ว ${usb.importedCount} ภาพ · ภาพที่มีอยู่ในกล้องก่อนเริ่มจะไม่ถูกดึง` : `${usb.importedCount} photo(s) imported · photos already on the card are skipped`}</small>}{usb.lastError && <small className="storage-warning">{usb.lastError}</small>}</div><button className="camera-secondary" onClick={() => void toggle()} disabled={busy || (!storageReady && !usb.enabled)}>{busy ? (th ? 'กำลังตั้งค่า…' : 'Working…') : usb.enabled ? (th ? 'หยุด' : 'Stop') : (th ? 'เริ่มดึงภาพผ่าน USB' : 'Start USB import')}</button></section>;
}

export function CameraFolderWatchSettings({ th, storageReady, onMessage }: { th: boolean; storageReady: boolean; onMessage: (value: string) => void }) {
  const [watch, setWatch] = useState<CameraFolderWatchStatus>({ enabled: false, folderPath: null, importedCount: 0, lastError: null });
  const [busy, setBusy] = useState(false);
  useEffect(() => { void window.koko.getCameraFolderWatchStatus().then(setWatch).catch(() => undefined); }, []);
  useEffect(() => {
    if (!watch.enabled) return;
    const refresh = () => { void window.koko.getCameraFolderWatchStatus().then(setWatch).catch(() => undefined); };
    const timer = window.setInterval(refresh, 3000);
    return () => window.clearInterval(timer);
  }, [watch.enabled]);
  useEffect(() => window.koko.onCameraFolderPhotoImport(() => setWatch(current => ({ ...current, importedCount: current.importedCount + 1, lastError: null }))), []);
  async function toggle() {
    setBusy(true);
    try {
      const next = watch.enabled ? await window.koko.stopCameraFolderWatch() : await window.koko.startCameraFolderWatch();
      setWatch(next);
      onMessage(next.enabled ? (th ? 'เริ่มเฝ้าดูโฟลเดอร์กล้องแล้ว' : 'Camera folder monitoring started.') : (th ? 'หยุดเฝ้าดูโฟลเดอร์กล้องแล้ว' : 'Camera folder monitoring stopped.'));
    } catch (error) { onMessage(error instanceof Error ? error.message : (th ? 'ตั้งค่าโฟลเดอร์กล้องไม่สำเร็จ' : 'Could not configure the camera folder.')); }
    finally { setBusy(false); }
  }
  return <section className="storage-settings"><div><strong>{th ? 'นำเข้าภาพจากกล้อง' : 'Camera folder import'}</strong><p>{watch.folderPath ? (th ? `โฟลเดอร์: ${watch.folderPath}` : `Folder: ${watch.folderPath}`) : (th ? 'เฝ้าดูโฟลเดอร์ที่ซอฟต์แวร์กล้องบันทึกไฟล์ JPEG' : 'Watch the folder where camera software saves JPEG files.')}</p>{watch.enabled && <small>{th ? `นำเข้าแล้ว ${watch.importedCount} ภาพ · สแกนทุก 1.5 วินาที` : `${watch.importedCount} photo(s) imported · scanning every 1.5 seconds`}</small>}{watch.lastError && <small className="storage-warning">{watch.lastError}</small>}</div><button className="camera-secondary" onClick={() => void toggle()} disabled={busy || (!storageReady && !watch.enabled)}>{busy ? (th ? 'กำลังตั้งค่า…' : 'Working…') : watch.enabled ? (th ? 'หยุดเฝ้าดู' : 'Stop watching') : (th ? 'เลือกโฟลเดอร์และเริ่ม' : 'Choose folder and start')}</button><p>{th ? 'ภาพ JPEG ที่เขียนเสร็จจะถูกคัดลอกเข้าคลัง โดยไม่ลบต้นฉบับ และผูกกับงาน ที่กำลังเลือก การเฝ้าดูจะทำงานต่อหลังเปิดแอปใหม่' : 'Completed JPEG files are copied into the library, source files stay untouched, and imports use the active event. Monitoring resumes when the app restarts.'}</p></section>;
}

export function KokoMemorySettings({ th, onMessage }: { th: boolean; onMessage: (value: string) => void }) {
  const [status, setStatus] = useState<KokoMemoryStatus | null>(null);
  const [galleryUrl, setGalleryUrl] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void window.koko.getKokoMemoryStatus().then(value => { setStatus(value); setGalleryUrl(value.galleryUrl ?? ''); }).catch(error => onMessage(error instanceof Error ? error.message : 'KOKOMEMORY unavailable')); }, []);
  async function run(action: () => Promise<KokoMemoryStatus>) {
    setBusy(true);
    try { const next = await action(); setStatus(next); setGalleryUrl(next.galleryUrl ?? ''); }
    catch (error) { onMessage(error instanceof Error ? error.message : 'KOKOMEMORY settings could not be saved'); }
    finally { setBusy(false); }
  }
  return <section className="storage-settings"><div><strong>{th ? 'อัลบั้ม KOKO MEMORY (งานจองผ่านเว็บ)' : 'KOKOMEMORY album (web bookings)'}</strong><p>{status?.configured ? `${status.apiOrigin} · Booking ${status.bookingId} · Album ${status.shareId}` : (th ? 'ยังไม่ได้เชื่อมต่ออัลบั้ม' : 'No KOKOMEMORY album connected')}</p><small>{th ? 'นำเข้าไฟล์เชื่อมต่อ (ไฟล์ JSON จากหน้าแอดมิน KOKO MEMORY) รหัสลับในไฟล์จะถูกเข้ารหัสด้วย Windows' : 'Import the uploader JSON from the KOKOMEMORY admin page. The credential is encrypted with Windows secure storage.'}</small></div><button className="camera-secondary" disabled={busy} onClick={() => void run(() => window.koko.importKokoMemoryConfig())}>{th ? 'นำเข้าไฟล์เชื่อมต่อ' : 'Import uploader file'}</button>{status?.configured && <><label>{th ? 'ลิงก์อัลบั้มลูกค้า (ไม่บังคับ)' : 'Customer gallery URL (optional)'}<input value={galleryUrl} onChange={event => setGalleryUrl(event.target.value)} placeholder="https://…/gallery/booking?guestToken=…" /></label><div><button className="camera-secondary" disabled={busy} onClick={() => void run(() => window.koko.setKokoMemoryGalleryUrl(galleryUrl))}>{th ? 'บันทึกลิงก์' : 'Save gallery URL'}</button> <button className="camera-secondary" disabled={busy} onClick={() => void run(() => window.koko.clearKokoMemoryConnection())}>{th ? 'ตัดการเชื่อมต่อ' : 'Disconnect'}</button></div></>}{!status?.configured && <p>{th ? 'การอัปโหลดใช้ได้กับภาพ JPEG ไม่เกิน 25 MB และอัลบั้มของงานที่จองไว้เท่านั้น' : 'Uploads support JPEG photos up to 25 MB and use the imported booking album only.'}</p>}</section>;
}

export function ReportProblem({ th }: { th: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const send = async () => {
    setBusy(true); setResult('');
    try {
      const { body, opened } = await window.koko.reportProblem(text);
      await navigator.clipboard.writeText(body).catch(() => undefined);
      setResult(opened ? (th ? 'เปิดอีเมลแล้ว และคัดลอกข้อความไว้ให้ ถ้าไม่มีโปรแกรมอีเมล ให้วางข้อความส่งไปที่ kokomemory@gmail.com' : 'Opened your email app and copied the text. If you have no email app, paste it into an email to kokomemory@gmail.com') : (th ? 'คัดลอกข้อความแล้ว วางส่งอีเมลไปที่ kokomemory@gmail.com' : 'Copied. Paste it into an email to kokomemory@gmail.com'));
    } catch (error) { setResult(error instanceof Error ? error.message : (th ? 'ทำรายการไม่สำเร็จ' : 'Could not prepare the report')); }
    finally { setBusy(false); }
  };
  return <section className="account-state"><div><h2>{th ? 'แจ้งปัญหา' : 'Report a problem'}</h2>
    <p>{th ? 'บอกว่าเกิดอะไรขึ้น ระบบจะแนบเฉพาะเวอร์ชันแอป ระบบปฏิบัติการ และสถานะสิทธิ์ใช้งานไม่แนบรูปภาพ รหัสสิทธิ์ใช้งานหรือรหัสเครื่อง' : 'Tell us what happened. Only the app version, operating system and license state are added. No photos, license key or device ID.'}</p>
    <textarea rows={4} maxLength={1000} value={text} onChange={e => setText(e.target.value)} aria-label={th ? 'รายละเอียดปัญหา' : 'Problem details'} style={{ width: '100%' }} />
    <button className="primary" type="button" disabled={busy} onClick={() => void send()}>{th ? 'เตรียมอีเมลแจ้งปัญหา' : 'Prepare problem report'}</button>
    {result && <p role="status">{result}</p>}
  </div></section>;
}

export function GuestExitPinSettings({ th, configured, onConfigured, onMessage }: { th: boolean; configured: boolean; onConfigured: (value: boolean) => void; onMessage: (value: string) => void }) {
  const [currentPin, setCurrentPin] = useState('');
  const [nextPin, setNextPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(remove = false) {
    setError('');
    if (!remove && nextPin !== confirmPin) { setError(th ? 'PIN ใหม่ไม่ตรงกัน' : 'The new PINs do not match.'); return; }
    if (!remove && !/^\d{4,12}$/.test(nextPin)) { setError(th ? 'PIN ต้องเป็นตัวเลข 4–12 หลัก' : 'PIN must contain 4 to 12 digits.'); return; }
    setBusy(true);
    try {
      const saved = await window.koko.setGuestExitPin(configured ? currentPin : null, remove ? null : nextPin);
      if (!saved) { setError(th ? 'PIN ปัจจุบันไม่ถูกต้อง หรือถูกพักชั่วคราว' : 'Current PIN is incorrect or temporarily locked.'); return; }
      onConfigured(!remove);
      setCurrentPin(''); setNextPin(''); setConfirmPin('');
      onMessage(remove ? (th ? 'ลบ PIN แล้ว จะเริ่มโหมดแขกไม่ได้จนกว่าจะตั้ง PIN ใหม่' : 'PIN removed. Set a new PIN before starting Guest mode.') : (th ? 'บันทึก PIN สำหรับออกจากโหมดแขกแล้ว' : 'Guest exit PIN saved.'));
    } catch (cause) { setError(cause instanceof Error ? cause.message : (th ? 'บันทึก PIN ไม่สำเร็จ' : 'Could not save PIN.')); }
    finally { setBusy(false); }
  }
  return <section className="storage-settings guest-pin-settings"><div><strong>{th ? 'PIN ออกจากโหมดแขก' : 'Guest mode exit PIN'}</strong><p>{configured ? (th ? 'ตั้ง PIN แล้ว ปุ่มกลับไปหน้าควบคุมบนจอต้องใส่ PIN (กด Esc ที่คีย์บอร์ดออกได้เลย)' : 'A PIN is set. The on-screen button asks for it; Esc on the keyboard leaves at once.') : (th ? 'ตั้ง PIN ก่อนเปิดโหมดแขก เพื่อป้องกันแขกกลับไปหน้าควบคุม' : 'Set a PIN before Guest mode to prevent guests from returning to operator controls.')}</p><small>{th ? 'เก็บเฉพาะค่าที่เข้ารหัสแล้วในเครื่อง และจำกัดการลอง PIN ผิด' : 'Only a salted hash is stored on this computer. Failed attempts are rate limited.'}</small>{configured && <label>{th ? 'PIN ปัจจุบัน' : 'Current PIN'}<input type="password" inputMode="numeric" autoComplete="off" maxLength={12} value={currentPin} onChange={event => setCurrentPin(event.target.value.replace(/\D/g, ''))} /></label>}{!configured && <label>{th ? 'PIN ใหม่ (4–12 หลัก)' : 'New PIN (4–12 digits)'}<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={12} value={nextPin} onChange={event => setNextPin(event.target.value.replace(/\D/g, ''))} /></label>}{configured && <label>{th ? 'PIN ใหม่ (4–12 หลัก)' : 'New PIN (4–12 digits)'}<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={12} value={nextPin} onChange={event => setNextPin(event.target.value.replace(/\D/g, ''))} placeholder={th ? 'เว้นว่างไม่ได้ หากต้องการเปลี่ยน PIN' : 'Enter a new PIN to change it'} /></label>}{nextPin && <label>{th ? 'ยืนยัน PIN ใหม่' : 'Confirm new PIN'}<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={12} value={confirmPin} onChange={event => setConfirmPin(event.target.value.replace(/\D/g, ''))} /></label>}{error && <small className="storage-warning" role="alert">{error}</small>}</div><div className="guest-pin-actions"><button className="camera-secondary" type="button" disabled={busy || (configured ? currentPin.length < 4 || nextPin.length < 4 || confirmPin.length < 4 : nextPin.length < 4)} onClick={() => void save()}>{busy ? (th ? 'กำลังบันทึก…' : 'Saving…') : configured ? (th ? 'เปลี่ยน PIN' : 'Change PIN') : (th ? 'ตั้ง PIN' : 'Set PIN')}</button>{configured && <button className="camera-secondary" type="button" disabled={busy || currentPin.length < 4} onClick={() => void save(true)}>{th ? 'ลบ PIN' : 'Remove PIN'}</button>}</div></section>;
}


/** AI photo styles: the owner's Google AI Studio (Gemini) key, kept encrypted on this computer; it is never shown again after saving. */
export function AiStyleKeySettings({ th, onMessage }: { th: boolean; onMessage: (value: string) => void }) {
  const [status, setStatus] = useState<{ configured: boolean; encryption: boolean } | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void window.koko.getAiKeyStatus().then(setStatus).catch(() => undefined); }, []);
  async function save(value: string | null) {
    setBusy(true);
    try { setStatus(await window.koko.saveAiKey(value)); setKey(''); onMessage(value === null ? (th ? 'ลบคีย์ Google AI แล้ว' : 'Google AI key removed') : (th ? 'บันทึกคีย์ Google AI แล้ว' : 'Google AI key saved')); }
    catch (error) { onMessage(error instanceof Error && error.message.includes('bad_key') ? (th ? 'รูปแบบคีย์ไม่ถูกต้อง คัดลอกคีย์จาก Google AI Studio มาทั้งหมด' : 'That does not look like a Google AI Studio key. Copy the whole key.') : (th ? 'บันทึกคีย์ไม่สำเร็จ' : 'Could not save the key.')); }
    finally { setBusy(false); }
  }
  if (!status) return null;
  return <section className="settings ai-key-settings"><h2>{th ? 'สไตล์ภาพด้วย AI (Google Gemini)' : 'AI photo styles (Google Gemini)'}</h2>
    <Explain th={th} text={th ? 'ใส่คีย์ API ของคุณจาก Google AI Studio เพื่อใช้ "สไตล์ภาพด้วย AI" ในเลย์เอาต์' : 'Add your API key from Google AI Studio to use "AI photo style" in layouts.'} more={th ? 'สร้างคีย์ได้ที่ https://aistudio.google.com/apikey และเปิดการเรียกเก็บเงินในบัญชี Google ค่าใช้จ่ายประมาณ 1–2 บาทต่อรูปเรียกเก็บจากบัญชี Google ของคุณโดยตรง คีย์ถูกเข้ารหัสเก็บในเครื่องนี้ และจะไม่แสดงอีกหลังบันทึก รูปของแขกจะถูกส่งไปที่ Google เฉพาะเลย์เอาต์ที่เปิดสไตล์ AI เท่านั้น' : 'Create a key at https://aistudio.google.com/apikey and turn on billing in your Google account. About 1–2 baht per photo, billed by Google to you. The key is stored encrypted on this computer and is not shown again. Guest photos go to Google only for layouts with an AI style on.'} />
    <p className="ai-key-state">{status.configured ? (th ? '✓ มีคีย์ในเครื่องนี้แล้ว' : '✓ A key is saved on this computer') : (th ? 'ยังไม่มีคีย์' : 'No key yet')}</p>
    {!status.encryption && <p role="alert">{th ? 'เครื่องนี้เก็บข้อมูลลับแบบเข้ารหัสไม่ได้ จึงบันทึกคีย์ไม่ได้' : 'This computer cannot store secrets encrypted, so the key cannot be saved.'}</p>}
    <label>{status.configured ? (th ? 'เปลี่ยนคีย์' : 'Replace the key') : (th ? 'คีย์ API' : 'API key')}<input type="password" autoComplete="off" spellCheck={false} value={key} onChange={event => setKey(event.target.value)} placeholder="AIza…" /></label>
    <div className="settings-actions"><button type="button" className="primary" disabled={busy || !key.trim() || !status.encryption} onClick={() => void save(key)}>{th ? 'บันทึกคีย์' : 'Save key'}</button>{status.configured && <button type="button" className="camera-secondary" disabled={busy} onClick={() => void save(null)}>{th ? 'ลบคีย์' : 'Remove key'}</button>}</div>
  </section>;
}
