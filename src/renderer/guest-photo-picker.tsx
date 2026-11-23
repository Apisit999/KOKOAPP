import { useState } from 'react';
import { togglePick } from '../shared/photo-pick';

/** Full-size choice screen after a round with spare shots: the guest taps the photos to keep, in the order they should appear. */
export function GuestPhotoPicker({ th, shots, need, onDone }: { th: boolean; shots: { id: string; url: string }[]; need: number; onDone: (ids: string[]) => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const ready = selected.length === need;
  return <section className="guest-photo-picker" role="dialog" aria-label={th ? 'เลือกภาพ' : 'Choose your photos'}>
    <h2>{need === 1 ? (th ? 'แตะเลือกภาพที่ชอบที่สุด' : 'Tap the photo you like best') : (th ? `แตะเลือก ${need} ภาพที่ชอบ` : `Tap ${need} photos you like`)}</h2>
    {need > 1 && <p>{th ? 'ภาพจะเรียงตามลำดับที่คุณแตะ' : 'They appear in the order you tap.'}</p>}
    <div className="guest-photo-picker-grid">{shots.map(shot => {
      const index = selected.indexOf(shot.id);
      return <button key={shot.id} type="button" className={index >= 0 ? 'on' : ''} aria-pressed={index >= 0} onClick={() => setSelected(current => togglePick(current, shot.id, need))}>
        <img src={shot.url} alt="" />
        {index >= 0 && <span className="guest-photo-picker-badge">{need > 1 ? index + 1 : '✓'}</span>}
      </button>;
    })}</div>
    <button type="button" className="guest-photo-picker-done" disabled={!ready} onClick={() => onDone(selected)}>{ready ? (th ? 'ยืนยัน' : 'Confirm') : th ? `เลือกอีก ${need - selected.length} ภาพ` : `Choose ${need - selected.length} more`}</button>
  </section>;
}
