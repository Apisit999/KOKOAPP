// Look and words of the guest screens, kept per event (see event-profile.ts) and used by both the editor preview and the
// real guest mode, so what the owner sees in the editor is what guests get. Pure logic (tested in tests/guest-screen.test.cjs).

export const GUEST_SCREEN_KEY = 'koko.guest-screen.v1';

export type ButtonShape = 'rounded' | 'pill' | 'square';
/** 'app' = the program's Thai sans font, 'serif' = the elegant serif; anything else is the id of a font from the font library. */
export type ScreenFont = string;
export type ShareButtonId = 'view' | 'retake' | 'done';
export type ShareButton = { id: ShareButtonId; visible: boolean; label: string };

export type GuestScreenStyle = {
  background: string;
  panel: string;
  ink: string;
  accent: string;
  accentInk: string;
  titleFont: ScreenFont;
  bodyFont: ScreenFont;
  buttonShape: ButtonShape;
  showBrand: boolean;
};
export type GuestScreenSettings = {
  style: GuestScreenStyle;
  /** Empty text = the built-in wording in the booth's language. */
  welcome: { title: string; message: string; captureLabel: string };
  capture: { hint: string };
  share: { heading: string; message: string; qrCaption: string; buttons: ShareButton[] };
};

export const SHARE_BUTTON_IDS: readonly ShareButtonId[] = ['view', 'retake', 'done'];
export const TEXT_LIMITS = { title: 80, message: 160, captureLabel: 24, hint: 40, heading: 60, qrCaption: 80, buttonLabel: 24 } as const;

/** The look guests had before this editor existed: black, warm gold buttons. */
export const DEFAULT_GUEST_SCREEN: GuestScreenSettings = {
  style: { background: '#080808', panel: '#121212', ink: '#f4efe6', accent: '#d8b56a', accentInk: '#1c1a17', titleFont: 'app', bodyFont: 'app', buttonShape: 'rounded', showBrand: true },
  welcome: { title: '', message: '', captureLabel: '' },
  capture: { hint: '' },
  share: { heading: '', message: '', qrCaption: '', buttons: [{ id: 'view', visible: true, label: '' }, { id: 'retake', visible: true, label: '' }, { id: 'done', visible: true, label: '' }] }
};

/** Ready-made looks the owner can start from (colours only; words stay as they are). */
export const SCREEN_STYLE_PRESETS: readonly { id: string; th: string; en: string; style: Partial<GuestScreenStyle> }[] = [
  { id: 'night', th: 'ดำทอง', en: 'Black & gold', style: DEFAULT_GUEST_SCREEN.style },
  { id: 'cream', th: 'ครีมทอง', en: 'Cream & gold', style: { background: '#f4f0e6', panel: '#fffdf8', ink: '#2a2218', accent: '#8a6420', accentInk: '#ffffff', titleFont: 'serif' } },
  { id: 'blush', th: 'ชมพูสดใส', en: 'Blush', style: { background: '#f6e3df', panel: '#fff8f6', ink: '#4a1f2a', accent: '#a3394f', accentInk: '#ffffff', titleFont: 'serif', buttonShape: 'pill' } },
  { id: 'navy', th: 'องค์กร', en: 'Corporate', style: { background: '#13233d', panel: '#1c2f4f', ink: '#eef3fb', accent: '#9db4d6', accentInk: '#13233d', titleFont: 'app', buttonShape: 'square' } },
  { id: 'sage', th: 'เขียวเรียบ', en: 'Sage', style: { background: '#e3e8dc', panel: '#f7f9f4', ink: '#22301f', accent: '#3f5a3b', accentInk: '#ffffff', titleFont: 'serif', buttonShape: 'pill' } }
];

const HEX = /^#[0-9a-f]{6}$/i;
const SHAPES: readonly ButtonShape[] = ['rounded', 'pill', 'square'];
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
// Keeps printable text on one line: control characters and line breaks go, length is capped.
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const colour = (value: unknown, fallback: string) => (typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : fallback);
const font = (value: unknown, fallback: string) => (typeof value === 'string' && /^[a-z0-9-]{1,64}$/i.test(value) ? value : fallback);

