// "Auto mode" for unattended booths: after a guest round the composed template picture is printed by itself
// and the round finishes by itself, so the next guest can start without staff. Pure logic, no UI.

export type AutoPaper = 'A4' | 'A5' | 'Letter' | '4x6';
export type AutoModeSettings = {
  enabled: boolean;
  /** Print the composed template picture after each guest round. */
  printPhoto: boolean;
  /** Windows printer name; '' = Windows default printer. '__koko_simulated_printer__' only records the job. */
  printerName: string;
  paper: AutoPaper;
  landscape: boolean;
  copies: number;
  /** For 2x6 strip templates: put two strips on one 4x6 sheet. */
  stripTwoUp: boolean;
  /** Seconds the guest sees their result (and QR) before the round finishes by itself. 0 = wait for a tap. */
  finishSeconds: 0 | 15 | 30 | 45 | 60;
};

export const AUTO_MODE_KEY = 'koko.auto-mode.v1';
export const DEFAULT_AUTO_MODE: AutoModeSettings = { enabled: false, printPhoto: true, printerName: '', paper: '4x6', landscape: false, copies: 1, stripTwoUp: true, finishSeconds: 30 };
const PAPERS: AutoPaper[] = ['A4', 'A5', 'Letter', '4x6'];
const FINISH = [0, 15, 30, 45, 60] as const;

export function normalizeAutoMode(value: unknown): AutoModeSettings {
  const item = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const copies = Number.isInteger(item.copies) ? Math.min(5, Math.max(1, item.copies as number)) : DEFAULT_AUTO_MODE.copies;
  return {
    enabled: item.enabled === true,
    printPhoto: item.printPhoto !== false,
    printerName: typeof item.printerName === 'string' && item.printerName.length <= 256 ? item.printerName : '',
    paper: PAPERS.includes(item.paper as AutoPaper) ? item.paper as AutoPaper : DEFAULT_AUTO_MODE.paper,
    landscape: item.landscape === true,
    copies,
    stripTwoUp: item.stripTwoUp !== false,
    finishSeconds: (FINISH as readonly number[]).includes(item.finishSeconds as number) ? item.finishSeconds as AutoModeSettings['finishSeconds'] : DEFAULT_AUTO_MODE.finishSeconds,
  };
}

/** Whether a finished guest round should be printed automatically. */
export const shouldAutoPrint = (settings: AutoModeSettings, hasComposition: boolean) => settings.enabled && settings.printPhoto && hasComposition;
/** Seconds before an unattended review finishes by itself, or null when it waits for a tap. */
export const autoFinishDelay = (settings: AutoModeSettings, guestMode: boolean) => (settings.enabled && guestMode && settings.finishSeconds > 0 ? settings.finishSeconds : null);
