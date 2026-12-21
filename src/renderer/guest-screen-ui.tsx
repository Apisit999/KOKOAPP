import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BUTTON_ICONS, buttonInk, contrastRatio, DEFAULT_GUEST_SCREEN, GUEST_SCREEN_KEY, historyPush, historyRedo, historyStart, historyUndo, iconGlyph, normalizeGuestScreen,
  SCREEN_STYLE_PRESETS, SHARE_LAYOUTS, screenStyleVars, screenText, TEXT_LIMITS, WELCOME_POSITIONS, type ButtonShape, type GuestScreenSettings, type GuestScreenStyle,
  type History, type ShareButton, type ShareButtonId, type ShareLayout, type WelcomePosition
} from '../shared/guest-screen';
import { ensureFonts, fontStack, useFonts } from './fonts';
import type { GuestTemplate } from './templates';
import { SheetMini } from './event-preview';

const CHANGED = 'koko:guest-screen-changed';
export function loadGuestScreen(): GuestScreenSettings {
  try { return normalizeGuestScreen(JSON.parse(localStorage.getItem(GUEST_SCREEN_KEY) ?? 'null')); } catch { return normalizeGuestScreen(null); }
}
export function saveGuestScreen(value: GuestScreenSettings) {
  try { localStorage.setItem(GUEST_SCREEN_KEY, JSON.stringify(value)); } catch { /* storage full: the change stays on screen only */ }
  window.dispatchEvent(new Event(CHANGED));
}
/** Current guest-screen settings; follows edits made anywhere in this window and event switches. */
export function useGuestScreen(): GuestScreenSettings {
  const [value, setValue] = useState(loadGuestScreen);
  useEffect(() => {
    const read = () => setValue(previous => { const next = loadGuestScreen(); return JSON.stringify(next) === JSON.stringify(previous) ? previous : next; });
    window.addEventListener(CHANGED, read); window.addEventListener('storage', read);
    const timer = window.setInterval(read, 1500); // event switches rewrite storage without an event
    return () => { window.removeEventListener(CHANGED, read); window.removeEventListener('storage', read); window.clearInterval(timer); };
  }, []);
  useLibraryFonts(value);
  return value;
}
/** Fonts from the font library are loaded on demand; the two built-in choices are always there. */
function useLibraryFonts(settings: GuestScreenSettings) {
  const { titleFont, bodyFont } = settings.style;
  useEffect(() => { void ensureFonts([titleFont, bodyFont].filter(font => font !== 'app' && font !== 'serif')).catch(() => undefined); }, [titleFont, bodyFont]);
}
export function screenFont(font: string): string {
  if (font === 'app') return "'Noto Sans Thai', 'Segoe UI', 'Leelawadee UI', Tahoma, sans-serif";
  if (font === 'serif') return "'Cormorant Garamond', 'Noto Sans Thai', Georgia, serif";
  return fontStack(font);
}
export const guestScreenVars = (settings: GuestScreenSettings) => screenStyleVars(settings.style, screenFont) as React.CSSProperties;


/** Colour and picture of one share button, used by guest mode and by the drawing alike. */
export function shareButtonStyle(button: ShareButton | undefined): React.CSSProperties | undefined {
  return button?.color ? { background: button.color, color: buttonInk(button.color), borderColor: button.color } : undefined;
}
export function ShareButtonContent({ button, label }: { button: ShareButton | undefined; label: string }) {
  const glyph = button ? iconGlyph(button.icon) : '';
  return <>{glyph && <span className="gs-icon" aria-hidden="true">{glyph}</span>}{label}</>;
}

/**
 * The welcome screen guests see between rounds: heading, invitation and one big start button. Guest mode and the
 * editor's drawing render this same component, so they cannot drift apart.
 */
export function GuestWelcome({ th, settings, eventName, photoCount, onStart, onExit, extra }: {
  th: boolean; settings: GuestScreenSettings; eventName: string; photoCount: number; onStart?: () => void; onExit?: () => void; extra?: React.ReactNode;
}) {
  const words = screenText(settings, th, { eventName, photoCount });
  return <section className={`gs-welcome-screen gs-pos-${settings.welcome.position}`} aria-label={th ? 'หน้าต้อนรับ' : 'Welcome'}>
    {(settings.style.showBrand || onExit) && <div className="gs-brand">{settings.style.showBrand && <><img src="./koko-studio-mark.png" alt="" /><span>Keepsake</span></>}{onExit !== undefined && <button type="button" className="gs-exit" onClick={onExit}>{th ? 'กลับไปหน้าควบคุม' : 'Back to controls'}</button>}</div>}
    <div className="gs-welcome-body">
      <h1 className="gs-title">{words.title}</h1>
      <p className="gs-message">{words.message}</p>
      <button type="button" className="gs-start" onClick={onStart} tabIndex={onStart ? 0 : -1}><span className="gs-icon" aria-hidden="true">📷</span>{words.startLabel}</button>
      {extra}
    </div>
  </section>;
}

