import { type CameraStatus } from './camera/camera-adapter';
import { useEffect, useState } from 'react';
import type { MosaicSettings, SlideshowSettings } from '../shared/contract';
import { MAX_MOSAIC_TARGET_CHARS, MOSAIC_BLEND_MAX, MOSAIC_BLEND_MIN, MOSAIC_GRIDS, MOSAIC_SIZES } from '../shared/mosaic';
import { exportMosaic, loadImage, MosaicCanvas, mosaicPlacements, useMosaic } from './mosaic-view';
import { Icon } from './icons';
import { Explain } from './ui-common';

export function cameraReadinessText(status: CameraStatus, th: boolean) {
  if (status === 'ready') return th ? 'กล้องพร้อมใช้งาน' : 'Camera is ready.';
  if (status === 'permission-denied') return th ? 'อนุญาตให้ Keepsake ใช้กล้อง' : 'Allow Keepsake to use the camera.';
  if (status === 'not-found') return th ? 'ไม่พบกล้องที่เชื่อมต่อ' : 'No camera was found.';
  if (status === 'busy') return th ? 'กล้องกำลังใช้งานโดยโปรแกรมอื่น' : 'Another app is using the camera.';
  if (status === 'disconnected') return th ? 'กล้องหลุดการเชื่อมต่อ' : 'Camera disconnected.';
  return th ? 'เปิดภาพตัวอย่างเพื่อตรวจสอบกล้อง' : 'Start the preview to check the camera.';
}

export type ReadinessItem = { title: string; detail: string; state: 'ready' | 'todo' | 'optional'; action: string; onClick: () => void; /** Guest mode cannot start until this is done. */ blocking?: boolean };

export function ReadinessChecklist({ items, th }: { items: ReadinessItem[]; th: boolean }) {
  const required = items.filter(item => item.state !== 'optional');
  const ready = required.filter(item => item.state === 'ready').length;
  const next = required.find(item => item.state === 'todo');
  return <section className="readiness-section" aria-labelledby="readiness-title">
    <div className="section-heading"><div><h2 id="readiness-title">{th ? 'เตรียมงานให้พร้อม' : 'Get your event ready'}</h2><p>{th ? `พร้อมแล้ว ${ready} จาก ${required.length} ขั้นตอนหลัก · หน้าจอแขกเป็นตัวเลือกเสริม` : `${ready} of ${required.length} essentials ready · The guest display is optional.`}</p></div></div>
    <div className={`next-step ${next ? '' : 'all-ready'}`} role="status">
      <span className="next-step-label">{next ? (th ? 'ขั้นถัดไป' : 'NEXT STEP') : (th ? 'พร้อมแล้ว' : 'ALL SET')}</span>
      <strong>{next ? `${next.title} — ${next.detail}` : (th ? 'ทุกขั้นตอนหลักพร้อมแล้ว เริ่มเซสชันได้เลย' : 'Every essential step is ready. You can start a session.')}</strong>
      {next && <button type="button" className="primary" onClick={next.onClick}>{next.action} <span>→</span></button>}
    </div>
    <div className="readiness-grid">{items.map((item, index) => <article className={`readiness-card readiness-${item.state}`} key={item.title}>
      <span className="readiness-number">{String(index + 1).padStart(2, '0')}</span>
      <span className="readiness-indicator" aria-label={item.state === 'ready' ? (th ? 'พร้อม' : 'Ready') : item.state === 'optional' ? (th ? 'ตัวเลือก' : 'Optional') : (th ? 'ต้องตั้งค่า' : 'Needs setup')}>{item.state === 'ready' ? '✓' : item.state === 'optional' ? '○' : '·'}</span>
      <div className="readiness-copy"><strong>{item.title}</strong><small>{item.detail}</small></div>
      <button type="button" className="text-link" onClick={item.onClick}>{item.action} <span>→</span></button>
    </article>)}</div>
  </section>;
}

