import { useEffect, useRef, useState } from 'react';
import type { PhotoRecord, SavedPhoto } from '../shared/contract';
import { filterCss, PHOTO_FILTERS } from '../shared/photo-filter';
import { applyLookToRegion } from './look';
import { listLuts, lutForFilter } from './lut-store';

/**
 * Editing after the event: colour look (built-in or the owner's .cube LUTs), Glam skin smoothing, brightness, contrast
 * and rotation. Saving keeps the original and adds the edited copy to the same round, so it is uploaded to the cloud
 * and shows on the guest's QR page.
 */
type Edit = { look: string; glam: number; brightness: number; contrast: number; turn: 0 | 90 | 180 | 270 };
const NONE: Edit = { look: '', glam: 0, brightness: 0, contrast: 0, turn: 0 };

/** Draws the photo with the edit applied, longest side at most `maxSide` (Infinity = full size). */
async function render(bitmap: ImageBitmap, edit: Edit, maxSide: number): Promise<HTMLCanvasElement> {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const sideways = edit.turn === 90 || edit.turn === 270;
  const canvas = document.createElement('canvas'); canvas.width = sideways ? h : w; canvas.height = sideways ? w : h;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is unavailable');
  context.translate(canvas.width / 2, canvas.height / 2); context.rotate((edit.turn * Math.PI) / 180);
  context.drawImage(bitmap, -w / 2, -h / 2, w, h);
  context.setTransform(1, 0, 0, 1, 0, 0);
  const css = `${edit.look.startsWith('lut:') || filterCss(edit.look) === 'none' ? '' : filterCss(edit.look)} brightness(${1 + edit.brightness / 100}) contrast(${1 + edit.contrast / 100})`.trim();
  await applyLookToRegion(context, 0, 0, canvas.width, canvas.height, { css, lut: lutForFilter(edit.look), glam: edit.glam });
  return canvas;
}