export type MockScreen = 'welcome' | 'capture' | 'share';
export type MockOrientation = 'landscape' | 'portrait' | 'tablet';
const SIZE: Record<MockOrientation, { width: number; height: number }> = { landscape: { width: 1280, height: 720 }, portrait: { width: 720, height: 1280 }, tablet: { width: 1024, height: 768 } };

/**
 * A drawing of one guest screen at its real size (1280 x 720 and so on), scaled down to fit. It uses the same colours,
 * fonts, words, button order and share layout as guest mode, from the same settings.
 */
export function GuestScreenMock({ th, settings, screen, orientation = 'landscape', eventName, template }: {
  th: boolean; settings: GuestScreenSettings; screen: MockScreen; orientation?: MockOrientation; eventName: string; template: GuestTemplate | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  const size = SIZE[orientation];
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const fit = () => setScale(element.clientWidth / size.width);
    fit();
    const observer = new ResizeObserver(fit); observer.observe(element);
    return () => observer.disconnect();
  }, [size.width]);
  useLibraryFonts(settings);
  const words = screenText(settings, th, { eventName, photoCount: template?.count ?? 1 });
  const portrait = orientation === 'portrait';
  const showWelcome = screen === 'welcome' && settings.welcome.enabled;
  const brand = settings.style.showBrand && <div className="gs-brand"><img src="./koko-studio-mark.png" alt="" /><span>Keepsake</span><i className="gs-exit">{th ? 'กลับไปหน้าควบคุม' : 'Back to controls'}</i></div>;
  return <div ref={box} className="gs-mock-box" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
    <div className={`gs-mock gs-screen-${screen} ${portrait ? 'gs-portrait' : ''}`} style={{ ...guestScreenVars(settings), width: size.width, height: size.height, transform: `scale(${scale})` }}>
      {showWelcome ? <GuestWelcome th={th} settings={settings} eventName={eventName} photoCount={template?.count ?? 1} /> : <>
        {brand}
        <h1 className="gs-title">{words.title}</h1>
        {screen !== 'share' && <p className="gs-message">{words.message}</p>}
        {screen !== 'share' && <>
          <div className="gs-live"><img src="./demo/portrait-two.svg" alt="" />{screen === 'capture' && <span className="gs-count">3{words.hint && <small>{words.hint}</small>}</span>}</div>
          <div className="gs-strip"><span className="gs-strip-note">{th ? 'ภาพที่ถ่ายในรอบนี้จะแสดงที่นี่' : 'Photos from this round show here'}</span><span className={`gs-shutter ${screen === 'capture' && settings.capture.autoStart ? 'is-busy' : ''}`}><b /><small>{words.captureLabel}</small></span></div>
        </>}
        {screen === 'share' && <div className={`gs-share gs-layout-${portrait ? 'photo-top' : settings.share.layout}`}>
          <div className="gs-result">{template ? <SheetMini template={template} maxWidth={portrait ? 360 : 420} maxHeight={portrait ? 520 : 440} /> : <img src="./demo/portrait-one.svg" alt="" />}</div>
          <div className="gs-card gs-feedback"><strong>{words.heading}</strong><span>{words.shareMessage}</span>
            <div className="gs-buttons">{settings.share.buttons.filter(button => button.visible).map(button => <span key={button.id} className={button.id === 'done' ? 'gs-btn primary' : 'gs-btn'} style={shareButtonStyle(button)}><ShareButtonContent button={button} label={words.label(button.id)} /></span>)}</div>
          </div>
          <div className="gs-card gs-qr-card"><span className="gs-qr" /><small>{words.qrCaption}</small></div>
        </div>}
      </>}
    </div>
  </div>;
}