export function GuestPreviewPage({ th, active, displays, selectedDisplayId, onSelectDisplay, onOpenDisplay, onCloseDisplay, onGuestMode }: {
  th: boolean;
  active: boolean;
  displays: Array<{ id: number; label: string; width: number; height: number }>;
  selectedDisplayId: number | null;
  onSelectDisplay: (id: number) => void;
  onOpenDisplay: () => void;
  onCloseDisplay: () => void;
  onGuestMode: () => void;
}) {
  return <div className="guest-preview-layout">
    <section className="guest-preview-stage"><img src="./demo/portrait-one.svg" alt=""/><div className="guest-preview-copy"><img src="./koko-studio-mark.png" alt=""/><span className="brand-wordmark">Keepsake</span><small>YOUR MOMENT STARTS HERE</small></div><div className="guest-preview-badge"><i/> {th ? 'ตัวอย่างหน้าจอแขก' : 'GUEST DISPLAY PREVIEW'}</div></section>
    <section className="guest-preview-controls"><span className="panel-kicker">DISPLAY SETUP</span><h2>{th ? 'หน้าจอที่สอง' : 'Second display'}</h2><p>{active ? (th ? 'กำลังเปิดหน้าจอแขกบนจอที่สอง' : 'The guest display is open on your second screen.') : displays.length ? (th ? 'เลือกจอแล้วเปิดหน้าจอแขกได้' : 'Choose a display and open the guest screen.') : (th ? 'ยังไม่พบจอที่สอง แต่ดูตัวอย่างหน้าจอนี้และทดลองโหมดแขกได้' : 'No second display detected. You can still preview this screen and try Guest mode.')}</p><label className="guest-display-target"><span>{th ? 'เลือกจอ' : 'Choose display'}</span><select value={selectedDisplayId ?? ''} onChange={event => onSelectDisplay(Number(event.target.value))} disabled={!displays.length}>{displays.length ? displays.map(display => <option key={display.id} value={display.id}>{display.label} · {display.width}×{display.height}</option>) : <option value="">{th ? 'ยังไม่พบจอที่สอง' : 'No second display found'}</option>}</select></label><button className="primary" type="button" onClick={onOpenDisplay} disabled={active || !displays.length}>{th ? 'เปิดบนจอที่สอง' : 'Open on second display'} <Icon name="arrow" size={15}/></button>{active && <button className="camera-secondary" type="button" onClick={onCloseDisplay}>{th ? 'ปิดจอแขก' : 'Close guest display'}</button>}<hr/><SlideshowSettingsBlock th={th}/><hr/><MosaicSettingsBlock th={th}/><hr/><h2>{th ? 'ทดลองโหมดแขก' : 'Try Guest mode'}</h2><p>{th ? 'ไม่มีกล้องก็ใช้ภาพตัวอย่างทดสอบเทมเพลต คลังภาพ และอัลบั้มได้' : 'Use built-in sample photos to try templates, the library, and private albums without a camera.'}</p><button className="camera-secondary" type="button" onClick={onGuestMode}>{th ? 'เปิดโหมดแขกแบบเต็มจอ' : 'Open full-screen Guest mode'} <Icon name="arrow" size={15}/></button></section>
  </div>;
}

