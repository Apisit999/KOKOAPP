import { APPLIED_REVISION_KEY, APPLIED_SCREEN_REVISION_KEY, COUNTDOWN_KEY, guestScreenToApply, mergeAutoMode, shouldApply } from '../shared/account-settings';
import { saveGuestScreen } from './guest-screen-ui';
import { AUTO_MODE_KEY, normalizeAutoMode } from '../shared/auto-mode';
import { setGuestExtraShots, setGuestPickFrameEnabled } from './templates';

export const ACCOUNT_SETTINGS_EVENT = 'koko-account-settings-applied';

/** Initial countdown of the booth: the account's value if there is one, otherwise 3 s. */
export function savedCountdown(): number {
  try { const value = Number(localStorage.getItem(COUNTDOWN_KEY)); return value === 5 || value === 10 ? value : 3; } catch { return 3; }
}

/**
 * Pulls the account's booth settings and applies them once per revision (so a local tweak stays until the owner changes the
 * account again). The printer name and folders are never touched. Returns true when something new was applied.
 */
export async function syncAccountSettings(): Promise<boolean> {
  try {
    const { settings } = await window.koko.refreshAccountSettings();
    if (!settings) return false;
    // Guest-screen look from the website: goes to the open event, once per revision of its own.
    const screenRaw = localStorage.getItem(APPLIED_SCREEN_REVISION_KEY);
    const look = guestScreenToApply(screenRaw === null ? null : Number(screenRaw), settings);
    if (look && settings.guestScreen) { saveGuestScreen(look); localStorage.setItem(APPLIED_SCREEN_REVISION_KEY, String(settings.guestScreen.revision)); }
    const raw = localStorage.getItem(APPLIED_REVISION_KEY);
    if (!shouldApply(raw === null ? null : Number(raw), settings)) return Boolean(look);
    const next = settings.effective;
    setGuestExtraShots(next.extraShots);
    setGuestPickFrameEnabled(next.guestPickFrame);
    localStorage.setItem(COUNTDOWN_KEY, String(next.countdownSeconds));
    let local = normalizeAutoMode(null);
    try { local = normalizeAutoMode(JSON.parse(localStorage.getItem(AUTO_MODE_KEY) ?? 'null')); } catch { /* damaged copy: start from defaults */ }
    localStorage.setItem(AUTO_MODE_KEY, JSON.stringify(mergeAutoMode(local, next.autoMode)));
    try { const receipt = await window.koko.getReceiptSettings(); await window.koko.saveReceiptSettings({ ...receipt, autoPrint: next.receiptQr }); } catch { /* receipt settings stay as they were */ }
    localStorage.setItem(APPLIED_REVISION_KEY, String(settings.revision));
    window.dispatchEvent(new Event(ACCOUNT_SETTINGS_EVENT));
    return true;
  } catch { return false; }
}