export function PhotoEditor({ th, photo, onClose, onSaved }: { th: boolean; photo: PhotoRecord; onClose: () => void; onSaved: (saved: SavedPhoto, message: string) => void }) {
  const t = (thai: string, english: string) => (th ? thai : english);
  const [edit, setEdit] = useState<Edit>(NONE);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bitmap = useRef<ImageBitmap | null>(null);
  const previewTicket = useRef(0);
  const luts = listLuts();

  useEffect(() => {
    let alive = true;
    void window.koko.readPhoto(photo.id).then(async result => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(result.jpegBytes)], { type: 'image/jpeg' }));
      if (!alive) { image.close(); return; }
      bitmap.current = image; setEdit({ ...NONE });
    }).catch(() => setError(t('เปิดรูปไม่ได้', 'Could not open the photo.')));
    return () => { alive = false; bitmap.current?.close(); bitmap.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo.id]);

  // Small preview, redrawn a moment after each change.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!bitmap.current) return;
      const ticket = ++previewTicket.current; // a slower, older preview must not replace a newer one
      void render(bitmap.current, edit, 1100).then(canvas => { if (ticket === previewTicket.current) setPreview(canvas.toDataURL('image/jpeg', 0.85)); }).catch(() => setError(t('แสดงตัวอย่างไม่ได้', 'Could not draw the preview.')));
    }, 120);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit]);

  const changed = JSON.stringify(edit) !== JSON.stringify(NONE);
  async function save() {
    if (!bitmap.current || busy || !changed) return;
    setBusy(true); setError('');
    try {
      const full = await render(bitmap.current, edit, Number.POSITIVE_INFINITY);
      const jpeg = await new Promise<Blob>((resolve, reject) => full.toBlob(b => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.93));
      const result = await window.koko.saveEditedPhoto(photo.id, new Uint8Array(await jpeg.arrayBuffer()));
      let message = t('บันทึกรูปที่แต่งแล้ว (เก็บต้นฉบับไว้ด้วย)', 'Edited copy saved (the original is kept).');
      if (result.sessionId) {
        message = t('บันทึกรูปที่แต่งแล้ว กำลังอัปโหลดขึ้นคลาวด์และหน้า QR ของรอบนี้', 'Edited copy saved; uploading it to the cloud and this round\'s QR page.');
        void window.koko.syncPhotoCloudSession(result.sessionId).catch(() => undefined);
      }
      onSaved(result.photo, message);
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('บันทึกไม่สำเร็จ', 'Could not save.')); }
    finally { setBusy(false); }
  }

  const set = <K extends keyof Edit>(key: K, value: Edit[K]) => setEdit(current => ({ ...current, [key]: value }));
  const looks = [{ id: '', name: t('ไม่มี', 'None') }, ...PHOTO_FILTERS.map(item => ({ id: item.id as string, name: th ? item.th : item.en })), ...luts.map(item => ({ id: `lut:${item.id}`, name: item.name }))];

  return <div className="photo-modal-backdrop" role="presentation" onClick={onClose}>
    <section className="photo-modal photo-editor" role="dialog" aria-modal="true" aria-label={t('แต่งรูป', 'Edit photo')} onClick={event => event.stopPropagation()}>
      <button className="modal-close" onClick={onClose} aria-label={t('ปิด', 'Close')}>×</button>
      <div className="photo-editor-preview">{preview ? <img src={preview} alt={t('ตัวอย่างรูปที่แต่ง', 'Edited preview')} /> : <div className="modal-loading">{t('กำลังเปิดรูป…', 'Opening photo…')}</div>}</div>
      <div className="photo-editor-tools">
        <h2>{t('แต่งรูป', 'Edit photo')}</h2>
        <p className="camera-hint">{t('รูปต้นฉบับยังอยู่ รูปที่แต่งจะเพิ่มเข้ารอบเดิมและขึ้นคลาวด์/หน้า QR', 'The original stays; the edited copy joins the same round and goes to the cloud / QR page.')}</p>
        <span className="photo-editor-label">{t('ลุคสี', 'Look')}</span>
        <div className="template-options photo-editor-looks" role="group" aria-label={t('ลุคสี', 'Look')}>{looks.map(item => <button key={item.id || 'none'} type="button" className={edit.look === item.id ? 'selected' : ''} aria-pressed={edit.look === item.id} onClick={() => set('look', item.id)}>{item.name}</button>)}</div>
        <label className="photo-editor-slider">{t(`หน้าเนียน ${edit.glam}%`, `Skin smoothing ${edit.glam}%`)}<input type="range" min={0} max={100} step={5} value={edit.glam} onChange={event => set('glam', Number(event.target.value))} /></label>
        <label className="photo-editor-slider">{t(`ความสว่าง ${edit.brightness > 0 ? '+' : ''}${edit.brightness}`, `Brightness ${edit.brightness > 0 ? '+' : ''}${edit.brightness}`)}<input type="range" min={-40} max={40} step={2} value={edit.brightness} onChange={event => set('brightness', Number(event.target.value))} /></label>
        <label className="photo-editor-slider">{t(`คอนทราสต์ ${edit.contrast > 0 ? '+' : ''}${edit.contrast}`, `Contrast ${edit.contrast > 0 ? '+' : ''}${edit.contrast}`)}<input type="range" min={-40} max={40} step={2} value={edit.contrast} onChange={event => set('contrast', Number(event.target.value))} /></label>
        <div className="photo-editor-row"><button type="button" className="camera-secondary" onClick={() => set('turn', ((edit.turn + 270) % 360) as Edit['turn'])}>{t('↺ หมุนซ้าย', '↺ Rotate left')}</button><button type="button" className="camera-secondary" onClick={() => set('turn', ((edit.turn + 90) % 360) as Edit['turn'])}>{t('หมุนขวา ↻', 'Rotate right ↻')}</button></div>
        {error && <p className="modal-error" role="alert">{error}</p>}
        <div className="photo-editor-row"><button type="button" className="camera-secondary" disabled={!changed || busy} onClick={() => setEdit({ ...NONE })}>{t('ล้างการแต่ง', 'Reset')}</button><button type="button" className="primary" disabled={!changed || busy} onClick={() => void save()}>{busy ? t('กำลังบันทึก…', 'Saving…') : t('บันทึกรูปที่แต่ง', 'Save edited copy')}</button></div>
      </div>
    </section>
  </div>;
}
