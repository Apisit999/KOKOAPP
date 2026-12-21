// Look and words of the guest screens, kept per event (see event-profile.ts) and used by both the editor preview and the
// real guest mode, so what the owner sees in the editor is what guests get. Pure logic (tested in tests/guest-screen.test.cjs).

export const GUEST_SCREEN_KEY = 'koko.guest-screen.v1';

export type ButtonShape = 'rounded' | 'pill' | 'square';
/** 'app' = the program's Thai sans font, 'serif' = the elegant serif; anything else is the id of a font from the font library. */
export type ScreenFont = string;
export type ShareButtonId = 'view' | 'retake' | 'decorate' | 'done';
/** icon: one of BUTTON_ICONS ('' = none); color: #rrggbb fill ('' = the look's own button style). */
export type ShareButton = { id: ShareButtonId; visible: boolean; label: string; icon: string; color: string };
/** Where the photo, the buttons and the QR sit on the share screen (landscape screens; portrait screens always stack). */
export type ShareLayout = 'photo-left' | 'photo-right' | 'qr-first' | 'buttons-bottom' | 'photo-center' | 'photo-top';
export type WelcomePosition = 'top' | 'center' | 'bottom';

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
  /** enabled: guests first see a welcome screen with one big start button (off = straight to the camera, as before). */
  /** languageButton: guests see a ไทย / English button and can switch the built-in wording for their round (owner's own texts stay as typed). */
  welcome: { enabled: boolean; title: string; message: string; startLabel: string; position: WelcomePosition; captureLabel: string; languageButton: boolean };
  /** autoStart: after Start (and the frame choice) the countdown begins by itself; off = guests press the shutter button. */
  capture: { hint: string; autoStart: boolean };
  share: { heading: string; message: string; qrCaption: string; layout: ShareLayout; buttons: ShareButton[] };
};

export const SHARE_BUTTON_IDS: readonly ShareButtonId[] = ['view', 'retake', 'decorate', 'done'];
export const SHARE_LAYOUTS: readonly ShareLayout[] = ['photo-left', 'photo-right', 'qr-first', 'buttons-bottom', 'photo-center', 'photo-top'];
export const WELCOME_POSITIONS: readonly WelcomePosition[] = ['top', 'center', 'bottom'];
/** Small pictures a button can carry in front of its words. */
export const BUTTON_ICONS: readonly { id: string; glyph: string }[] = [
  { id: 'camera', glyph: '📷' }, { id: 'retake', glyph: '🔄' }, { id: 'check', glyph: '✅' }, { id: 'eye', glyph: '👀' }, { id: 'sparkle', glyph: '✨' },
  { id: 'art', glyph: '🎨' }, { id: 'heart', glyph: '❤️' }, { id: 'star', glyph: '⭐' }, { id: 'gift', glyph: '🎁' }, { id: 'phone', glyph: '📱' }
];
export const iconGlyph = (id: string) => BUTTON_ICONS.find(icon => icon.id === id)?.glyph ?? '';
export const TEXT_LIMITS = { title: 80, message: 160, captureLabel: 24, startLabel: 24, hint: 40, heading: 60, qrCaption: 80, buttonLabel: 24 } as const;

