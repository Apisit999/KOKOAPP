import { useEffect, useState } from 'react';
import type { PrintPrinter } from '../shared/contract';

/**
 * Machine settings > Printers (UI plan U6): which photo printers Windows/macOS lists on this computer. Paper size and copies
 * are chosen per event (Event > Printing); the receipt printer block below this one belongs to the computer as well.
 */
export function MachinePrinters({ th, onOpenEventPrint }: { th: boolean; onOpenEventPrint: () => void }) {
  const [printers, setPrinters] = useState<PrintPrinter[] | null>(null);
  const [error, setError] = useState('');
  const scan = () => { setError(''); void window.koko.listPrintPrinters().then(setPrinters).catch(reason => { setPrinters([]); setError(reason instanceof Error ? reason.message : (th ? 'ค้นหาเครื่องพิมพ์ไม่สำเร็จ' : 'Could not list printers.')); }); };
  useEffect(scan, []);
  return <section className="storage-settings machine-printers">
    <div>
      <strong>{th ? 'เครื่องพิมพ์รูปที่ต่อกับเครื่องนี้' : 'Photo printers on this computer'}</strong>
      <p>{printers === null ? (th ? 'กำลังค้นหา…' : 'Looking…') : printers.length ? (th ? `พบ ${printers.length} เครื่อง ควรพิมพ์ทดสอบก่อนใช้งานจริง (คลังเลย์เอาต์ > พิมพ์ทดสอบ)` : `${printers.length} found. Do a test print before a real event (Layout library > Test print).`) : (th ? 'ไม่พบเครื่องพิมพ์ ใช้ "จำลองการพิมพ์" ทดสอบได้' : 'No printer found. You can test with "Simulate print".')}</p>
      {printers && printers.length > 0 && <ul className="machine-printer-list">{printers.map(printer => <li key={printer.name}><strong>{printer.displayName || printer.name}</strong>{printer.description && <small>{printer.description}</small>}</li>)}</ul>}
      {error && <p className="storage-warning" role="alert">{error}</p>}
      <p className="muted">{th ? 'ขนาดกระดาษ จำนวนพิมพ์ และเครื่องพิมพ์ที่ใช้ เลือกแยกตามงานที่ ' : 'Paper, copies and which printer to use are chosen per event in '}<button type="button" className="text-link" onClick={onOpenEventPrint}>{th ? 'งาน > การพิมพ์ →' : 'Event > Printing →'}</button></p>
    </div>
    <button type="button" className="camera-secondary" onClick={scan}>{th ? 'ค้นหาอีกครั้ง' : 'Look again'}</button>
  </section>;
}
