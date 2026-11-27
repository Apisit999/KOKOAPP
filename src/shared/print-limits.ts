// Print limits: how many copies one round may print and how many prints a whole event may use, plus whether guests
// choose their own number of copies on the booth screen. Pure logic, no UI (tested in tests/print-limits.test.cjs).

export type PrintLimits = {
  /** Most copies one round may print in total (reprints included). 1..10. */
  perRound: number;
  /** Most prints for one event; 0 = no limit. */
  perEvent: number;
  /** Guests pick how many copies (up to perRound) on the result screen. */
  guestChoose: boolean;
};

export const PRINT_LIMITS_KEY = 'koko.print-limits.v1';
export const PRINT_COUNT_KEY = 'koko.print-count.v1';
export const DEFAULT_PRINT_LIMITS: PrintLimits = { perRound: 4, perEvent: 0, guestChoose: false };

export function normalizePrintLimits(value: unknown): PrintLimits {
  const item = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const perRound = Number.isInteger(item.perRound) ? Math.min(10, Math.max(1, item.perRound as number)) : DEFAULT_PRINT_LIMITS.perRound;
  const perEvent = Number.isInteger(item.perEvent) ? Math.min(100_000, Math.max(0, item.perEvent as number)) : DEFAULT_PRINT_LIMITS.perEvent;
  return { perRound, perEvent, guestChoose: item.guestChoose === true };
}

/** How many more copies may still be printed now (0 = none). */
export function printsLeft(limits: PrintLimits, printedThisRound: number, printedThisEvent: number): number {
  const round = Math.max(0, limits.perRound - Math.max(0, printedThisRound));
  const event = limits.perEvent === 0 ? Number.POSITIVE_INFINITY : Math.max(0, limits.perEvent - Math.max(0, printedThisEvent));
  return Math.min(round, event);
}

/** The copies that will really be printed for a request: never more than what is left, never negative. */
export const allowedCopies = (limits: PrintLimits, requested: number, printedThisRound: number, printedThisEvent: number) =>
  Math.max(0, Math.min(Math.floor(requested) || 0, printsLeft(limits, printedThisRound, printedThisEvent)));

/** Per-event counter (key '' = rounds without an event). Stored as { [eventKey]: count }. */
export function readEventCount(stored: unknown, eventId: string | null): number {
  const map = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const value = map[eventId ?? ''];
  return Number.isInteger(value) && (value as number) > 0 ? value as number : 0;
}
export function addEventCount(stored: unknown, eventId: string | null, copies: number): Record<string, number> {
  const map: Record<string, number> = {};
  for (const [key, value] of Object.entries((stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>)) if (Number.isInteger(value) && (value as number) > 0) map[key] = value as number;
  map[eventId ?? ''] = readEventCount(map, eventId) + Math.max(0, Math.floor(copies) || 0);
  return map;
}