/** The look guests had before this editor existed: black, warm gold buttons. */
export const DEFAULT_GUEST_SCREEN: GuestScreenSettings = {
  style: { background: '#080808', panel: '#121212', ink: '#f4efe6', accent: '#d8b56a', accentInk: '#1c1a17', titleFont: 'app', bodyFont: 'app', buttonShape: 'rounded', showBrand: true },
  welcome: { enabled: true, title: '', message: '', startLabel: '', position: 'center', captureLabel: '', languageButton: true },
  capture: { hint: '', autoStart: true },
  share: { heading: '', message: '', qrCaption: '', layout: 'photo-left', buttons: [
    { id: 'view', visible: true, label: '', icon: '', color: '' }, { id: 'retake', visible: true, label: '', icon: '', color: '' },
    { id: 'decorate', visible: true, label: '', icon: 'art', color: '' }, { id: 'done', visible: true, label: '', icon: '', color: '' }] }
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
const defaultButton = (id: ShareButtonId): ShareButton => DEFAULT_GUEST_SCREEN.share.buttons.find(button => button.id === id) ?? { id, visible: true, label: '', icon: '', color: '' };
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
    const icon = typeof button.icon === 'string' && BUTTON_ICONS.some(item => item.id === button.icon) ? button.icon : (button.icon === undefined ? defaultButton(id).icon : '');
    buttons.push({ id, visible: id === 'done' ? true : button.visible !== false, label: text(button.label, TEXT_LIMITS.buttonLabel), icon, color: colour(button.color, '') });
  }
  // New buttons go just before Done so an older saved order keeps working.
  for (const id of SHARE_BUTTON_IDS) if (!seen.has(id)) { const done = buttons.findIndex(item => item.id === 'done'); buttons.splice(done < 0 ? buttons.length : done, 0, defaultButton(id)); }
  return {
    style: {
      background: colour(style.background, base.background), panel: colour(style.panel, base.panel), ink: colour(style.ink, base.ink),
      accent: colour(style.accent, base.accent), accentInk: colour(style.accentInk, base.accentInk),
      titleFont: font(style.titleFont, base.titleFont), bodyFont: font(style.bodyFont, base.bodyFont),
      buttonShape: SHAPES.includes(style.buttonShape as ButtonShape) ? style.buttonShape as ButtonShape : base.buttonShape,
      showBrand: style.showBrand !== false
    },
    welcome: { enabled: welcome.enabled !== false, title: text(welcome.title, TEXT_LIMITS.title), message: text(welcome.message, TEXT_LIMITS.message), startLabel: text(welcome.startLabel, TEXT_LIMITS.startLabel),
      position: WELCOME_POSITIONS.includes(welcome.position as WelcomePosition) ? welcome.position as WelcomePosition : 'center', captureLabel: text(welcome.captureLabel, TEXT_LIMITS.captureLabel), languageButton: welcome.languageButton !== false },
    capture: { hint: text(capture.hint, TEXT_LIMITS.hint), autoStart: capture.autoStart !== false },
    share: { heading: text(share.heading, TEXT_LIMITS.heading), message: text(share.message, TEXT_LIMITS.message), qrCaption: text(share.qrCaption, TEXT_LIMITS.qrCaption),
      layout: SHARE_LAYOUTS.includes(share.layout as ShareLayout) ? share.layout as ShareLayout : 'photo-left', buttons }
  };
}

/** Built-in words, used wherever the owner left a text empty. */
export function screenText(settings: GuestScreenSettings, th: boolean, context: { eventName: string | null; photoCount: number }) {
  const label = (id: ShareButtonId) => settings.share.buttons.find(button => button.id === id)?.label || ({
    view: th ? 'ดูภาพ' : 'View photo', retake: th ? 'ถ่ายใหม่' : 'Retake', decorate: th ? 'ตกแต่งรูป' : 'Decorate', done: th ? 'เสร็จแล้ว' : 'Done'
  })[id];
  const retakeShown = settings.share.buttons.some(button => button.id === 'retake' && button.visible);
  return {
    title: settings.welcome.title || context.eventName || (th ? 'ช่วงเวลาของคุณ เริ่มที่นี่' : 'Your moment starts here'),
    message: settings.welcome.message || (context.photoCount > 1
      ? (th ? `จัดท่าให้พร้อม แล้วกดปุ่มถ่ายภาพ กล้องจะถ่าย ${context.photoCount} ภาพต่อกัน` : `Strike a pose and press the button: the camera takes ${context.photoCount} photos in a row.`)
      : (th ? 'จัดท่าให้พร้อม แล้วกดปุ่มเพื่อถ่ายภาพ' : 'Strike a pose and press the button.')),
    startLabel: settings.welcome.startLabel || (th ? 'แตะเพื่อเริ่มถ่ายรูป' : 'Tap to start'),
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

/** Dark or light words, whichever reads better on a button of this colour. */
export function buttonInk(color: string): string { return contrastRatio(color, '#ffffff') >= contrastRatio(color, '#1c1a17') ? '#ffffff' : '#1c1a17'; }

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
