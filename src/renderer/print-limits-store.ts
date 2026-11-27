import { PRINT_COUNT_KEY, PRINT_LIMITS_KEY, addEventCount, normalizePrintLimits, readEventCount, type PrintLimits } from '../shared/print-limits';

/** This computer's print limits and per-event print counters (localStorage). */
export const loadPrintLimits = (): PrintLimits => { try { return normalizePrintLimits(JSON.parse(localStorage.getItem(PRINT_LIMITS_KEY) ?? 'null')); } catch { return normalizePrintLimits(null); } };
export const savePrintLimits = (value: PrintLimits) => { localStorage.setItem(PRINT_LIMITS_KEY, JSON.stringify(normalizePrintLimits(value))); };
const counts = () => { try { return JSON.parse(localStorage.getItem(PRINT_COUNT_KEY) ?? 'null'); } catch { return null; } };
export const eventPrinted = (eventId: string | null) => readEventCount(counts(), eventId);
export const recordEventPrints = (eventId: string | null, copies: number) => { try { localStorage.setItem(PRINT_COUNT_KEY, JSON.stringify(addEventCount(counts(), eventId, copies))); } catch { /* storage full: the limit is best effort */ } };
export const resetEventPrints = (eventId: string | null) => { try { const map = counts() ?? {}; delete map[eventId ?? '']; localStorage.setItem(PRINT_COUNT_KEY, JSON.stringify(map)); } catch { /* ignore */ } };