const SCREENS: { id: MockScreen; th: string; en: string }[] = [{ id: 'welcome', th: 'ต้อนรับ', en: 'Welcome' }, { id: 'capture', th: 'ระหว่างถ่าย', en: 'Capturing' }, { id: 'share', th: 'หน้ารับรูป', en: 'Share' }];
const ORIENTATIONS: { id: MockOrientation; th: string; en: string }[] = [{ id: 'landscape', th: 'จอแนวนอน', en: 'Landscape' }, { id: 'portrait', th: 'จอแนวตั้ง', en: 'Portrait' }, { id: 'tablet', th: 'แท็บเล็ต', en: 'Tablet' }];
const BUTTON_NAMES: Record<ShareButtonId, { th: string; en: string }> = { view: { th: 'ดูภาพ', en: 'View photo' }, retake: { th: 'ถ่ายใหม่', en: 'Retake' }, decorate: { th: 'ตกแต่งรูป', en: 'Decorate' }, done: { th: 'เสร็จแล้ว', en: 'Done' } };
const LAYOUT_NAMES: Record<ShareLayout, { th: string; en: string }> = {
  'photo-left': { th: 'รูปซ้าย', en: 'Photo left' }, 'photo-right': { th: 'รูปขวา', en: 'Photo right' }, 'qr-first': { th: 'QR เด่น', en: 'QR first' },
  'buttons-bottom': { th: 'ปุ่มล่าง', en: 'Buttons below' }, 'photo-center': { th: 'รูปกลาง', en: 'Photo centre' }, 'photo-top': { th: 'เรียงลงมา', en: 'Stacked' }
};
const POSITION_NAMES: Record<WelcomePosition, { th: string; en: string }> = { top: { th: 'บน', en: 'Top' }, center: { th: 'กลาง', en: 'Middle' }, bottom: { th: 'ล่าง', en: 'Bottom' } };

