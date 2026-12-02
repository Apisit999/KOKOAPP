import { useEffect, useRef, useState } from 'react';
import { eventPrinted, loadPrintLimits } from './print-limits-store';

/**
 * Pause / resume from the owner's phone, and the state reported back to it. A pause only applies on the guest screen;
 * a round in progress finishes first (the overlay waits until the booth is idle). Leaving the guest screen clears it.
 */
export function useRemotePause(input: { guestMode: boolean; roundBusy: boolean; eventId: string | null; eventName: string; cameraReady: boolean }) {
  const [paused, setPaused] = useState(false);
  const guestRef = useRef(input.guestMode);
  guestRef.current = input.guestMode;
  useEffect(() => { if (!input.guestMode) setPaused(false); }, [input.guestMode]);
  useEffect(() => window.koko.onRemoteCommand(kind => { if (kind === 'resume') setPaused(false); else if (guestRef.current) setPaused(true); }), []);
  useEffect(() => {
    const report = () => {
      const limits = loadPrintLimits(); const printed = eventPrinted(input.eventId);
      void window.koko.reportRemoteStatus({ guestMode: input.guestMode, paused, eventName: input.eventName, cameraReady: input.cameraReady, printsEvent: printed, printsLeft: limits.perEvent ? Math.max(0, limits.perEvent - printed) : null }).catch(() => undefined);
    };
    report();
    // Print counts change without a re-render here; a local message every 3 s keeps the phone's live view current.
    const timer = window.setInterval(report, 3_000);
    return () => window.clearInterval(timer);
  }, [input.guestMode, paused, input.eventId, input.eventName, input.cameraReady]);
  return { paused, showOverlay: paused && !input.roundBusy };
}

export function RemotePauseOverlay({ th, onStaff }: { th: boolean; onStaff: () => void }) {
  return <div className="remote-pause" role="alert" aria-live="assertive">
    <div><strong>{th ? 'พักบูธชั่วคราว' : 'Back in a moment'}</strong><p>{th ? 'ขออภัยในความไม่สะดวก บูธจะกลับมาเปิดอีกครั้งในไม่ช้า' : 'The photo booth is paused for a short while. Thank you for waiting.'}</p></div>
    <button type="button" className="remote-pause-staff" onClick={onStaff}>{th ? 'สำหรับเจ้าหน้าที่' : 'Staff'}</button>
  </div>;
}
