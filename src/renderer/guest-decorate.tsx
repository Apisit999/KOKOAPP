import { useEffect, useRef, useState } from 'react';
import { Explain } from './ui-common';

/** Per event (see event-profile.ts): guests may draw and add stickers on their picture before it prints. */
export const DECORATE_KEY = 'koko.guest-decorate.v1';
export const loadDecorate = (): { enabled: boolean } => { try { return { enabled: JSON.parse(localStorage.getItem(DECORATE_KEY) ?? '{}')?.enabled === true }; } catch { return { enabled: false }; } };

export function DecorateSettingsSection({ th }: { th: boolean }) {
  const [enabled, setEnabled] = useState(() => loadDecorate().enabled);
  return <section className="storage-settings"><div><strong>{th ? 'ให้แขกวาดและติดสติกเกอร์บนรูป' : 'Guests draw and add stickers'}</strong><Explain th={th} text={th ? 'แขกวาดด้วยนิ้วและแปะสติกเกอร์บนรูปได้ก่อนพิมพ์' : 'Guests draw with a finger and add stickers before printing.'} more={th ? 'แขกกด "ตกแต่งรูป" หลังถ่ายเสร็จ รูปที่พิมพ์และรูปใน QR จะเป็นแบบที่ตกแต่งแล้ว ส่วนรูปต้นฉบับยังเก็บไว้ครบ ใช้กับเทมเพลตภาพนิ่ง' : 'They tap "Decorate" after the round. The print and the QR page get the decorated picture; the originals are kept. Still-photo templates only.'} /></div>
    <label className="audio-toggle"><input type="checkbox" checked={enabled} onChange={event => { setEnabled(event.target.checked); localStorage.setItem(DECORATE_KEY, JSON.stringify({ enabled: event.target.checked })); }} /> <span>{enabled ? (th ? 'เปิดอยู่' : 'On') : (th ? 'ปิดอยู่' : 'Off')}</span></label></section>;
}

type Point = { x: number; y: number };
type Stroke = { kind: 'stroke'; color: string; width: number; points: Point[] };
type Sticker = { kind: 'sticker'; emoji: string; x: number; y: number; size: number };
type Mark = Stroke | Sticker;
const COLORS = ['#ffffff', '#111111', '#e63946', '#f4a261', '#ffd60a', '#2a9d8f', '#3a86ff', '#ff70a6'];
const STICKERS = ['❤️', '😍', '🥰', '🎉', '✨', '👑', '💍', '🥂', '🌸', '😎', '💋', '⭐', '🎂', '🌈', '🔥', '💯'];
const PENS = [0.006, 0.012, 0.022];

