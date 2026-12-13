import { useEffect, useRef, useState } from 'react';
import { GUEST_FORM_KEY, answersCsv, missingAnswers, normalizeGuestForm, type GuestAnswers, type GuestFormSettings, type GuestQuestion } from '../shared/guest-form';
import { Explain } from './ui-common';

export const loadGuestForm = (): GuestFormSettings => { try { return normalizeGuestForm(JSON.parse(localStorage.getItem(GUEST_FORM_KEY) ?? 'null')); } catch { return normalizeGuestForm(null); } };
export const saveGuestForm = (value: GuestFormSettings) => localStorage.setItem(GUEST_FORM_KEY, JSON.stringify(normalizeGuestForm(value)));

/** Finger-drawn signature (pointer events, so it works with a mouse, a pen or a finger). */
function SignaturePad({ th, onChange }: { th: boolean; onChange: (dataUrl: string) => void }) {
  const canvas = useRef<HTMLCanvasElement | null>(null); const drawing = useRef(false); const drawn = useRef(false);
  useEffect(() => { const c = canvas.current; const x = c?.getContext('2d'); if (!c || !x) return; x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height); }, []);
  const point = (event: React.PointerEvent<HTMLCanvasElement>) => { const r = event.currentTarget.getBoundingClientRect(); return { x: ((event.clientX - r.left) / r.width) * event.currentTarget.width, y: ((event.clientY - r.top) / r.height) * event.currentTarget.height }; };
  function clear() { const c = canvas.current; const x = c?.getContext('2d'); if (!c || !x) return; x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height); drawn.current = false; onChange(''); }
  return <div className="signature-pad">
    <canvas ref={canvas} width={720} height={240} aria-label={th ? 'ช่องเซ็นชื่อ ใช้นิ้วเขียนได้' : 'Signature box; draw with your finger'}
      onPointerDown={event => { drawing.current = true; event.currentTarget.setPointerCapture(event.pointerId); const x = event.currentTarget.getContext('2d'); const p = point(event); x?.beginPath(); x?.moveTo(p.x, p.y); }}
      onPointerMove={event => { if (!drawing.current) return; const x = event.currentTarget.getContext('2d'); if (!x) return; const p = point(event); x.lineWidth = 5; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#111111'; x.lineTo(p.x, p.y); x.stroke(); drawn.current = true; }}
      onPointerUp={event => { drawing.current = false; if (drawn.current) onChange(event.currentTarget.toDataURL('image/png')); }} />
    <button type="button" className="camera-secondary" onClick={clear}>{th ? 'เซ็นใหม่' : 'Clear'}</button>
  </div>;
}

/** The form a guest fills in before the round starts. Resolves with the answers, or cancels. */
export function GuestFormDialog({ th, form, onDone, onCancel }: { th: boolean; form: GuestFormSettings; onDone: (answers: GuestAnswers) => void; onCancel: () => void }) {
  const [accepted, setAccepted] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [signature, setSignature] = useState('');
  const [tried, setTried] = useState(false);
  const missing = missingAnswers(form, { accepted, values, signature });
  function submit() {
    setTried(true);
    if (missing.length) return;
    onDone({ accepted: form.agreement ? accepted : true, ...(form.agreement ? { agreement: form.agreement } : {}), fields: form.questions.map(q => ({ label: q.label, value: (values[q.id] ?? '').trim() })), ...(signature ? { signature } : {}), at: new Date().toISOString() });
  }
  const field = (q: GuestQuestion) => <div key={q.id} className={`guest-form-field ${tried && missing.includes(q.id) ? 'missing' : ''}`}>
    <span>{q.label}{q.required ? ' *' : ''}</span>
    {q.kind === 'choice'
      ? <div className="guest-form-choices" role="radiogroup" aria-label={q.label}>{q.options.map(option => <button key={option} type="button" role="radio" aria-checked={values[q.id] === option} className={values[q.id] === option ? 'selected' : ''} onClick={() => setValues(v => ({ ...v, [q.id]: option }))}>{option}</button>)}</div>
      : <input value={values[q.id] ?? ''} maxLength={200} aria-label={q.label} onChange={event => setValues(v => ({ ...v, [q.id]: event.target.value }))} />}
  </div>;
  return <div className="photo-modal-backdrop guest-form-backdrop" role="presentation">
    <section className="photo-modal guest-form" role="dialog" aria-modal="true" aria-label={th ? 'ก่อนเริ่มถ่าย' : 'Before we start'}>
      <h2>{th ? 'ก่อนเริ่มถ่าย' : 'Before we start'}</h2>
      {form.questions.map(field)}
      {form.signature && <div className={`guest-form-field ${tried && missing.includes('signature') ? 'missing' : ''}`}><span>{th ? 'ลายเซ็น *' : 'Signature *'}</span><SignaturePad th={th} onChange={setSignature} /></div>}
      {form.agreement && <label className={`guest-form-agree ${tried && missing.includes('agreement') ? 'missing' : ''}`}><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} /><span>{form.agreement}</span></label>}
      {tried && missing.length > 0 && <p className="guest-form-error" role="alert">{th ? 'กรอกช่องที่มี * และกดยอมรับก่อนนะ' : 'Please fill in the fields marked * and accept first.'}</p>}
      <div className="guest-form-actions"><button type="button" className="camera-secondary" onClick={onCancel}>{th ? 'ยกเลิก' : 'Cancel'}</button><button type="button" className="primary" onClick={submit}>{th ? 'เริ่มถ่ายเลย' : 'Start'}</button></div>
    </section>
  </div>;
}