export function normalizeGuestScreen(value: unknown): GuestScreenSettings {
  const input = record(value);
  const style = record(input.style), welcome = record(input.welcome), capture = record(input.capture), share = record(input.share);
  const base = DEFAULT_GUEST_SCREEN.style;
  const seen = new Set<ShareButtonId>();
  const buttons: ShareButton[] = [];
  for (const item of Array.isArray(share.buttons) ? share.buttons : []) {
    const button = record(item);
    const id = button.id as ShareButtonId;
    if (!SHARE_BUTTON_IDS.includes(id) || seen.has(id)) continue;
    seen.add(id);
    // "Done" can never be hidden: without it guests could not finish their round.
    buttons.push({ id, visible: id === 'done' ? true : button.visible !== false, label: text(button.label, TEXT_LIMITS.buttonLabel) });
  }
  for (const id of SHARE_BUTTON_IDS) if (!seen.has(id)) buttons.push({ id, visible: true, label: '' });
  return {
    style: {
      background: colour(style.background, base.background), panel: colour(style.panel, base.panel), ink: colour(style.ink, base.ink),
      accent: colour(style.accent, base.accent), accentInk: colour(style.accentInk, base.accentInk),
      titleFont: font(style.titleFont, base.titleFont), bodyFont: font(style.bodyFont, base.bodyFont),
      buttonShape: SHAPES.includes(style.buttonShape as ButtonShape) ? style.buttonShape as ButtonShape : base.buttonShape,
      showBrand: style.showBrand !== false
    },
    welcome: { title: text(welcome.title, TEXT_LIMITS.title), message: text(welcome.message, TEXT_LIMITS.message), captureLabel: text(welcome.captureLabel, TEXT_LIMITS.captureLabel) },
    capture: { hint: text(capture.hint, TEXT_LIMITS.hint) },
    share: { heading: text(share.heading, TEXT_LIMITS.heading), message: text(share.message, TEXT_LIMITS.message), qrCaption: text(share.qrCaption, TEXT_LIMITS.qrCaption), buttons }
  };
}

/** Built-in words, used wherever the owner left a text empty. */
export function screenText(settings: GuestScreenSettings, th: boolean, context: { eventName: string | null; photoCount: number }) {
  const label = (id: ShareButtonId) => settings.share.buttons.find(button => button.id === id)?.label || ({
    view: th ? 'ดูภาพ' : 'View photo', retake: th ? 'ถ่ายใหม่' : 'Retake', done: th ? 'เสร็จแล้ว' : 'Done'
  })[id];
  const retakeShown = settings.share.buttons.some(button => button.id === 'retake' && button.visible);
  return {
    title: settings.welcome.title || context.eventName || (th ? 'ช่วงเวลาของคุณ เริ่มที่นี่' : 'Your moment starts here'),
    message: settings.welcome.message || (context.photoCount > 1
      ? (th ? `จัดท่าให้พร้อม แล้วกดปุ่มถ่ายภาพ กล้องจะถ่าย ${context.photoCount} ภาพต่อกัน` : `Strike a pose and press the button: the camera takes ${context.photoCount} photos in a row.`)
      : (th ? 'จัดท่าให้พร้อม แล้วกดปุ่มเพื่อถ่ายภาพ' : 'Strike a pose and press the button.')),
    captureLabel: settings.welcome.captureLabel || (th ? 'ถ่ายภาพ' : 'CAPTURE'),
    hint: settings.capture.hint,
    heading: settings.share.heading || (th ? 'ชอบภาพนี้ไหม' : 'Happy with it?'),
    shareMessage: settings.share.message || (retakeShown
      ? (th ? `กด “${label('done')}” เพื่อรับรูป หรือ “${label('retake')}” เพื่อลองอีกครั้ง` : `Tap ${label('done')} to get your photos, or ${label('retake')} to try again.`)
      : (th ? `กด “${label('done')}” เพื่อรับรูป` : `Tap ${label('done')} to get your photos.`)),
    qrCaption: settings.share.qrCaption || (th ? 'สแกนเพื่อดูและดาวน์โหลดภาพ/วิดีโอ' : 'Scan to view and download'),
    label
  };
}

/** CSS custom properties for a guest screen; `fontFor` turns a font choice into a CSS font-family list. */
export function screenStyleVars(style: GuestScreenStyle, fontFor: (font: ScreenFont) => string): Record<string, string> {
  return {
    '--g-bg': style.background, '--g-panel': style.panel, '--g-ink': style.ink, '--g-accent': style.accent, '--g-accent-ink': style.accentInk,
    '--g-title-font': fontFor(style.titleFont), '--g-body-font': fontFor(style.bodyFont),
    '--g-radius': style.buttonShape === 'pill' ? '999px' : style.buttonShape === 'square' ? '4px' : '14px'
  };
}

/** WCAG contrast ratio of two #rrggbb colours (1..21); the editor warns below 4.5. */
export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Small undo/redo list for the editor: at most `limit` steps back. */
export type History<T> = { past: T[]; present: T; future: T[] };
export const historyStart = <T>(value: T): History<T> => ({ past: [], present: value, future: [] });
export function historyPush<T>(history: History<T>, next: T, limit = 50): History<T> {
  if (JSON.stringify(next) === JSON.stringify(history.present)) return history;
  return { past: [...history.past, history.present].slice(-limit), present: next, future: [] };
}
export function historyUndo<T>(history: History<T>): History<T> {
  if (!history.past.length) return history;
  return { past: history.past.slice(0, -1), present: history.past[history.past.length - 1], future: [history.present, ...history.future] };
}
export function historyRedo<T>(history: History<T>): History<T> {
  if (!history.future.length) return history;
  return { past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1) };
}