/** Live slideshow on the guest display: off by default, shows only finished rounds of the open event while the booth is idle. */
export function SlideshowSettingsBlock({ th }: { th: boolean }) {
  const [value, setValue] = useState<SlideshowSettings | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { void window.koko.getSlideshowSettings().then(setValue).catch(() => setError(th ? 'อ่านการตั้งค่าสไลด์โชว์ไม่ได้' : 'Could not read the slideshow settings.')); }, [th]);
  async function save(next: SlideshowSettings) {
    try { setValue(await window.koko.saveSlideshowSettings(next)); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : (th ? 'บันทึกการตั้งค่าไม่สำเร็จ' : 'Could not save.')); }
  }
  if (!value) return error ? <p role="alert">{error}</p> : null;
  return <div className="slideshow-settings">
    <h2>{th ? 'สไลด์โชว์รูปล่าสุด' : 'Live slideshow'}</h2>
    <Explain th={th} text={th ? 'จอแขกเล่นรูปของงานนี้ เมื่อไม่มีคนถ่ายนาน 20 วินาที' : 'The guest display plays this event\'s photos after 20 seconds without a guest.'} more={th ? 'แสดงเฉพาะรอบที่ถ่ายเสร็จและยืนยันแล้ว รอบที่ถ่ายใหม่หรือยกเลิกจะไม่ขึ้น ปิดอยู่เป็นค่าเริ่มต้น' : 'Only confirmed rounds show; retaken and cancelled rounds never do. Off by default.'} />
    <label className="audio-toggle"><input type="checkbox" checked={value.enabled} onChange={event => void save({ ...value, enabled: event.target.checked })} /><small>{value.enabled ? (th ? 'เปิดสไลด์โชว์' : 'Slideshow is on') : (th ? 'ปิดสไลด์โชว์' : 'Slideshow is off')}</small></label>
    <div className="setting-row"><span>{th ? 'เวลาต่อรูป' : 'Seconds per picture'}</span><div className="segmented-control" role="group" aria-label={th ? 'เวลาต่อรูป' : 'Seconds per picture'}>{([4, 6, 10] as const).map(seconds => <button key={seconds} type="button" className={value.secondsPerSlide === seconds ? 'selected' : ''} aria-pressed={value.secondsPerSlide === seconds} disabled={!value.enabled} onClick={() => void save({ ...value, secondsPerSlide: seconds })}>{seconds}s</button>)}</div></div>
    <div className="setting-row"><span>{th ? 'จำนวนรูปล่าสุดที่วน' : 'Latest pictures to loop'}</span><div className="segmented-control" role="group" aria-label={th ? 'จำนวนรูปล่าสุดที่วน' : 'Latest pictures to loop'}>{([20, 50, 100] as const).map(limit => <button key={limit} type="button" className={value.limit === limit ? 'selected' : ''} aria-pressed={value.limit === limit} disabled={!value.enabled} onClick={() => void save({ ...value, limit })}>{limit}</button>)}</div></div>
    {error && <p role="alert">{error}</p>}
  </div>;
}

