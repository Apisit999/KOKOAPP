import { printerOrder, type AutoModeSettings } from '../shared/auto-mode';

/** Which of the two photo printers is next; kept on this computer so the rotation carries on after a restart. */
const TURN_KEY = 'koko.print-turn.v1';

/**
 * Prints one auto-mode job: alternates between the two printers when a second is set, and if the job cannot be sent
 * to one, sends it to the other. Throws only when no printer took the job. Returns the printer that did.
 */
export async function submitAutoPrint(bytes: Uint8Array, auto: AutoModeSettings, copies: number): Promise<string> {
  const turn = Number(localStorage.getItem(TURN_KEY)) || 0;
  const order = printerOrder(auto, turn);
  if (order.length > 1) localStorage.setItem(TURN_KEY, String((turn + 1) % 1000));
  let failure: unknown = null;
  for (const printerName of order) {
    try { await window.koko.submitPrintImage(bytes, { printerName, paper: auto.paper, landscape: auto.landscape, copies }); return printerName; }
    catch (error) { failure = error; }
  }
  throw failure ?? new Error('Print failed');
}
