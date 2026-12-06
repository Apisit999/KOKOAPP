// Booth settings that live on the customer's account (set on the website, see KOKO MEMORY src/lib/studio/booth-settings.ts).
// This file only validates what the server sends and turns it into the local settings; it never trusts the shape of the reply.
import { normalizeAutoMode, type AutoModeSettings } from './auto-mode.ts';
import { normalizeGuestScreen, type GuestScreenSettings } from './guest-screen.ts';

export type AccountSettings = {
  revision: number;
  mode: 'auto' | 'advanced';
  effective: { countdownSeconds: 3 | 5 | 10; extraShots: 0 | 1 | 2; guestPickFrame: boolean; autoMode: Omit<AutoModeSettings, 'printerName' | 'secondPrinterName'>; receiptQr: boolean };
  /** Guest-screen look saved on the website (UI plan U7), with its own revision; null when the owner never saved one. */
  guestScreen: { revision: number; value: GuestScreenSettings } | null;
};
export const COUNTDOWN_KEY = 'koko.account-countdown.v1';
export const APPLIED_REVISION_KEY = 'koko.account-settings-applied.v1';
export const APPLIED_SCREEN_REVISION_KEY = 'koko.account-guest-screen-applied.v1';

const pick = <T extends number>(value: unknown, allowed: readonly T[]): T | null => (allowed as readonly unknown[]).includes(value) ? value as T : null;

/** Returns the settings when the reply is complete and in range, otherwise null (the booth then keeps what it has). */
export function parseAccountSettings(value: unknown): AccountSettings | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const effective = item.effective as Record<string, unknown> | undefined;
  if (!Number.isSafeInteger(item.revision) || (item.revision as number) < 0 || (item.mode !== 'auto' && item.mode !== 'advanced') || !effective || typeof effective !== 'object') return null;
  const countdownSeconds = pick(effective.countdownSeconds, [3, 5, 10] as const);
  const extraShots = pick(effective.extraShots, [0, 1, 2] as const);
  if (countdownSeconds === null || extraShots === null || typeof effective.guestPickFrame !== 'boolean' || typeof effective.receiptQr !== 'boolean' || !effective.autoMode || typeof effective.autoMode !== 'object') return null;
  const { printerName: _ignored, secondPrinterName: _ignoredToo, ...autoMode } = normalizeAutoMode(effective.autoMode);
  return { revision: item.revision as number, mode: item.mode, effective: { countdownSeconds, extraShots, guestPickFrame: effective.guestPickFrame, autoMode, receiptQr: effective.receiptQr }, guestScreen: parseGuestScreen(item.guestScreen) };
}

/** An unusable guest-screen part is dropped on its own: the rest of the settings still apply. */
function parseGuestScreen(value: unknown): AccountSettings['guestScreen'] {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  if (!Number.isSafeInteger(item.revision) || (item.revision as number) < 1 || !item.value || typeof item.value !== 'object') return null;
  return { revision: item.revision as number, value: normalizeGuestScreen(item.value) };
}

/** Merge into the local auto-mode value without touching machine-specific parts (the printer name stays as set on this computer). */
export function mergeAutoMode(local: AutoModeSettings, account: AccountSettings['effective']['autoMode']): AutoModeSettings {
  return { ...account, printerName: local.printerName, secondPrinterName: local.secondPrinterName };
}

/** The account's values are applied once per revision, so a local tweak stays until the owner changes the account again. */
export function shouldApply(appliedRevision: number | null, incoming: AccountSettings): boolean {
  return appliedRevision === null || incoming.revision > appliedRevision;
}

/** The website's guest-screen look is applied once per revision of its own (it changes apart from the other settings). */
export function guestScreenToApply(appliedRevision: number | null, incoming: AccountSettings): GuestScreenSettings | null {
  const look = incoming.guestScreen;
  return look && (appliedRevision === null || look.revision > appliedRevision) ? look.value : null;
}