/** Event section "Guest screen": edit the look and words of the guest screens, with undo/redo and a live drawing. */
export function GuestScreenEditor({ th, eventName, template }: { th: boolean; eventName: string; template: GuestTemplate | null }) {
  const [history, setHistory] = useState<History<GuestScreenSettings>>(() => historyStart(loadGuestScreen()));
  const [screen, setScreen] = useState<MockScreen>('welcome');
  const [orientation, setOrientation] = useState<MockOrientation>('landscape');
  const fonts = useFonts();
  const value = history.present;
  const words = screenText(normalizeGuestScreen(null), th, { eventName, photoCount: template?.count ?? 1 });
  useEffect(() => { saveGuestScreen(value); }, [value]);
  const change = (next: GuestScreenSettings) => setHistory(current => historyPush(current, normalizeGuestScreen(next)));
  const setStyle = (patch: Partial<GuestScreenStyle>) => change({ ...value, style: { ...value.style, ...patch } });
  const setButton = (id: ShareButtonId, patch: Partial<ShareButton>) => change({ ...value, share: { ...value.share, buttons: value.share.buttons.map(item => item.id === id ? { ...item, ...patch } : item) } });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !root.current?.contains(document.activeElement) && document.activeElement !== document.body) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); setHistory(historyUndo); }
      else if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); setHistory(historyRedo); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const textField = (label: string, current: string, placeholder: string, max: number, apply: (text: string) => GuestScreenSettings) =>
    <label className="gs-field"><span>{label}</span><input value={current} maxLength={max} placeholder={placeholder} onChange={event => change(apply(event.target.value))} /></label>;
  const moveButton = (index: number, step: number) => {
    const buttons = [...value.share.buttons]; const target = index + step;
    if (target < 0 || target >= buttons.length) return;
    [buttons[index], buttons[target]] = [buttons[target], buttons[index]];
    change({ ...value, share: { ...value.share, buttons } });
  };
  const lowText = contrastRatio(value.style.ink, value.style.background) < 4.5 || contrastRatio(value.style.ink, value.style.panel) < 4.5;
  const lowButton = contrastRatio(value.style.accentInk, value.style.accent) < 4.5;
  const fontOptions = [{ id: 'app', name: th ? 'ตัวอักษรของโปรแกรม' : 'Program font' }, { id: 'serif', name: th ? 'ตัวอักษรหรู (มีเชิง)' : 'Elegant serif' }, ...fonts.map(item => ({ id: item.id, name: item.name }))];
  const colours: { key: keyof GuestScreenStyle; th: string; en: string }[] = [
    { key: 'background', th: 'พื้นหลัง', en: 'Background' }, { key: 'panel', th: 'กล่อง', en: 'Boxes' }, { key: 'ink', th: 'ตัวหนังสือ', en: 'Text' },
    { key: 'accent', th: 'ปุ่มหลัก', en: 'Main button' }, { key: 'accentInk', th: 'ตัวหนังสือบนปุ่ม', en: 'Button text' }];
  const segmented = <T extends string>(label: string, options: readonly T[], current: T, name: (option: T) => string, apply: (option: T) => void) =>
    <div className="gs-field"><span>{label}</span><div className="segmented-control" role="group" aria-label={label}>{options.map(option => <button key={option} type="button" aria-pressed={current === option} className={current === option ? 'selected' : ''} onClick={() => apply(option)}>{name(option)}</button>)}</div></div>;
  return <section className="gs-editor" ref={root}>
    <header className="gs-toolbar">
      <div className="segmented-control" role="tablist" aria-label={th ? 'หน้าจอ' : 'Screen'}>{SCREENS.map(item => <button key={item.id} type="button" role="tab" aria-selected={screen === item.id} className={screen === item.id ? 'selected' : ''} onClick={() => setScreen(item.id)}>{th ? item.th : item.en}</button>)}</div>
      <div className="segmented-control" role="group" aria-label={th ? 'ดูแบบ' : 'View as'}>{ORIENTATIONS.map(item => <button key={item.id} type="button" aria-pressed={orientation === item.id} className={orientation === item.id ? 'selected' : ''} onClick={() => setOrientation(item.id)}>{th ? item.th : item.en}</button>)}</div>
      <div className="gs-history">
        <button type="button" className="camera-secondary" disabled={!history.past.length} onClick={() => setHistory(historyUndo)} title="Ctrl+Z">↶ {th ? 'ย้อนกลับ' : 'Undo'}</button>
        <button type="button" className="camera-secondary" disabled={!history.future.length} onClick={() => setHistory(historyRedo)} title="Ctrl+Y">↷ {th ? 'ทำซ้ำ' : 'Redo'}</button>
        <button type="button" className="text-link" onClick={() => change(DEFAULT_GUEST_SCREEN)}>{th ? 'คืนค่าเดิม' : 'Reset'}</button>
      </div>
    </header>
    <div className={`gs-workspace gs-${orientation}`}>
      <div className="gs-stage"><GuestScreenMock th={th} settings={value} screen={screen} orientation={orientation} eventName={eventName} template={template} /></div>
      <div className="gs-panel">
        <fieldset><legend>{th ? 'แบบสำเร็จรูป' : 'Ready-made looks'}</legend>
          <div className="gs-presets">{SCREEN_STYLE_PRESETS.map(preset => { const style = { ...DEFAULT_GUEST_SCREEN.style, ...preset.style }; return <button key={preset.id} type="button" onClick={() => setStyle(preset.style)} style={{ background: style.background, color: style.ink, borderColor: style.accent }}><i style={{ background: style.accent }} />{th ? preset.th : preset.en}</button>; })}</div>
        </fieldset>
        {screen === 'welcome' && <fieldset><legend>{th ? 'หน้าต้อนรับ' : 'Welcome screen'}</legend>
          <label className="gs-check"><input type="checkbox" checked={value.welcome.enabled} onChange={event => change({ ...value, welcome: { ...value.welcome, enabled: event.target.checked } })} />{th ? 'ให้แขกเห็นหน้าต้อนรับก่อนถ่าย' : 'Show a welcome screen before each round'}</label>
          <label className="gs-check"><input type="checkbox" checked={value.welcome.languageButton} onChange={event => change({ ...value, welcome: { ...value.welcome, languageButton: event.target.checked } })} />{th ? 'ให้แขกกดเปลี่ยนภาษาได้ (ไทย / English)' : 'Let guests switch language (ไทย / English)'}</label>
          {!value.welcome.enabled && <p className="gs-help">{th ? 'ปิดอยู่: แขกเห็นกล้องและปุ่มถ่ายทันที (แบบเดิม)' : 'Off: guests see the camera and shutter right away (as before).'}</p>}
          {value.welcome.enabled && segmented(th ? 'ตำแหน่งข้อความและปุ่ม' : 'Where the words and button sit', WELCOME_POSITIONS, value.welcome.position, option => th ? POSITION_NAMES[option].th : POSITION_NAMES[option].en, option => change({ ...value, welcome: { ...value.welcome, position: option } }))}
        </fieldset>}
        {screen === 'capture' && <fieldset><legend>{th ? 'การเริ่มถ่าย' : 'Starting a round'}</legend>
          <label className="gs-check"><input type="checkbox" checked={value.capture.autoStart} onChange={event => change({ ...value, capture: { ...value.capture, autoStart: event.target.checked } })} />{th ? 'กดเริ่มแล้วนับถอยหลังเองเลย' : 'Count down right after Start'}</label>
          <p className="gs-help">{value.capture.autoStart ? (th ? 'แขกกด "เริ่ม" ครั้งเดียว กล้องนับถอยหลังและถ่ายต่อเนื่องจนครบ' : 'One tap on Start: the camera counts down and takes every photo.') : (th ? 'แขกต้องกดปุ่มถ่ายเองอีกครั้งหลังจากหน้าต้อนรับ' : 'Guests press the shutter themselves after the welcome screen.')}</p>
        </fieldset>}
        {screen === 'share' && <fieldset><legend>{th ? 'การจัดวางหน้ารับรูป' : 'Share screen layout'}</legend>
          <div className="gs-layouts" role="radiogroup">{SHARE_LAYOUTS.map(layout => <button key={layout} type="button" role="radio" aria-checked={value.share.layout === layout} className={value.share.layout === layout ? 'selected' : ''} onClick={() => change({ ...value, share: { ...value.share, layout } })}><i className={`gs-layout-icon gs-li-${layout}`}><b /><u /><s /></i>{th ? LAYOUT_NAMES[layout].th : LAYOUT_NAMES[layout].en}</button>)}</div>
          <p className="gs-help">{th ? 'จอแนวตั้งจะเรียงลงมาเสมอ' : 'Portrait screens always stack.'}</p>
        </fieldset>}
        <fieldset><legend>{th ? 'สี' : 'Colours'}</legend>
          <div className="gs-colours">{colours.map(item => <label key={item.key}><input type="color" value={value.style[item.key] as string} onChange={event => setStyle({ [item.key]: event.target.value } as Partial<GuestScreenStyle>)} /><span>{th ? item.th : item.en}</span></label>)}</div>
          {(lowText || lowButton) && <p className="gs-warning" role="status">{lowText ? (th ? 'ตัวหนังสือกับพื้นหลังสีใกล้กันเกินไป แขกอาจอ่านไม่ออก' : 'Text and background are too close; guests may not read it.') : (th ? 'ตัวหนังสือบนปุ่มกับสีปุ่มใกล้กันเกินไป' : 'Button text and button colour are too close.')}</p>}
        </fieldset>
        <fieldset><legend>{th ? 'ตัวอักษรและปุ่ม' : 'Fonts and buttons'}</legend>
          <label className="gs-field"><span>{th ? 'หัวข้อ' : 'Headings'}</span><select value={value.style.titleFont} onChange={event => setStyle({ titleFont: event.target.value })}>{fontOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="gs-field"><span>{th ? 'ข้อความทั่วไป' : 'Body text'}</span><select value={value.style.bodyFont} onChange={event => setStyle({ bodyFont: event.target.value })}>{fontOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {segmented(th ? 'ทรงปุ่ม' : 'Button shape', ['rounded', 'pill', 'square'] as ButtonShape[], value.style.buttonShape, shape => shape === 'rounded' ? (th ? 'มุมมน' : 'Rounded') : shape === 'pill' ? (th ? 'แคปซูล' : 'Pill') : (th ? 'เหลี่ยม' : 'Square'), shape => setStyle({ buttonShape: shape }))}
          <label className="gs-check"><input type="checkbox" checked={value.style.showBrand} onChange={event => setStyle({ showBrand: event.target.checked })} />{th ? 'แสดงโลโก้ Keepsake ด้านบน' : 'Show the Keepsake logo on top'}</label>
        </fieldset>
        <fieldset><legend>{th ? 'ข้อความบนหน้านี้' : 'Words on this screen'}</legend>
          <p className="gs-help">{th ? 'เว้นว่างไว้ = ใช้ข้อความเดิม (เห็นเป็นตัวจาง)' : 'Leave empty to keep the built-in words (shown faded).'}</p>
          {textField(th ? 'หัวข้อใหญ่' : 'Heading', value.welcome.title, eventName || words.title, TEXT_LIMITS.title, text => ({ ...value, welcome: { ...value.welcome, title: text } }))}
          {screen === 'welcome' && <>
            {textField(th ? 'ข้อความชวนถ่าย' : 'Invitation', value.welcome.message, words.message, TEXT_LIMITS.message, text => ({ ...value, welcome: { ...value.welcome, message: text } }))}
            {textField(th ? 'ปุ่มเริ่ม' : 'Start button', value.welcome.startLabel, words.startLabel, TEXT_LIMITS.startLabel, text => ({ ...value, welcome: { ...value.welcome, startLabel: text } }))}
          </>}
          {screen === 'capture' && <>
            {textField(th ? 'ใต้ปุ่มถ่าย' : 'Under the shutter', value.welcome.captureLabel, words.captureLabel, TEXT_LIMITS.captureLabel, text => ({ ...value, welcome: { ...value.welcome, captureLabel: text } }))}
            {textField(th ? 'ใต้ตัวเลขนับถอยหลัง' : 'Under the countdown', value.capture.hint, th ? 'เช่น ยิ้มกว้าง ๆ!' : 'e.g. Big smile!', TEXT_LIMITS.hint, text => ({ ...value, capture: { ...value.capture, hint: text } }))}
          </>}
          {screen === 'share' && <>
            {textField(th ? 'คำถามบนหน้ารับรูป' : 'Question', value.share.heading, words.heading, TEXT_LIMITS.heading, text => ({ ...value, share: { ...value.share, heading: text } }))}
            {textField(th ? 'คำอธิบาย' : 'Explanation', value.share.message, words.shareMessage, TEXT_LIMITS.message, text => ({ ...value, share: { ...value.share, message: text } }))}
            {textField(th ? 'ข้าง QR' : 'Next to the QR', value.share.qrCaption, words.qrCaption, TEXT_LIMITS.qrCaption, text => ({ ...value, share: { ...value.share, qrCaption: text } }))}
          </>}
        </fieldset>
        {screen === 'share' && <fieldset><legend>{th ? 'ปุ่มบนหน้ารับรูป (เรียงจากซ้าย)' : 'Buttons (left to right)'}</legend>
          {value.share.buttons.map((button, index) => <div key={button.id} className="gs-button-card">
            <div className="gs-button-row">
              <label className="gs-check"><input type="checkbox" checked={button.visible} disabled={button.id === 'done'} onChange={event => setButton(button.id, { visible: event.target.checked })} />{th ? BUTTON_NAMES[button.id].th : BUTTON_NAMES[button.id].en}</label>
              <input aria-label={th ? 'ข้อความบนปุ่ม' : 'Button text'} value={button.label} maxLength={TEXT_LIMITS.buttonLabel} placeholder={th ? BUTTON_NAMES[button.id].th : BUTTON_NAMES[button.id].en} onChange={event => setButton(button.id, { label: event.target.value })} />
              <button type="button" className="icon-button" aria-label={th ? 'เลื่อนไปซ้าย' : 'Move left'} disabled={index === 0} onClick={() => moveButton(index, -1)}>↑</button>
              <button type="button" className="icon-button" aria-label={th ? 'เลื่อนไปขวา' : 'Move right'} disabled={index === value.share.buttons.length - 1} onClick={() => moveButton(index, 1)}>↓</button>
            </div>
            <div className="gs-button-look">
              <label><span>{th ? 'รูปบนปุ่ม' : 'Picture'}</span><select value={button.icon} onChange={event => setButton(button.id, { icon: event.target.value })}><option value="">{th ? 'ไม่มี' : 'None'}</option>{BUTTON_ICONS.map(icon => <option key={icon.id} value={icon.id}>{icon.glyph}</option>)}</select></label>
              <label className="gs-check"><input type="checkbox" checked={Boolean(button.color)} onChange={event => setButton(button.id, { color: event.target.checked ? (button.id === 'done' ? value.style.accent : value.style.panel) : '' })} />{th ? 'สีปุ่มเอง' : 'Own colour'}</label>
              {button.color && <input type="color" aria-label={th ? 'สีปุ่ม' : 'Button colour'} value={button.color} onChange={event => setButton(button.id, { color: event.target.value })} />}
            </div>
          </div>)}
          <p className="gs-help">{th ? 'ปุ่ม "เสร็จแล้ว" ซ่อนไม่ได้ เพราะแขกต้องกดเพื่อจบรอบ ปุ่ม "ตกแต่งรูป" ขึ้นเฉพาะงานที่เปิดการตกแต่งไว้ (เมนูเลย์เอาต์ภาพ)' : '“Done” cannot be hidden: guests need it to finish. “Decorate” shows only when decorating is on (Photo layout).'}</p>
        </fieldset>}
      </div>
    </div>
  </section>;
}