/** Photo mosaic wall (shared/mosaic.ts): per event; the guest display shows it instead of the slideshow while the booth is idle. */
export function MosaicSettingsBlock({ th }: { th: boolean }) {
  const [value, setValue] = useState<(MosaicSettings & { eventId: string | null }) | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const mosaic = useMosaic(4000);
  useEffect(() => { void window.koko.getMosaicSettings().then(setValue).catch(() => setError(th ? 'อ่านการตั้งค่าโมเสกไม่ได้' : 'Could not read the mosaic settings.')); }, [th]);
  async function save(next: MosaicSettings) {
    try { setValue(await window.koko.saveMosaicSettings(next)); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : (th ? 'บันทึกการตั้งค่าไม่สำเร็จ' : 'Could not save.')); }
  }
  async function chooseTarget(file: File | undefined) {
    if (!file || !value) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setError(th ? 'ใช้ไฟล์ JPG หรือ PNG' : 'Use a JPG or PNG file.'); return; }
    setBusy('target');
    try {
      const url = URL.createObjectURL(file);
      try {
        const image = await loadImage(url);
        const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas'); canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
        canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
        const target = canvas.toDataURL('image/jpeg', 0.86);
        if (target.length > MAX_MOSAIC_TARGET_CHARS) throw new Error(th ? 'ภาพใหญ่เกินไป' : 'The picture is too large.');
        await save({ ...value, target, enabled: true });
      } finally { URL.revokeObjectURL(url); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : (th ? 'ใช้ภาพนี้ไม่ได้' : 'Could not use this picture.')); }
    finally { setBusy(''); }
  }
  async function download() {
    if (!mosaic || !value) return;
    setBusy('export');
    try {
      const blob = await exportMosaic(mosaic, value.blend);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'keepsake-mosaic.jpg'; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (reason) { setError(reason instanceof Error ? reason.message : (th ? 'บันทึกภาพไม่สำเร็จ' : 'Could not save the picture.')); }
    finally { setBusy(''); }
  }
  if (!value) return error ? <p role="alert">{error}</p> : null;
  if (!value.eventId) return <div className="slideshow-settings"><h2>{th ? 'ภาพโมเสกจากรูปแขก' : 'Photo mosaic wall'}</h2><p>{th ? 'เปิดงานก่อน แล้วตั้งค่าโมเสกของงานนั้นได้' : 'Open an event first; each event has its own mosaic.'}</p></div>;
  const filled = mosaic ? mosaicPlacements(mosaic).loaded.length : 0;
  const cells = mosaic ? mosaic.grid.cols * mosaic.grid.rows : MOSAIC_GRIDS[value.size].cols * MOSAIC_GRIDS[value.size].rows;
  return <div className="slideshow-settings mosaic-settings">
    <h2>{th ? 'ภาพโมเสกจากรูปแขก' : 'Photo mosaic wall'}</h2>
    <Explain th={th} text={th ? 'รูปของแขกค่อย ๆ ต่อกันเป็นภาพใหญ่หนึ่งภาพบนจอแขก (เช่น ภาพคู่บ่าวสาว)' : 'Guest photos build up one big picture on the guest display (such as the couple).'} more={th ? 'แต่ละรูปไปอยู่ในช่องที่สีใกล้ที่สุด แล้วย้อมสีให้เข้ากับภาพใหญ่ จอแขกแสดงโมเสกแทนสไลด์โชว์ตอนไม่มีคนถ่าย รูปใหม่จะลอยเข้าไปในช่องของมัน ใช้รูปเดี่ยวจากรอบที่ถ่ายเสร็จของงานนี้ เมื่อเต็มแล้วรูปต่อจากนั้นจะไม่ถูกเพิ่ม เลือกจำนวนช่องให้มากขึ้นได้ บันทึกเป็นไฟล์ภาพใหญ่เพื่อพิมพ์หรือแชร์หลังงานได้' : 'Each photo goes to the cell with the closest colour and is tinted to match. The guest display shows the wall instead of the slideshow while nobody is shooting, and each new photo flies into its cell. Uses single photos of finished rounds of this event; once full, later photos are not added (choose more cells). Save a large picture to print or share after the event.'} />
    <label className="template-field">{busy === 'target' ? (th ? 'กำลังเตรียมภาพ…' : 'Preparing…') : value.target ? (th ? 'เปลี่ยนภาพใหญ่' : 'Change the big picture') : (th ? 'เลือกภาพใหญ่ (JPG/PNG)' : 'Choose the big picture (JPG/PNG)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy !== ''} onChange={event => { void chooseTarget(event.target.files?.[0]); event.target.value = ''; }} /></label>
    {value.target && <>
      <label className="audio-toggle"><input type="checkbox" checked={value.enabled} onChange={event => void save({ ...value, enabled: event.target.checked })} /><small>{value.enabled ? (th ? 'แสดงโมเสกบนจอแขก' : 'Mosaic shows on the guest display') : (th ? 'ไม่แสดงโมเสก' : 'Mosaic is off')}</small></label>
      <div className="setting-row"><span>{th ? 'จำนวนช่อง' : 'Cells'}</span><div className="segmented-control" role="group" aria-label={th ? 'จำนวนช่อง' : 'Cells'}>{MOSAIC_SIZES.map(size => <button key={size} type="button" className={value.size === size ? 'selected' : ''} aria-pressed={value.size === size} onClick={() => void save({ ...value, size })}>{MOSAIC_GRIDS[size].cols * MOSAIC_GRIDS[size].rows}</button>)}</div></div>
      <label className="setting-row"><span>{th ? `ย้อมสีให้เห็นภาพใหญ่ (${value.blend}%)` : `Tint toward the big picture (${value.blend}%)`}</span><input type="range" min={MOSAIC_BLEND_MIN} max={MOSAIC_BLEND_MAX} step={5} value={value.blend} onChange={event => setValue({ ...value, blend: Number(event.target.value) })} onPointerUp={() => void save(value)} onKeyUp={() => void save(value)} /></label>
      {mosaic && <MosaicCanvas data={mosaic} blend={value.blend} className="mosaic-preview" />}
      <p className="mosaic-count">{th ? `รูปแขก ${filled} / ${cells} ช่อง${filled >= cells ? ' (เต็มแล้ว)' : ''}` : `${filled} / ${cells} cells filled${filled >= cells ? ' (full)' : ''}`}</p>
      <button type="button" className="camera-secondary" disabled={!mosaic || busy !== ''} onClick={() => void download()}>{busy === 'export' ? (th ? 'กำลังทำภาพใหญ่…' : 'Making the picture…') : (th ? 'บันทึกเป็นไฟล์ภาพใหญ่' : 'Save as a large picture')}</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