/** Owner settings for the guest form, plus the CSV of every round's answers. */
export function GuestFormSettingsSection({ th, onMessage }: { th: boolean; onMessage: (value: string) => void }) {
  const [form, setForm] = useState<GuestFormSettings>(loadGuestForm);
  function save(next: GuestFormSettings) { try { saveGuestForm(next); setForm(loadGuestForm()); } catch { onMessage(th ? 'บันทึกแบบฟอร์มไม่สำเร็จ' : 'Could not save the form.'); } }
  const setQuestion = (index: number, patch: Partial<GuestQuestion>) => save({ ...form, questions: form.questions.map((q, i) => (i === index ? { ...q, ...patch } : q)) });
  async function exportCsv() {
    const rows: { sessionId: string; answers: GuestAnswers }[] = [];
    for (let offset = 0; offset < 5000; offset += 200) {
      const list = await window.koko.listCaptureSessions(200, offset);
      for (const session of list) if (session.guestAnswers) rows.push({ sessionId: session.id, answers: session.guestAnswers });
      if (list.length < 200) break;
    }
    if (!rows.length) { onMessage(th ? 'ยังไม่มีคำตอบจากแขก' : 'No guest answers yet.'); return; }
    const url = URL.createObjectURL(new Blob([answersCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `koko-guest-answers-${new Date().toISOString().slice(0, 10)}.csv`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    onMessage(th ? `ส่งออกคำตอบ ${rows.length} รอบ` : `Exported answers from ${rows.length} rounds.`);
  }
  return <section className="storage-settings"><div><strong>{th ? 'แบบฟอร์มก่อนถ่าย (โหมดแขก และ ถ่ายหน้างาน)' : 'Form before the round (guest mode and on-site shoot)'}</strong>
    <Explain th={th} text={th ? 'ให้แขกยอมรับ PDPA ตอบคำถาม และเซ็นชื่อก่อนถ่าย' : 'Guests accept PDPA consent, answer questions and sign before shooting.'} more={th ? 'คำตอบเก็บกับรอบถ่าย ส่งออกเป็น CSV ได้ ลบรอบแล้วคำตอบหายด้วย' : 'Answers stay with the round, export as CSV and are deleted with the round.'} />
    <label className="audio-toggle"><input type="checkbox" checked={form.enabled} onChange={event => save({ ...form, enabled: event.target.checked })} /> <span>{th ? 'เปิดแบบฟอร์มก่อนถ่าย' : 'Show the form before each round'}</span></label>
    {form.enabled && <>
      <label>{th ? 'ข้อความข้อตกลง (เว้นว่าง = ไม่มี)' : 'Agreement text (empty = none)'}<textarea rows={3} maxLength={600} value={form.agreement} onChange={event => save({ ...form, agreement: event.target.value })} /></label>
      {form.questions.map((q, index) => <div key={q.id} className="guest-form-question">
        <label>{th ? `คำถามที่ ${index + 1}` : `Question ${index + 1}`}<input value={q.label} maxLength={60} onChange={event => setQuestion(index, { label: event.target.value })} /></label>
        <label>{th ? 'ตัวเลือก (คั่นด้วย , เว้นว่าง = พิมพ์ตอบเอง)' : 'Choices (comma separated; empty = free text)'}<input value={q.options.join(', ')} onChange={event => { const options = event.target.value.split(',').map(o => o.trim()).filter(Boolean); setQuestion(index, { options, kind: options.length >= 2 ? 'choice' : 'text' }); }} /></label>
        <label className="audio-toggle"><input type="checkbox" checked={q.required} onChange={event => setQuestion(index, { required: event.target.checked })} /> <span>{th ? 'ต้องตอบ' : 'Required'}</span></label>
        <button className="camera-secondary" onClick={() => save({ ...form, questions: form.questions.filter((_, i) => i !== index) })}>{th ? 'ลบคำถาม' : 'Remove'}</button>
      </div>)}
      {form.questions.length < 3 && <button className="camera-secondary" onClick={() => save({ ...form, questions: [...form.questions, { id: `q${form.questions.length + 1}`, label: th ? 'คำถามใหม่' : 'New question', kind: 'text', options: [], required: false }] })}>{th ? '+ เพิ่มคำถาม' : '+ Add question'}</button>}
      <label className="audio-toggle"><input type="checkbox" checked={form.signature} onChange={event => save({ ...form, signature: event.target.checked })} /> <span>{th ? 'ให้แขกเซ็นชื่อ' : 'Ask for a signature'}</span></label>
      {form.signature && <label className="audio-toggle"><input type="checkbox" checked={form.signatureOnPhoto} onChange={event => save({ ...form, signatureOnPhoto: event.target.checked })} /> <span>{th ? 'พิมพ์ลายเซ็นลงมุมรูป' : 'Print the signature in the corner of the picture'}</span></label>}
    </>}
    <button className="camera-secondary" onClick={() => void exportCsv()}>{th ? 'ส่งออกคำตอบแขก (CSV)' : 'Export guest answers (CSV)'}</button>
  </div></section>;
}

/** The guest's signature in the bottom-right corner of the finished picture: dark ink on a light frame, white ink on a dark one. */
export async function stampSignature(canvas: HTMLCanvasElement, signature: string, background: string) {
  try {
    const mark = await createImageBitmap(await (await fetch(signature)).blob());
    const context = canvas.getContext('2d');
    const w = Math.round(canvas.width * 0.24), h = Math.round(w * mark.height / mark.width);
    if (context) {
      const hex = /^#[0-9a-f]{6}$/i.test(background) ? background : '#ffffff';
      const light = (parseInt(hex.slice(1, 3), 16) * 299 + parseInt(hex.slice(3, 5), 16) * 587 + parseInt(hex.slice(5, 7), 16) * 114) / 1000 > 140;
      context.save(); context.globalCompositeOperation = light ? 'multiply' : 'screen'; context.filter = light ? 'none' : 'invert(1)'; context.globalAlpha = 0.95;
      context.drawImage(mark, canvas.width - w - Math.round(canvas.width * 0.03), canvas.height - h - Math.round(canvas.height * 0.015), w, h); context.restore();
    }
    mark.close();
  } catch { /* the picture is still fine without the signature */ }
}