function draw(context: CanvasRenderingContext2D, base: HTMLImageElement, marks: Mark[]) {
  const { width, height } = context.canvas;
  context.clearRect(0, 0, width, height);
  context.drawImage(base, 0, 0, width, height);
  for (const mark of marks) {
    if (mark.kind === 'stroke') {
      context.strokeStyle = mark.color; context.lineWidth = mark.width; context.lineCap = 'round'; context.lineJoin = 'round';
      context.beginPath();
      mark.points.forEach((p, i) => (i ? context.lineTo(p.x, p.y) : context.moveTo(p.x, p.y)));
      if (mark.points.length === 1) context.lineTo(mark.points[0].x + 0.1, mark.points[0].y);
      context.stroke();
    } else {
      context.font = `${mark.size}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
      context.textAlign = 'center'; context.textBaseline = 'middle';
      context.fillText(mark.emoji, mark.x, mark.y);
    }
  }
}

/**
 * Full-screen decorating on the guest screen: finger drawing in a few colours and sizes, emoji stickers that can be
 * moved and resized, undo and start over. Works at the picture's full resolution, so the print stays sharp.
 */
export function GuestDecorator({ th, imageUrl, onDone, onCancel }: { th: boolean; imageUrl: string; onDone: (canvas: HTMLCanvasElement) => void | Promise<void>; onCancel: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const base = useRef<HTMLImageElement | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [tool, setTool] = useState<'pen' | 'sticker'>('pen');
  const [color, setColor] = useState(COLORS[2]);
  const [pen, setPen] = useState(1);
  const [emoji, setEmoji] = useState(STICKERS[0]);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ index: number; dx: number; dy: number } | null>(null);
  const drawing = useRef<Stroke | null>(null);

  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      base.current = image;
      const canvas = canvasRef.current; if (!canvas) return;
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      draw(canvas.getContext('2d')!, image, []);
    };
    image.src = imageUrl;
  }, [imageUrl]);
  useEffect(() => { const canvas = canvasRef.current; if (canvas && base.current) draw(canvas.getContext('2d')!, base.current, drawing.current ? [...marks, drawing.current] : marks); }, [marks]);

  const at = (event: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = event.currentTarget; const box = canvas.getBoundingClientRect();
    return { x: (event.clientX - box.left) * (canvas.width / box.width), y: (event.clientY - box.top) * (canvas.height / box.height) };
  };
  const scale = () => { const c = canvasRef.current; return c ? Math.max(c.width, c.height) : 1000; };
  const hit = (p: Point) => { for (let i = marks.length - 1; i >= 0; i--) { const m = marks[i]; if (m.kind === 'sticker' && Math.hypot(m.x - p.x, m.y - p.y) < m.size * 0.6) return i; } return -1; };

  function down(event: React.PointerEvent<HTMLCanvasElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = at(event);
    const index = hit(p);
    if (index >= 0) { const m = marks[index] as Sticker; drag.current = { index, dx: p.x - m.x, dy: p.y - m.y }; setSelected(index); return; }
    if (tool === 'sticker') { setMarks(list => [...list, { kind: 'sticker', emoji, x: p.x, y: p.y, size: Math.round(scale() * 0.12) }]); setSelected(marks.length); return; }
    setSelected(null);
    drawing.current = { kind: 'stroke', color, width: Math.max(2, scale() * PENS[pen]), points: [p] };
    setMarks(list => [...list]);
  }
  function move(event: React.PointerEvent<HTMLCanvasElement>) {
    const p = at(event);
    if (drag.current) { const { index, dx, dy } = drag.current; setMarks(list => list.map((m, i) => (i === index && m.kind === 'sticker' ? { ...m, x: p.x - dx, y: p.y - dy } : m))); return; }
    if (drawing.current) { drawing.current.points.push(p); const canvas = canvasRef.current; if (canvas && base.current) draw(canvas.getContext('2d')!, base.current, [...marks, drawing.current]); }
  }
  function up() {
    drag.current = null;
    if (drawing.current) { const stroke = drawing.current; drawing.current = null; setMarks(list => [...list, stroke]); }
  }
  const resize = (factor: number) => { if (selected === null) return; setMarks(list => list.map((m, i) => (i === selected && m.kind === 'sticker' ? { ...m, size: Math.min(scale() * 0.6, Math.max(scale() * 0.04, m.size * factor)) } : m))); };
  const removeSelected = () => { if (selected === null) return; setMarks(list => list.filter((_, i) => i !== selected)); setSelected(null); };

  async function finish() {
    const canvas = canvasRef.current; if (!canvas || !base.current) return;
    setBusy(true);
    draw(canvas.getContext('2d')!, base.current, marks);
    try { await onDone(canvas); } finally { setBusy(false); }
  }
  const sticker = selected !== null && marks[selected]?.kind === 'sticker';

  return <div className="decorate" role="dialog" aria-modal="true" aria-label={th ? 'ตกแต่งรูป' : 'Decorate'}>
    <div className="decorate-stage"><canvas ref={canvasRef} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label={th ? 'รูปของคุณ แตะเพื่อวาดหรือวางสติกเกอร์' : 'Your picture: tap to draw or place a sticker'} /></div>
    <div className="decorate-tools">
      <div className="decorate-row" role="radiogroup" aria-label={th ? 'เครื่องมือ' : 'Tool'}>
        <button type="button" aria-pressed={tool === 'pen'} onClick={() => { setTool('pen'); setSelected(null); }}>✏️ {th ? 'วาด' : 'Draw'}</button>
        <button type="button" aria-pressed={tool === 'sticker'} onClick={() => setTool('sticker')}>😍 {th ? 'สติกเกอร์' : 'Stickers'}</button>
      </div>
      {tool === 'pen' ? <>
        <div className="decorate-row">{COLORS.map(value => <button key={value} type="button" className="decorate-color" style={{ background: value }} aria-pressed={color === value} aria-label={value} onClick={() => setColor(value)} />)}</div>
        <div className="decorate-row">{PENS.map((_, i) => <button key={i} type="button" aria-pressed={pen === i} onClick={() => setPen(i)} aria-label={th ? `เส้นขนาด ${i + 1}` : `Pen size ${i + 1}`}><span className="decorate-dot" style={{ width: 6 + i * 7, height: 6 + i * 7, background: color }} /></button>)}</div>
      </> : <div className="decorate-row decorate-stickers">{STICKERS.map(value => <button key={value} type="button" aria-pressed={emoji === value} onClick={() => setEmoji(value)}>{value}</button>)}</div>}
      {sticker && <div className="decorate-row"><span>{th ? 'สติกเกอร์ที่เลือก' : 'Selected sticker'}</span><button type="button" onClick={() => resize(0.8)}>－</button><button type="button" onClick={() => resize(1.25)}>＋</button><button type="button" onClick={removeSelected}>🗑</button></div>}
      <small>{tool === 'sticker' ? (th ? 'แตะรูปเพื่อวางสติกเกอร์ ลากเพื่อย้าย' : 'Tap the picture to place a sticker; drag to move it.') : (th ? 'ลากนิ้วบนรูปเพื่อวาด ลากสติกเกอร์เพื่อย้าย' : 'Drag on the picture to draw; drag a sticker to move it.')}</small>
      <div className="decorate-row decorate-actions">
        <button type="button" onClick={() => { setMarks(list => list.slice(0, -1)); setSelected(null); }} disabled={!marks.length}>↶ {th ? 'ย้อนกลับ' : 'Undo'}</button>
        <button type="button" onClick={() => { setMarks([]); setSelected(null); }} disabled={!marks.length}>{th ? 'ล้างทั้งหมด' : 'Clear'}</button>
        <button type="button" onClick={onCancel} disabled={busy}>{th ? 'ยกเลิก' : 'Cancel'}</button>
        <button type="button" className="primary" onClick={() => void finish()} disabled={busy || !marks.length}>{busy ? (th ? 'กำลังบันทึก…' : 'Saving…') : (th ? 'เสร็จแล้ว' : 'Done')}</button>
      </div>
    </div>
  </div>;
}
