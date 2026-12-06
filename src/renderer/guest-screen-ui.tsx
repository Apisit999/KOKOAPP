import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  contrastRatio, DEFAULT_GUEST_SCREEN, GUEST_SCREEN_KEY, historyPush, historyRedo, historyStart, historyUndo, normalizeGuestScreen,
  SCREEN_STYLE_PRESETS, screenStyleVars, screenText, TEXT_LIMITS, type ButtonShape, type GuestScreenSettings, type GuestScreenStyle, type History, type ShareButtonId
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

export type MockScreen = 'welcome' | 'capture' | 'share';
export type MockOrientation = 'landscape' | 'portrait' | 'tablet';
const SIZE: Record<MockOrientation, { width: number; height: number }> = { landscape: { width: 1280, height: 720 }, portrait: { width: 720, height: 1280 }, tablet: { width: 1024, height: 768 } };

/**
 * A drawing of one guest screen at its real size (1280 x 720 and so on), scaled down to fit. It uses the same colours,
 * fonts, words and button order as guest mode, from the same settings.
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
  return <div ref={box} className="gs-mock-box" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
    <div className={`gs-mock gs-screen-${screen} ${portrait ? 'gs-portrait' : ''}`} style={{ ...guestScreenVars(settings), width: size.width, height: size.height, transform: `scale(${scale})` }}>
      {settings.style.showBrand && <div className="gs-brand"><img src="./koko-studio-mark.png" alt="" /><span>Keepsake</span><i className="gs-exit">{th ? 'กลับไปหน้าควบคุม' : 'Back to controls'}</i></div>}
      <h1 className="gs-title">{words.title}</h1>
      {screen !== 'share' && <p className="gs-message">{words.message}</p>}
      {screen === 'welcome' && <>
        <div className="gs-live"><img src="./demo/portrait-two.svg" alt="" /></div>
        <div className="gs-strip"><span className="gs-strip-note">{th ? 'ภาพที่ถ่ายในรอบนี้จะแสดงที่นี่' : 'Photos from this round show here'}</span><span className="gs-shutter"><b /><small>{words.captureLabel}</small></span></div>
      </>}
      {screen === 'capture' && <div className="gs-live"><img src="./demo/portrait-two.svg" alt="" /><span className="gs-count">3{words.hint && <small>{words.hint}</small>}</span></div>}
      {screen === 'share' && <div className="gs-share">
        <div className="gs-result">{template ? <SheetMini template={template} maxWidth={portrait ? 360 : 420} maxHeight={portrait ? 520 : 470} /> : <img src="./demo/portrait-one.svg" alt="" />}</div>
        <div className="gs-side">
          <div className="gs-card"><strong>{words.heading}</strong><span>{words.shareMessage}</span>
            <div className="gs-buttons">{settings.share.buttons.filter(button => button.visible).map(button => <span key={button.id} className={button.id === 'done' ? 'gs-btn primary' : 'gs-btn'}>{words.label(button.id)}</span>)}</div>
          </div>
          <div className="gs-card gs-qr-card"><span className="gs-qr" /><small>{words.qrCaption}</small></div>
        </div>
      </div>}
    </div>
  </div>;
}

const SCREENS: { id: MockScreen; th: string; en: string }[] = [{ id: 'welcome', th: 'ต้อนรับ', en: 'Welcome' }, { id: 'capture', th: 'ระหว่างถ่าย', en: 'Capturing' }, { id: 'share', th: 'หน้ารับรูป', en: 'Share' }];
const ORIENTATIONS: { id: MockOrientation; th: string; en: string }[] = [{ id: 'landscape', th: 'จอแนวนอน', en: 'Landscape' }, { id: 'portrait', th: 'จอแนวตั้ง', en: 'Portrait' }, { id: 'tablet', th: 'แท็บเล็ต', en: 'Tablet' }];
const BUTTON_NAMES: Record<ShareButtonId, { th: string; en: string }> = { view: { th: 'ดูภาพ', en: 'View photo' }, retake: { th: 'ถ่ายใหม่', en: 'Retake' }, done: { th: 'เสร็จแล้ว', en: 'Done' } };

/** Event section "Guest screen": edit the look and words of the three guest screens, with undo/redo and a live drawing. */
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
        <fieldset><legend>{th ? 'สี' : 'Colours'}</legend>
          <div className="gs-colours">{colours.map(item => <label key={item.key}><input type="color" value={value.style[item.key] as string} onChange={event => setStyle({ [item.key]: event.target.value } as Partial<GuestScreenStyle>)} /><span>{th ? item.th : item.en}</span></label>)}</div>
          {(lowText || lowButton) && <p className="gs-warning" role="status">{lowText ? (th ? 'ตัวหนังสือกับพื้นหลังสีใกล้กันเกินไป แขกอาจอ่านไม่ออก' : 'Text and background are too close; guests may not read it.') : (th ? 'ตัวหนังสือบนปุ่มกับสีปุ่มใกล้กันเกินไป' : 'Button text and button colour are too close.')}</p>}
        </fieldset>
        <fieldset><legend>{th ? 'ตัวอักษรและปุ่ม' : 'Fonts and buttons'}</legend>
          <label className="gs-field"><span>{th ? 'หัวข้อ' : 'Headings'}</span><select value={value.style.titleFont} onChange={event => setStyle({ titleFont: event.target.value })}>{fontOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="gs-field"><span>{th ? 'ข้อความทั่วไป' : 'Body text'}</span><select value={value.style.bodyFont} onChange={event => setStyle({ bodyFont: event.target.value })}>{fontOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <div className="gs-field"><span>{th ? 'ทรงปุ่ม' : 'Button shape'}</span><div className="segmented-control" role="group">{(['rounded', 'pill', 'square'] as ButtonShape[]).map(shape => <button key={shape} type="button" aria-pressed={value.style.buttonShape === shape} className={value.style.buttonShape === shape ? 'selected' : ''} onClick={() => setStyle({ buttonShape: shape })}>{shape === 'rounded' ? (th ? 'มุมมน' : 'Rounded') : shape === 'pill' ? (th ? 'แคปซูล' : 'Pill') : (th ? 'เหลี่ยม' : 'Square')}</button>)}</div></div>
          <label className="gs-check"><input type="checkbox" checked={value.style.showBrand} onChange={event => setStyle({ showBrand: event.target.checked })} />{th ? 'แสดงโลโก้ Keepsake ด้านบน' : 'Show the Keepsake logo on top'}</label>
        </fieldset>
        <fieldset><legend>{th ? 'ข้อความบนหน้านี้' : 'Words on this screen'}</legend>
          <p className="gs-help">{th ? 'เว้นว่างไว้ = ใช้ข้อความเดิม (เห็นเป็นตัวจาง)' : 'Leave empty to keep the built-in words (shown faded).'}</p>
          {textField(th ? 'หัวข้อใหญ่' : 'Heading', value.welcome.title, eventName || words.title, TEXT_LIMITS.title, text => ({ ...value, welcome: { ...value.welcome, title: text } }))}
          {screen === 'welcome' && <>
            {textField(th ? 'ข้อความชวนถ่าย' : 'Invitation', value.welcome.message, words.message, TEXT_LIMITS.message, text => ({ ...value, welcome: { ...value.welcome, message: text } }))}
            {textField(th ? 'ใต้ปุ่มถ่าย' : 'Under the shutter', value.welcome.captureLabel, words.captureLabel, TEXT_LIMITS.captureLabel, text => ({ ...value, welcome: { ...value.welcome, captureLabel: text } }))}
          </>}
          {screen === 'capture' && textField(th ? 'ใต้ตัวเลขนับถอยหลัง' : 'Under the countdown', value.capture.hint, th ? 'เช่น ยิ้มกว้าง ๆ!' : 'e.g. Big smile!', TEXT_LIMITS.hint, text => ({ ...value, capture: { hint: text } }))}
          {screen === 'share' && <>
            {textField(th ? 'คำถามบนหน้ารับรูป' : 'Question', value.share.heading, words.heading, TEXT_LIMITS.heading, text => ({ ...value, share: { ...value.share, heading: text } }))}
            {textField(th ? 'คำอธิบาย' : 'Explanation', value.share.message, words.shareMessage, TEXT_LIMITS.message, text => ({ ...value, share: { ...value.share, message: text } }))}
            {textField(th ? 'ข้าง QR' : 'Next to the QR', value.share.qrCaption, words.qrCaption, TEXT_LIMITS.qrCaption, text => ({ ...value, share: { ...value.share, qrCaption: text } }))}
          </>}
        </fieldset>
        {screen === 'share' && <fieldset><legend>{th ? 'ปุ่มบนหน้ารับรูป (เรียงจากซ้าย)' : 'Buttons (left to right)'}</legend>
          {value.share.buttons.map((button, index) => <div key={button.id} className="gs-button-row">
            <label className="gs-check"><input type="checkbox" checked={button.visible} disabled={button.id === 'done'} onChange={event => change({ ...value, share: { ...value.share, buttons: value.share.buttons.map(item => item.id === button.id ? { ...item, visible: event.target.checked } : item) } })} />{th ? BUTTON_NAMES[button.id].th : BUTTON_NAMES[button.id].en}</label>
            <input aria-label={th ? 'ข้อความบนปุ่ม' : 'Button text'} value={button.label} maxLength={TEXT_LIMITS.buttonLabel} placeholder={th ? BUTTON_NAMES[button.id].th : BUTTON_NAMES[button.id].en} onChange={event => change({ ...value, share: { ...value.share, buttons: value.share.buttons.map(item => item.id === button.id ? { ...item, label: event.target.value } : item) } })} />
            <button type="button" className="icon-button" aria-label={th ? 'เลื่อนไปซ้าย' : 'Move left'} disabled={index === 0} onClick={() => moveButton(index, -1)}>↑</button>
            <button type="button" className="icon-button" aria-label={th ? 'เลื่อนไปขวา' : 'Move right'} disabled={index === value.share.buttons.length - 1} onClick={() => moveButton(index, 1)}>↓</button>
          </div>)}
          <p className="gs-help">{th ? 'ปุ่ม "เสร็จแล้ว" ซ่อนไม่ได้ เพราะแขกต้องกดเพื่อจบรอบ' : '“Done” cannot be hidden: guests need it to finish.'}</p>
        </fieldset>}
      </div>
    </div>
  </section>;
}
