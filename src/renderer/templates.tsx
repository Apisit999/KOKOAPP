import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CaptureImageLayer, CaptureTextLayer, PhotoRecord, PrintJobRecord, PrintOptionsSnapshot, PrintPrinter } from '../shared/contract';
import { defaultPhotoSlots, isValidPhotoSlot, movePhotoSlot, normalizedRectToPixels, resizePhotoSlot, type PhotoSlot } from './template-layout';
import { drawImageLayers, drawTextLayers, loadImageLayers, MAX_STICKER_BYTES, MAX_STICKER_LAYERS, validImageLayer, validTextLayer } from './template-layers';
import { exportTemplateArchive, mergeTemplateArchive, parseTemplateArchiveWithFonts, type ArchiveFont } from './template-archive';
import { detectOpenings, posterize, SUPPORTED_OPENING_COUNTS } from './frame-import';
import { filterCss, isPhotoFilter, PHOTO_FILTERS, validGlam, type PhotoFilterId } from '../shared/photo-filter';
import { applyLookToRegion } from './look';
import { importLut, listLuts, lutForFilter, removeLut } from './lut-store';
import { allowedCounts, bestSizeFor, canvasSize, countAfterSizeChange, countAllowed, isTemplateSize, sizeInfo, TEMPLATE_SIZES, type TemplateCount, type TemplateSizeId } from '../shared/template-size';
import { addFontFromBytes, base64ToBytes, bytesToBase64, ensureFonts, fontStack, importFontFiles, refreshFonts, removeFont, useFonts } from './fonts';
import { TEMPLATE_PRESETS, applyTemplatePreset, isLightBackground } from './template-presets';
import { categoryOf, copyName, LAYOUT_CATEGORIES, nameFromFile, presetCategory } from '../shared/layout-library';
import { LayoutLibrary } from './layout-library-ui';
import { DEFAULT_GREEN_TOLERANCE, GREEN_TOLERANCE_MAX, GREEN_TOLERANCE_MIN, validGreenScreen, type GreenScreenSetting } from './camera/chroma-key';
import { cleanFaceProps, FACE_PROPS, MAX_FACE_PROPS, type FacePropId } from './camera/face-props';
import { AI_STYLES, isAiStyle, type AiStyleId } from '../shared/ai-style';

type Template = {
  id: string;
  name: string;
  fontId?: string;
  count: TemplateCount;
  size?: TemplateSizeId;
  title: string;
  footer: string;
  background: string;
  frame: string;
  showDate: boolean;
  logo: string;
  overlay: string;
  videoOverlay: string;
  slots?: PhotoSlot[];
  videoFrame?: PhotoSlot;
  videoAspect?: number;
  mediaMode?: 'photo' | 'video';
  /** Only for mediaMode 'video': a normal clip (default), a looping GIF, or a Boomerang (GIF that plays forward then back). */
  videoFormat?: 'gif' | 'boomerang';
  videoSeconds?: number;
  filter?: PhotoFilterId;
  /** Skin smoothing (Glam) 1..100; missing = off. */
  glam?: number;
  /** Green screen: when set, the green backdrop of each guest photo is replaced by this picture at capture time. */
  greenScreen?: GreenScreenSetting;
  /** AR face props (camera/face-props.ts) put on every guest's face, live on screen and in each photo. Missing = none. */
  faceProps?: FacePropId[];
  /** AI photo style (shared/ai-style.ts): every guest photo is restyled by Google Gemini with the booth's key. Missing = off. */
  aiStyle?: AiStyleId;
  /** Layout library (U5, shared/layout-library.ts): occasion, star, last change and last use. */
  category?: string;
  starred?: boolean;
  updatedAt?: string;
  usedAt?: string;
  textLayers?: CaptureTextLayer[];
  videoTextLayers?: CaptureTextLayer[];
  imageLayers?: CaptureImageLayer[];
  videoImageLayers?: CaptureImageLayer[];
};
export type GuestTemplate = Template;

const TEMPLATE_KEY = 'koko.saved-templates.v1';
const ACTIVE_TEMPLATE_KEY = 'koko.guest-template.v1';
const COLORS = [
  { name: 'Midnight', value: '#171714' },
  { name: 'Ivory', value: '#f4f0e6' },
  { name: 'Blush', value: '#e9c9c3' },
  { name: 'Sage', value: '#c7d0bd' }
];
const makeTemplate = (): Template => ({
  id: '', name: '', count: 2, title: 'A day to remember', footer: 'KEEPSAKE STUDIO',
  background: COLORS[0].value, frame: '#d6b36a', showDate: true, logo: '', overlay: '', videoOverlay: '', textLayers: [], videoTextLayers: [], imageLayers: [], videoImageLayers: []
});

export const loadSavedTemplates = () => loadTemplates();
/** One click from the Start page: save a ready-made preset as a template, make it the guest frame, and return it. */
export function createTemplateFromPreset(presetId: string, language: 'th' | 'en'): GuestTemplate | null {
  const preset = TEMPLATE_PRESETS.find(item => item.id === presetId);
  if (!preset) return null;
  const entry: Template = { ...applyTemplatePreset(makeTemplate(), preset, language), id: crypto.randomUUID() };
  try {
    const serialized = JSON.stringify([...loadTemplates(), entry]);
    localStorage.setItem(TEMPLATE_KEY, serialized);
    localStorage.setItem(ACTIVE_TEMPLATE_KEY, entry.id);
    void window.koko.saveTemplatesMirror(serialized).catch(() => undefined);
  } catch { return null; }
  publishTabletFrames();
  return entry;
}
export const QUICK_PRESETS = TEMPLATE_PRESETS.slice(0, 6).map(preset => ({ id: preset.id, name: preset.name, count: preset.count }));
export function loadTemplates(): Template[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(TEMPLATE_KEY) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is Template => Boolean(item && typeof item === 'object'
      && typeof item.id === 'string' && typeof item.name === 'string'
      && countAllowed(isTemplateSize(item.size) ? item.size : undefined, item.count) && typeof item.title === 'string'
      && typeof item.footer === 'string' && typeof item.background === 'string'
      && typeof item.frame === 'string' && typeof item.showDate === 'boolean'
      && typeof item.logo === 'string'))
      .map(item => ({ ...item, videoFormat: item.mediaMode === 'video' && (item.videoFormat === 'gif' || item.videoFormat === 'boomerang') ? item.videoFormat : undefined, greenScreen: validGreenScreen(item.greenScreen) ? item.greenScreen : undefined, faceProps: cleanFaceProps(item.faceProps), aiStyle: isAiStyle(item.aiStyle) ? item.aiStyle : undefined, overlay: typeof item.overlay === 'string' ? item.overlay : '', videoOverlay: typeof item.videoOverlay === 'string' ? item.videoOverlay : '', filter: isPhotoFilter(item.filter) ? item.filter : undefined, glam: validGlam(item.glam), mediaMode: item.mediaMode === 'video' ? 'video' as const : undefined, videoSeconds: item.mediaMode === 'video' && [5, 15, 20].includes(item.videoSeconds as number) ? item.videoSeconds as number : undefined, size: isTemplateSize(item.size) ? item.size : undefined, fontId: typeof item.fontId === 'string' && /^[0-9a-f]{32}$/.test(item.fontId) ? item.fontId : undefined, slots: Array.isArray(item.slots) && item.slots.length === item.count && item.slots.every(isValidPhotoSlot) ? item.slots : undefined, videoFrame: isValidPhotoSlot(item.videoFrame) ? item.videoFrame : { x: 0, y: 0, width: 100, height: 100 }, videoAspect: typeof item.videoAspect === 'number' && item.videoAspect >= 0.2 && item.videoAspect <= 5 ? item.videoAspect : undefined, textLayers: Array.isArray(item.textLayers) && item.textLayers.length <= 6 && item.textLayers.every(validTextLayer) ? item.textLayers : [], videoTextLayers: Array.isArray(item.videoTextLayers) && item.videoTextLayers.length <= 6 && item.videoTextLayers.every(validTextLayer) ? item.videoTextLayers : [], imageLayers: Array.isArray(item.imageLayers) && item.imageLayers.length <= MAX_STICKER_LAYERS && item.imageLayers.every(validImageLayer) ? item.imageLayers : [], videoImageLayers: Array.isArray(item.videoImageLayers) && item.videoImageLayers.length <= MAX_STICKER_LAYERS && item.videoImageLayers.every(validImageLayer) ? item.videoImageLayers : [] }));
  } catch { return []; }
}

/**
 * Templates live in localStorage; templates.json in the app data folder is a copy the backup script can take.
 * Restores the copy when the browser profile was lost (returns true so the caller can reload), and creates the copy for existing installs.
 */
export async function syncTemplatesMirror(): Promise<boolean> {
  try {
    const local = localStorage.getItem(TEMPLATE_KEY);
    const mirror = await window.koko.getTemplatesMirror();
    if (local && local !== '[]') { if (mirror !== local) await window.koko.saveTemplatesMirror(local); return false; }
    if (!mirror) return false;
    const parsed: unknown = JSON.parse(mirror);
    if (!Array.isArray(parsed) || parsed.length === 0) return false;
    localStorage.setItem(TEMPLATE_KEY, mirror);
    return true;
  } catch { return false; }
}

/** The saved templates as the tablet chooser shows them, plus which one is active for guests. */
const tabletPreviews = new Map<string, string>();
/** Small JPEG of the real frame with empty photo boxes, for the tablet chooser. Video templates keep the colour card. */
export const layoutThumbnail = (template: Template) => tabletPreview(template);
async function tabletPreview(template: Template): Promise<string | undefined> {
  if (template.mediaMode === 'video') return undefined;
  const key = JSON.stringify(template);
  const cached = tabletPreviews.get(key);
  if (cached) return cached;
  try {
    const full = document.createElement('canvas');
    await drawComposition(full, [], template, true);
    const scale = Math.min(1, 480 / Math.max(full.width, full.height));
    const small = document.createElement('canvas');
    small.width = Math.round(full.width * scale); small.height = Math.round(full.height * scale);
    small.getContext('2d')?.drawImage(full, 0, 0, small.width, small.height);
    const url = small.toDataURL('image/jpeg', 0.82);
    if (url.length > 600_000) return undefined;
    if (tabletPreviews.size > 100) tabletPreviews.clear();
    tabletPreviews.set(key, url);
    return url;
  } catch { return undefined; }
}
let publishRun = 0;
export function publishTabletFrames() {
  const run = ++publishRun;
  try {
    const active = localStorage.getItem(ACTIVE_TEMPLATE_KEY);
    const templates = loadTemplates();
    const base = templates.map(item => ({ id: item.id, name: item.name, count: item.count, title: item.title, background: item.background, frame: item.frame, video: item.mediaMode === 'video' }));
    // Publish the list at once (colour cards), then again with pictures when they are ready.
    void window.koko.publishTabletFrames(base, active).catch(() => undefined);
    void (async () => {
      const previews: (string | undefined)[] = [];
      for (const item of templates) previews.push(await tabletPreview(item));
      if (run !== publishRun) return;
      await window.koko.publishTabletFrames(base.map((item, index) => (previews[index] ? { ...item, preview: previews[index] } : item)), active);
    })().catch(() => undefined);
  } catch { /* The chooser just shows the last list. */ }
}
/** Guests choose the frame themselves on the booth screen (guest mode). Off unless the owner turns it on in Settings. */
export const GUEST_PICK_FRAME_KEY = 'koko.guest-pick-frame.v1';
export function guestPickFrameEnabled() { try { return localStorage.getItem(GUEST_PICK_FRAME_KEY) === 'on'; } catch { return false; } }
export function setGuestPickFrameEnabled(on: boolean) { try { if (on) localStorage.setItem(GUEST_PICK_FRAME_KEY, 'on'); else localStorage.removeItem(GUEST_PICK_FRAME_KEY); } catch { /* private storage full: stays off */ } }

/** Spare shots per round (0-2): the guest takes extra photos and chooses which ones go into the frame. */
export const GUEST_EXTRA_SHOTS_KEY = 'koko.guest-extra-shots.v1';
export function guestExtraShots(): number { try { const value = Number(localStorage.getItem(GUEST_EXTRA_SHOTS_KEY)); return value === 1 || value === 2 ? value : 0; } catch { return 0; } }
export function setGuestExtraShots(value: number) { try { if (value === 1 || value === 2) localStorage.setItem(GUEST_EXTRA_SHOTS_KEY, String(value)); else localStorage.removeItem(GUEST_EXTRA_SHOTS_KEY); } catch { /* stays 0 */ } }

/** Big touch cards of the owner's saved frames, shown above the camera in guest mode. Locked while a round runs. */
export function GuestFramePicker({ th, activeId, locked, onChoose }: { th: boolean; activeId: string | null; locked: boolean; onChoose: (template: GuestTemplate) => void }) {
  const templates = useMemo(() => loadTemplates(), []);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const item of templates) {
        const url = await tabletPreview(item);
        if (!alive) return;
        if (url) setPreviews(current => ({ ...current, [item.id]: url }));
      }
    })();
    return () => { alive = false; };
  }, [templates]);
  if (templates.length < 2) return null;
  return <section className="guest-frame-picker" aria-label={th ? 'เลือกกรอบภาพ' : 'Choose your frame'}>
    <p className="guest-frame-picker-title">{locked ? (th ? 'กำลังถ่าย… เปลี่ยนกรอบได้หลังจบรอบนี้' : 'Shooting… you can change the frame after this round') : (th ? 'แตะเลือกกรอบที่ชอบ' : 'Tap the frame you like')}</p>
    <div className="guest-frame-picker-row">{templates.map(item => {
      const on = item.id === activeId;
      return <button key={item.id} type="button" className={on ? 'on' : ''} aria-pressed={on} disabled={locked} onClick={() => { const chosen = chooseGuestTemplateById(item.id); if (chosen) { onChoose(chosen); publishTabletFrames(); } }}>
        {previews[item.id] ? <img src={previews[item.id]} alt="" /> : <span className="guest-frame-card" style={{ background: item.background, borderColor: item.frame }} />}
        <strong>{item.name}</strong>
        <small>{item.mediaMode === 'video' ? (th ? 'วิดีโอ' : 'Video') : th ? `${item.count} ภาพ` : `${item.count} photo${item.count === 1 ? '' : 's'}`}</small>
      </button>;
    })}</div>
  </section>;
}

/** A guest tapped a frame on the tablet: make it the guest template, like "use for guests" on the templates page. */
export function chooseGuestTemplateById(id: string): GuestTemplate | null {
  const template = loadTemplates().find(item => item.id === id);
  if (!template) return null;
  try { localStorage.setItem(ACTIVE_TEMPLATE_KEY, id); } catch { return null; }
  return template;
}

export function loadGuestTemplate(): GuestTemplate | null {
  try {
    const id = localStorage.getItem(ACTIVE_TEMPLATE_KEY);
    const template = loadTemplates().find(item => item.id === id);
    if (!template) return null;
    return template;
  } catch { return null; }
}

/** The sheet that goes to the printer: a 2x6 strip is printed twice side by side (a 4x6 sheet cut in half gives two strips). */
export function printableSheet(output: HTMLCanvasElement, template: Template, stripTwoUp: boolean): HTMLCanvasElement {
  if (template.size !== 'strip' || !stripTwoUp) return output;
  const printable = document.createElement('canvas');
  printable.width = output.width * 2; printable.height = output.height;
  const sheet = printable.getContext('2d');
  if (!sheet) throw new Error('Could not create the print sheet.');
  sheet.drawImage(output, 0, 0); sheet.drawImage(output, output.width, 0);
  return printable;
}

/** True when a template changes how photos look (colour filter, .cube LUT or Glam). */
export const templateHasLook = (template: Template | null | undefined) => Boolean(template && (template.filter || validGlam(template.glam)));

/**
 * Applies the template look to one whole photo (used at capture, so the single photos match the framed picture).
 * Returns the original blob when the template has no look.
 */
export async function applyTemplateLook(blob: Blob, template: Template | null | undefined): Promise<Blob> {
  if (!template || !templateHasLook(template)) return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return blob;
    context.drawImage(bitmap, 0, 0);
    await applyLookToRegion(context, 0, 0, canvas.width, canvas.height, { css: filterCss(template.filter), lut: lutForFilter(template.filter), glam: validGlam(template.glam) });
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => (value ? resolve(value) : reject(new Error('Could not encode the photo'))), 'image/jpeg', 0.93));
  } finally { bitmap.close(); }
}

/** `lookApplied`: the photos already carry the template look (applied at capture), so it is not applied a second time. */
export async function drawComposition(canvas: HTMLCanvasElement, photos: PhotoRecord[], template: Template, language: boolean, options: { lookApplied?: boolean } = {}) {
  await ensureFonts([template.fontId, ...(template.textLayers ?? []).map(layer => layer.fontId)]);
  const { width, height } = canvasSize(template.size, template.count);
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable');
  context.fillStyle = template.background;
  context.fillRect(0, 0, width, height);
  const light = isLightBackground(template.background);
  const ink = light ? '#30291f' : '#f4f0e6';
  const slots = template.slots?.length === template.count ? template.slots : defaultPhotoSlots(template.count, template.title, template.logo, template.footer, template.showDate, template.size);

  const bitmaps: ImageBitmap[] = [];
  try {
    for (const photo of photos.slice(0, template.count)) {
      const result = await window.koko.readPhoto(photo.id);
      bitmaps.push(await createImageBitmap(new Blob([Uint8Array.from(result.jpegBytes)], { type: 'image/jpeg' })));
    }
    for (const [index, slot] of slots.entries()) {
      const pixelRect = normalizedRectToPixels(slot, width, height);
      const box = { x: pixelRect.x, y: pixelRect.y, w: pixelRect.width, h: pixelRect.height };
      context.fillStyle = template.frame;
      context.fillRect(box.x - 5, box.y - 5, box.w + 10, box.h + 10);
      context.fillStyle = light ? '#ddd5c6' : '#25231e';
      context.fillRect(box.x, box.y, box.w, box.h);
      const bitmap = bitmaps[index];
      if (!bitmap) continue;
      const scale = Math.max(box.w / bitmap.width, box.h / bitmap.height);
      const cropW = box.w / scale;
      const cropH = box.h / scale;
      context.save();
      context.beginPath(); context.rect(box.x, box.y, box.w, box.h); context.clip();
      context.drawImage(bitmap, (bitmap.width - cropW) / 2, (bitmap.height - cropH) / 2, cropW, cropH, box.x, box.y, box.w, box.h);
      context.restore();
      // Imported .cube look and Glam skin smoothing work on the pixels of this window only.
      if (!options.lookApplied) {
        const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y)), w = Math.min(width - x, Math.ceil(box.w)), h = Math.min(height - y, Math.ceil(box.h));
        await applyLookToRegion(context, x, y, w, h, { css: filterCss(template.filter), lut: lutForFilter(template.filter), glam: validGlam(template.glam) });
      }
    }
  } finally { bitmaps.forEach(bitmap => bitmap.close()); }

  context.fillStyle = ink;
  context.textAlign = 'center';
  if (template.logo) {
    try {
      const logo = await createImageBitmap(await (await fetch(template.logo)).blob());
      const logoHeight = 72;
      context.drawImage(logo, (width - 180) / 2, 28, 180, logoHeight);
      logo.close();
    } catch { /* A removed or invalid logo does not prevent composing the photos. */ }
  }
  context.font = `500 52px ${fontStack(template.fontId, 'Georgia, serif')}`;
  if (template.title) context.fillText(template.title.slice(0, 60), width / 2, template.logo ? 155 : 112, width - 120);
  context.font = `600 24px ${fontStack(template.fontId, 'sans-serif')}`;
  if (template.footer) context.fillText(template.footer.slice(0, 80), width / 2, height - 105, width - 120);
  if (template.showDate) {
    context.font = '20px sans-serif';
    context.fillText(new Intl.DateTimeFormat(language ? 'th-TH' : 'en-US', { dateStyle: 'long' }).format(new Date()), width / 2, height - 65, width - 120);
  }
  if (template.overlay) {
    const overlay = await createImageBitmap(await (await fetch(template.overlay)).blob());
    try { context.drawImage(overlay, 0, 0, width, height); }
    finally { overlay.close(); }
  }
  const imageLayers = await loadImageLayers(template.imageLayers);
  try { drawImageLayers(context, imageLayers, width, height); }
  finally { imageLayers.forEach(layer => layer.bitmap.close()); }
  drawTextLayers(context, template.textLayers, width, height, fontStack);
}

type TemplatePanel = 'basic' | 'look' | 'layers' | 'video' | 'print';
export function TemplatesPage({ photos, th, onMessage, printEnabled = false, onUseTemplate }: { photos: PhotoRecord[]; th: boolean; onMessage: (message: string) => void; printEnabled?: boolean; onUseTemplate?: (template: GuestTemplate | null) => void }) {
  const [template, setTemplate] = useState<Template>(makeTemplate);
  const [panel, setPanel] = useState<TemplatePanel>(printEnabled ? 'print' : 'basic');
  // The video tab exists only for video templates; the print tab only where printing is allowed.
  const shownPanel: TemplatePanel = (panel === 'video' && template.mediaMode !== 'video') || (panel === 'print' && !printEnabled) ? 'basic' : panel;
  const [saved, setSaved] = useState<Template[]>(loadTemplates);
  const [activeTemplateId, setActiveTemplateId] = useState(() => { try { return localStorage.getItem(ACTIVE_TEMPLATE_KEY) ?? ''; } catch { return ''; } });
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [printers, setPrinters] = useState<PrintPrinter[]>([]);
  const [printJobs, setPrintJobs] = useState<PrintJobRecord[]>([]);
  const [printerName, setPrinterName] = useState('');
  const [paper, setPaper] = useState<PrintOptionsSnapshot['paper']>('A4');
  const [landscape, setLandscape] = useState(false);
  const [stripTwoUp, setStripTwoUp] = useState(true);
  const [sheetPreview, setSheetPreview] = useState<string | null>(null);
  const [copies, setCopies] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const slotEditorRef = useRef<HTMLDivElement>(null);
  const videoFrameEditorRef = useRef<HTMLDivElement>(null);
  const videoImageEditorRef = useRef<HTMLDivElement>(null);
  const archiveInputRef = useRef<HTMLInputElement>(null);
  const slotDragRef = useRef<{ index: number; kind: 'photo' | 'video' | 'photo-image' | 'video-image'; mode: 'move' | 'resize'; startX: number; startY: number; startSlot: PhotoSlot } | null>(null);
  const photoSlots = useMemo(() => template.slots?.length === template.count ? template.slots : defaultPhotoSlots(template.count, template.title, template.logo, template.footer, template.showDate, template.size), [template]);
  const { width: canvasWidth, height: canvasHeight } = canvasSize(template.size, template.count);
  const videoFrameRect = template.videoFrame ?? { x: 0, y: 0, width: 100, height: 100 };
  const available = useMemo(() => photos.filter(photo => selected.includes(photo.id)), [photos, selected]);
  const complete = available.length === template.count;

  useEffect(() => {
    if (!printEnabled) return;
    const refresh = () => { void Promise.all([window.koko.listPrintPrinters(), window.koko.listPrintJobs()]).then(([devices, jobs]) => { setPrinters(devices); setPrintJobs(jobs.slice(0, 8)); }).catch(error => onMessage(error instanceof Error ? error.message : 'Could not read print status.')); };
    refresh();
    const timer = window.setInterval(refresh, 2500);
    return () => window.clearInterval(timer);
  }, [printEnabled]);

  useEffect(() => {
    let current = true;
    if (!complete || !canvasRef.current) { setPreviewError(''); return; }
    const preview = document.createElement('canvas');
    void drawComposition(preview, available, template, th).then(() => {
      if (!current || !canvasRef.current) return;
      const target = canvasRef.current;
      target.width = preview.width;
      target.height = preview.height;
      const context = target.getContext('2d');
      if (context) context.drawImage(preview, 0, 0);
      setPreviewError('');
    }).catch(error => {
      if (current) setPreviewError(error instanceof Error ? error.message : 'Could not render this template');
    });
    return () => { current = false; };
  }, [available, complete, template, th]);

  const [luts, setLuts] = useState(listLuts);
  function update<K extends keyof Template>(key: K, value: Template[K]) {
    setTemplate(current => ({ ...current, [key]: value }));
  }
  function updateSlot(index: number, slot: PhotoSlot) {
    setTemplate(current => {
      const currentSlots = current.slots?.length === current.count ? current.slots : defaultPhotoSlots(current.count, current.title, current.logo, current.footer, current.showDate, current.size);
      const nextSlots = currentSlots.slice(); nextSlots[index] = slot;
      return { ...current, slots: nextSlots };
    });
  }
  function startSlotDrag(event: React.PointerEvent<HTMLElement>, index: number, mode: 'move' | 'resize', kind: 'photo' | 'video' | 'photo-image' | 'video-image' = 'photo') {
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const imageLayer = kind === 'photo-image' ? template.imageLayers?.[index] : kind === 'video-image' ? template.videoImageLayers?.[index] : undefined;
    const startSlot = imageLayer ?? (kind === 'photo' ? photoSlots[index] : template.videoFrame ?? { x: 0, y: 0, width: 100, height: 100 });
    slotDragRef.current = { index, kind, mode, startX: event.clientX, startY: event.clientY, startSlot };
  }
  function moveSlotDrag(event: React.PointerEvent<HTMLDivElement>) {
    const drag = slotDragRef.current;
    const editor = drag?.kind === 'video' ? videoFrameEditorRef.current : drag?.kind === 'video-image' ? videoImageEditorRef.current : slotEditorRef.current;
    const bounds = editor?.getBoundingClientRect();
    if (!drag || !bounds || !bounds.width || !bounds.height) return;
    const dx = (event.clientX - drag.startX) / bounds.width * 100;
    const dy = (event.clientY - drag.startY) / bounds.height * 100;
    const next = drag.mode === 'move' ? movePhotoSlot(drag.startSlot, dx, dy) : resizePhotoSlot(drag.startSlot, dx, dy);
    if (drag.kind === 'photo') updateSlot(drag.index, next);
    else if (drag.kind === 'video') update('videoFrame', next);
    else updateImageLayer(drag.kind, drag.index, next);
  }
  function finishSlotDrag() { slotDragRef.current = null; }
  function updateImageLayer(kind: 'photo-image' | 'video-image', index: number, rect: PhotoSlot) {
    const key = kind === 'photo-image' ? 'imageLayers' : 'videoImageLayers';
    setTemplate(current => {
      const layers = (current[key] ?? []).slice();
      if (!layers[index]) return current;
      layers[index] = { ...layers[index], ...rect };
      return { ...current, [key]: layers };
    });
  }
  function uploadSticker(file: File | undefined, kind: 'photo-image' | 'video-image') {
    if (!file) return;
    const key = kind === 'photo-image' ? 'imageLayers' : 'videoImageLayers';
    if (file.type !== 'image/png' || file.size > MAX_STICKER_BYTES) { onMessage(th ? 'สติกเกอร์ต้องเป็น PNG ขนาดไม่เกิน 100 KB' : 'Choose a PNG sticker no larger than 100 KB.'); return; }
    if ((template[key]?.length ?? 0) >= MAX_STICKER_LAYERS) { onMessage(th ? 'เพิ่มสติกเกอร์ได้สูงสุด 4 ชิ้นต่อรูปแบบ' : 'Each format supports up to 4 stickers.'); return; }
    void createImageBitmap(file).then(bitmap => {
      const valid = bitmap.width >= 32 && bitmap.height >= 32 && bitmap.width <= 4096 && bitmap.height <= 4096;
      bitmap.close();
      if (!valid) { onMessage(th ? 'ขนาดสติกเกอร์ต้องอยู่ระหว่าง 32 ถึง 4096 พิกเซล' : 'Sticker dimensions must be between 32 and 4096 pixels.'); return; }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') return;
        setTemplate(current => {
          const layers = (current[key] ?? []).slice();
          if (layers.length >= MAX_STICKER_LAYERS) return current;
          layers.push({ id: crypto.randomUUID(), src: reader.result as string, x: 35, y: 35, width: 30, height: 30 });
          return { ...current, [key]: layers };
        });
      };
      reader.onerror = () => onMessage(th ? 'อ่านไฟล์สติกเกอร์ไม่ได้' : 'Could not read the sticker file.');
      reader.readAsDataURL(file);
    }).catch(() => onMessage(th ? 'เปิดไฟล์ PNG ไม่ได้' : 'Could not open this PNG file.'));
  }
  function resetPhotoSlots() { update('slots', undefined); }
  function togglePhoto(id: string) {
    setSelected(current => current.includes(id)
      ? current.filter(item => item !== id)
      : current.length < template.count ? [...current, id] : current);
  }
  function persist(next: Template[]) {
    const serialized = JSON.stringify(next);
    if (serialized.length > 4_000_000) {
      onMessage(th ? 'เทมเพลตรวมใหญ่เกินไป กรุณาลดขนาดไฟล์กรอบหรือลบเทมเพลตที่ไม่ใช้' : 'Templates use too much local storage. Reduce frame image sizes or remove unused templates.');
      return false;
    }
    try { localStorage.setItem(TEMPLATE_KEY, serialized); setSaved(next); void window.koko.saveTemplatesMirror(serialized).catch(() => undefined); publishTabletFrames(); return true; }
    catch { onMessage(th ? 'บันทึกเทมเพลตไม่สำเร็จ พื้นที่จัดเก็บในเครื่องอาจเต็ม' : 'Could not save template. Local app storage may be full.'); return false; }
  }
  async function exportTemplates() {
    try {
      const usedIds = new Set<string>();
      for (const item of saved) for (const id of [item.fontId, ...(item.textLayers ?? []).map(layer => layer.fontId), ...(item.videoTextLayers ?? []).map(layer => layer.fontId)]) if (id) usedIds.add(id);
      const archiveFonts: ArchiveFont[] = [];
      for (const id of usedIds) {
        try { const { record, bytes } = await window.koko.readFont(id); archiveFonts.push({ id, name: record.name, data: bytesToBase64(bytes) }); } catch { /* A template keeps working without its font; the font is simply not packed. */ }
      }
      const blob = new Blob([exportTemplateArchive(saved, archiveFonts)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = 'koko-templates.json'; anchor.click();
      URL.revokeObjectURL(url);
      onMessage(th ? `ส่งออกเทมเพลตแล้ว${archiveFonts.length ? ` (รวมฟอนต์ ${archiveFonts.length} ไฟล์)` : ''}` : `Templates exported${archiveFonts.length ? ` with ${archiveFonts.length} font${archiveFonts.length === 1 ? '' : 's'}` : ''}.`);
    } catch (error) { onMessage(error instanceof Error ? error.message : 'Could not export templates.'); }
  }
  async function importTemplates(file?: File) {
    if (!file) return;
    if (file.size > 16_000_000) { onMessage(th ? 'ไฟล์เทมเพลตมีขนาดเกิน 16 MB' : 'Template archive exceeds 16 MB.'); return; }
    try {
      const { templates: imported, fonts: packedFonts } = parseTemplateArchiveWithFonts(await file.text());
      let fontsAdded = 0;
      for (const packed of packedFonts) {
        const record = await addFontFromBytes(`${packed.name}.ttf`, base64ToBytes(packed.data));
        if (record && record.id === packed.id) fontsAdded++;
      }
      const next = mergeTemplateArchive(saved, imported);
      if (next.length > 100) { onMessage(th ? 'มีเทมเพลตเกิน 100 รายการ กรุณาลบรายการที่ไม่ใช้ก่อน' : 'You can save up to 100 templates. Remove unused templates first.'); return; }
      if (persist(next)) {
        const active = next.find(item => item.id === activeTemplateId);
        if (active) onUseTemplate?.(active);
        const fontNote = fontsAdded ? (th ? ` และฟอนต์ ${fontsAdded} ไฟล์` : ` and ${fontsAdded} font${fontsAdded === 1 ? '' : 's'}`) : '';
        onMessage(th ? `นำเข้าเทมเพลต ${imported.length} รายการ${fontNote}แล้ว` : `Imported ${imported.length} template${imported.length === 1 ? '' : 's'}${fontNote}.`);
      }
    } catch (error) { onMessage(error instanceof Error ? error.message : 'Could not import templates.'); }
  }
  /** asNew: keep the one being edited and add a copy under a new id (presets reuse the current id, so plain save overwrote it). */
  function saveTemplate(asNew = false) {
    const name = template.name.trim();
    if (!name) { onMessage(th ? 'กรุณาตั้งชื่อเทมเพลต' : 'Enter a name for this template.'); return; }
    const entry = { ...template, id: asNew || !template.id ? crypto.randomUUID() : template.id, name, updatedAt: new Date().toISOString() };
    const next = [...saved.filter(item => item.id !== entry.id), entry];
    if (persist(next)) { setTemplate(entry); onMessage(th ? 'บันทึกเทมเพลตแล้ว' : 'Template saved.'); }
  }
  function loadTemplate(id: string) {
    const entry = saved.find(item => item.id === id);
    if (!entry) return;
    setTemplate(entry); setSelected([]);
  }
  function removeTemplate(id: string) {
    persist(saved.filter(item => item.id !== id));
    if (activeTemplateId === id) { try { localStorage.removeItem(ACTIVE_TEMPLATE_KEY); } catch { /* Saved templates remain usable if app storage is unavailable. */ } setActiveTemplateId(''); onUseTemplate?.(null); }
    if (template.id === id) setTemplate(makeTemplate());
  }
  function toggleStar(item: Template) {
    persist(saved.map(entry => entry.id === item.id ? { ...entry, starred: !entry.starred } : entry));
    if (template.id === item.id) setTemplate(current => ({ ...current, starred: !item.starred }));
  }
  function duplicateLayout(item: Template) {
    const entry: Template = { ...item, id: crypto.randomUUID(), name: copyName(item.name, saved.map(other => other.name), th), starred: false, usedAt: undefined, updatedAt: new Date().toISOString() };
    if (persist([...saved, entry])) { setTemplate(entry); setSelected([]); onMessage(th ? `ทำสำเนาเป็น “${entry.name}” แล้ว` : `Copied as “${entry.name}”.`); }
  }
  function addFromPreset(presetId: string) {
    const preset = TEMPLATE_PRESETS.find(item => item.id === presetId);
    if (!preset) return;
    const entry: Template = { ...applyTemplatePreset(makeTemplate(), preset, th ? 'th' : 'en'), id: crypto.randomUUID(), category: presetCategory(preset.id), updatedAt: new Date().toISOString() };
    if (persist([...saved, entry])) { setTemplate(entry); setSelected([]); onMessage(th ? `เพิ่ม “${entry.name}” ในคลังแล้ว` : `Added “${entry.name}” to the library.`); }
  }
  /** One sheet of the layout with empty photo boxes, through the current printer settings, to check paper and cut lines. */
  async function testPrint(item: Template) {
    try {
      const output = document.createElement('canvas');
      await drawComposition(output, [], item, th);
      const sheet = printableSheet(output, item, stripTwoUp);
      const blob = await new Promise<Blob>((resolve, reject) => sheet.toBlob(value => value ? resolve(value) : reject(new Error('Could not create the test sheet.')), 'image/png'));
      const job = await window.koko.submitPrintImage(new Uint8Array(await blob.arrayBuffer()), { printerName, paper, landscape, copies: 1 });
      setPrintJobs(current => [job, ...current].slice(0, 8));
      onMessage(th ? `ส่งพิมพ์ทดสอบ “${item.name}” แล้ว` : `Test print of “${item.name}” sent.`);
    } catch (error) { onMessage(error instanceof Error ? error.message : (th ? 'พิมพ์ทดสอบไม่สำเร็จ' : 'Test print failed.')); }
  }
  function useForGuest(item: Template) {
    try {
      persist(saved.map(entry => entry.id === item.id ? { ...entry, usedAt: new Date().toISOString() } : entry));
      localStorage.setItem(ACTIVE_TEMPLATE_KEY, item.id);
      setActiveTemplateId(item.id);
      onUseTemplate?.(item);
      publishTabletFrames();
      onMessage(th ? `ตั้ง “${item.name}” สำหรับรอบถ่ายแล้ว` : `“${item.name}” is set for guest sessions.`);
    } catch { onMessage(th ? 'บันทึกเทมเพลตสำหรับรอบถ่ายไม่สำเร็จ' : 'Could not set the guest template.'); }
  }
  async function uploadLogo(file?: File) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      onMessage(th ? 'เลือกไฟล์รูปภาพที่มีขนาดไม่เกิน 2 MB' : 'Choose an image file no larger than 2 MB.'); return;
    }
    const reader = new FileReader();
    reader.onload = () => { if (typeof reader.result === 'string') update('logo', reader.result); };
    reader.onerror = () => onMessage(th ? 'อ่านไฟล์โลโก้ไม่ได้' : 'Could not read the logo file.');
    reader.readAsDataURL(file);
  }
  /** newLayoutName: add the design as a new layout in the library (Add layout > Import) instead of changing the open one. */
  async function uploadDesign(file?: File, newLayoutName?: string): Promise<boolean | undefined> {
    if (!file) return;
    if (file.type !== 'image/png' || file.size > 8_000_000) {
      onMessage(th ? 'เลือกไฟล์ PNG ที่เจาะช่องใส่รูปให้โปร่งใส ขนาดไม่เกิน 8 MB' : 'Choose a PNG design with transparent photo windows, up to 8 MB.'); return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const scale = Math.min(1, 400 / Math.max(bitmap.width, bitmap.height));
        const probe = document.createElement('canvas');
        probe.width = Math.max(8, Math.round(bitmap.width * scale)); probe.height = Math.max(8, Math.round(bitmap.height * scale));
        const probeContext = probe.getContext('2d', { willReadFrequently: true });
        if (!probeContext) throw new Error('canvas unavailable');
        probeContext.drawImage(bitmap, 0, 0, probe.width, probe.height);
        const openings = detectOpenings(probeContext.getImageData(0, 0, probe.width, probe.height));
        if (!openings.length) {
          onMessage(th ? 'ไม่พบช่องใส่รูปในไฟล์นี้ ให้เจาะช่องรูปเป็นพื้นหลังโปร่งใสในโปรแกรมออกแบบ (Canva: ส่งออกเป็น PNG พื้นหลังโปร่งใส) แล้วลองใหม่' : 'No transparent photo windows were found. Cut the photo areas out as transparent in your design tool (in Canva, export as PNG with a transparent background) and try again.'); return;
        }
        if (!(SUPPORTED_OPENING_COUNTS as readonly number[]).includes(openings.length)) {
          onMessage(th ? `พบช่องใส่รูป ${openings.length} ช่อง แต่เทมเพลตรองรับ 1, 2, 3 หรือ 4 ช่อง` : `Found ${openings.length} photo windows, but templates support 1 to 4.`); return;
        }
        const count = openings.length as TemplateCount;
        const designSize = bestSizeFor(bitmap.width, bitmap.height, count);
        if (!designSize) {
          const fitting = TEMPLATE_SIZES.filter(item => item.id !== 'classic' && item.counts.includes(count)).map(item => `${item.ratio} (${th ? item.th : item.en})`).join(', ');
          onMessage(th ? `สัดส่วนไฟล์ ${bitmap.width} × ${bitmap.height} ไม่ตรงกับขนาดใดที่รองรับสำหรับ ${count} ช่อง ใช้สัดส่วนเหล่านี้: ${fitting}` : `A ${bitmap.width} × ${bitmap.height} design does not match a size that offers ${count} photo${count === 1 ? '' : 's'}. Use one of: ${fitting}.`); return;
        }
        const target = canvasSize(designSize, count);
        const canvas = document.createElement('canvas');
        canvas.width = target.width; canvas.height = target.height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('canvas unavailable');
        context.drawImage(bitmap, 0, 0, target.width, target.height);
        let blob: Blob | null = null; let reduced = false;
        for (const levels of [0, 64, 32, 16]) {
          if (levels) { const pixels = context.getImageData(0, 0, target.width, target.height); posterize(pixels, levels); context.putImageData(pixels, 0, 0); reduced = true; }
          blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
          if (blob && blob.size <= 500 * 1024) break;
        }
        if (!blob || blob.size > 500 * 1024) {
          onMessage(th ? 'ไฟล์ดีไซน์ละเอียดเกินไปจนบีบให้ต่ำกว่า 500 KB ไม่ได้ ลองลดรายละเอียดหรือจำนวนสีของภาพ' : 'This design is too detailed to fit in 500 KB. Simplify the artwork or reduce its colours.'); return;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('read')); reader.onerror = () => reject(new Error('read')); reader.readAsDataURL(blob as Blob); });
        if (newLayoutName) {
          const entry: Template = { ...makeTemplate(), id: crypto.randomUUID(), name: newLayoutName, count, size: designSize, overlay: dataUrl, slots: openings, title: '', footer: '', showDate: false, category: 'general', updatedAt: new Date().toISOString() };
          if (!persist([...saved, entry])) return false;
          setTemplate(entry);
        } else setTemplate(current => ({ ...current, count, size: designSize, overlay: dataUrl, slots: openings }));
        setSelected([]);
        onMessage(th ? `นำเข้าดีไซน์แล้ว ขนาด ${sizeInfo(designSize).th} พบช่องใส่รูป ${count} ช่อง${reduced ? ' (ลดจำนวนสีเพื่อให้ไฟล์เล็กลง)' : ''} ตรวจตำแหน่งช่องรูปด้านล่างได้` : `Design imported as ${sizeInfo(designSize).en}: ${count} photo window${count === 1 ? '' : 's'} found${reduced ? ' (colours reduced to fit the size limit)' : ''}. You can fine-tune the openings below.`);
        return true;
      } finally { bitmap.close(); }
    } catch { onMessage(th ? 'ไฟล์ PNG นี้เปิดไม่ได้' : 'This PNG could not be opened.'); }
  }
  async function uploadFrame(file?: File) {
    if (!file) return;
    if (file.type !== 'image/png' || file.size > 500 * 1024) {
      onMessage(th ? 'เลือกกรอบ PNG พื้นหลังโปร่งใส ขนาดไม่เกิน 500 KB' : 'Choose a transparent PNG frame no larger than 500 KB.'); return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const expected = canvasSize(template.size, template.count);
      const validSize = bitmap.width === expected.width && bitmap.height === expected.height;
      bitmap.close();
      if (!validSize) {
        onMessage(th ? `ขนาดกรอบต้องเป็น ${expected.width} × ${expected.height} พิกเซล ให้ตรงกับขนาดปัจจุบัน` : `Frame must be ${expected.width} × ${expected.height} pixels for the selected size.`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => { if (typeof reader.result === 'string') update('overlay', reader.result); };
      reader.onerror = () => onMessage(th ? 'อ่านไฟล์กรอบไม่ได้' : 'Could not read the frame image.');
      reader.readAsDataURL(file);
    } catch { onMessage(th ? 'ไฟล์กรอบ PNG นี้เปิดไม่ได้' : 'This PNG frame could not be opened.'); }
  }
  /** Background for the green screen: any JPEG/PNG, shrunk to at most 1600 px so the template stays small. */
  async function uploadGreenBackground(file?: File) {
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 8 * 1024 * 1024) { onMessage(th ? 'ใช้ไฟล์ JPEG หรือ PNG ขนาดไม่เกิน 8 MB' : 'Use a JPEG or PNG up to 8 MB.'); return; }
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      if (!validGreenScreen({ background: dataUrl, tolerance: DEFAULT_GREEN_TOLERANCE })) { onMessage(th ? 'ภาพฉากหลังใหญ่เกินไป ลองใช้ภาพที่เล็กลง' : 'That background is too large. Try a smaller picture.'); return; }
      setTemplate(current => ({ ...current, greenScreen: { background: dataUrl, tolerance: current.greenScreen?.tolerance ?? DEFAULT_GREEN_TOLERANCE } }));
    } catch { onMessage(th ? 'เปิดภาพฉากหลังนี้ไม่ได้' : 'This background picture could not be opened.'); }
  }
  async function uploadVideoFrame(file?: File) {
    if (!file) return;
    if (file.type !== 'image/png' || file.size > 500 * 1024) {
      onMessage(th ? 'เลือกกรอบวิดีโอ PNG พื้นหลังโปร่งใส ขนาดไม่เกิน 500 KB' : 'Choose a transparent PNG video frame no larger than 500 KB.'); return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const ratio = bitmap.width / bitmap.height;
      const validSize = bitmap.width >= 320 && bitmap.height >= 320 && bitmap.width <= 8192 && bitmap.height <= 8192 && ratio >= 0.2 && ratio <= 5;
      bitmap.close();
      if (!validSize) { onMessage(th ? 'กรอบวิดีโอต้องมีด้านสั้นอย่างน้อย 320 พิกเซล และสัดส่วนแนวนอนหรือแนวตั้งที่รองรับ' : 'Video frame must be at least 320 pixels on its shorter side and use a supported landscape or portrait ratio.'); return; }
      const reader = new FileReader();
      const aspect = bitmap.width / bitmap.height;
      reader.onload = () => { if (typeof reader.result === 'string') setTemplate(current => ({ ...current, videoOverlay: reader.result as string, videoFrame: { x: 0, y: 0, width: 100, height: 100 }, videoAspect: aspect })); };
      reader.onerror = () => onMessage(th ? 'อ่านไฟล์กรอบวิดีโอไม่ได้' : 'Could not read the video frame file.');
      reader.readAsDataURL(file);
    } catch { onMessage(th ? 'เปิดไฟล์กรอบวิดีโอนี้ไม่ได้' : 'This video frame PNG could not be opened.'); }
  }
  async function exportImage() {
    if (!complete || busy) return;
    setBusy(true);
    try {
      const output = document.createElement('canvas');
      await drawComposition(output, available, template, th);
      const blob = await new Promise<Blob>((resolve, reject) => output.toBlob(value => value ? resolve(value) : reject(new Error('Could not create image file')), 'image/png'));
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${(template.name || 'koko-photo-strip').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 80)}.png`;
      document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      onMessage(th ? 'ส่งออกภาพประกอบแล้ว' : 'Composed image exported.');
    } catch (error) { onMessage(error instanceof Error ? error.message : 'Could not export this image.'); }
    finally { setBusy(false); }
  }
  async function buildPrintable() {
    const output = document.createElement('canvas');
    await drawComposition(output, available, template, th);
    return printableSheet(output, template, stripTwoUp);
  }
  async function previewSheet() {
    if (!complete || busy) return;
    setBusy(true);
    try { setSheetPreview((await buildPrintable()).toDataURL('image/png')); }
    catch (error) { onMessage(error instanceof Error ? error.message : 'Could not create the preview.'); }
    finally { setBusy(false); }
  }
  async function printImage() {
    if (!complete || busy) return;
    setBusy(true);
    try {
      const printable = await buildPrintable();
      const blob = await new Promise<Blob>((resolve, reject) => printable.toBlob(value => value ? resolve(value) : reject(new Error('Could not create print image.')), 'image/png'));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const job = await window.koko.submitPrintImage(bytes, { printerName, paper, landscape, copies });
      setPrintJobs(current => [job, ...current].slice(0, 8));
      onMessage(th ? `เพิ่มงานพิมพ์แล้ว (${job.id.slice(0, 8)})` : `Print job queued (${job.id.slice(0, 8)}).`);
    } catch (error) { onMessage(error instanceof Error ? error.message : 'Could not open the print dialog.'); }
    finally { setBusy(false); }
  }

  return <>
    
    <h1>{printEnabled ? (th ? 'จัดภาพและพิมพ์' : 'Compose and print') : (th ? 'ออกแบบเทมเพลตภาพ' : 'Photo templates')}</h1>
    <p className="lead">{th ? 'เลือกภาพจากคลัง จัดวาง และส่งออกเป็นภาพ PNG ได้ทันที' : 'Choose photos from your library, arrange them, and export a finished PNG.'}{printEnabled ? (th ? ' หรือเปิดกล่องพิมพ์ของระบบ' : ' or open your system print dialog.') : ''}</p>
    <div className="template-studio">
      <aside className="template-library">
        <LayoutLibrary th={th} items={saved} editingId={template.id} activeId={activeTemplateId} printEnabled={printEnabled}
          onEdit={item => loadTemplate(item.id)} onUse={useForGuest} onStar={toggleStar} onDuplicate={duplicateLayout} onTestPrint={item => void testPrint(item)}
          onDelete={item => { if (window.confirm(th ? `ลบเลย์เอาต์ “${item.name}” ใช่ไหม` : `Delete “${item.name}”?`)) removeTemplate(item.id); }}
          onAddPreset={addFromPreset} onImportPng={file => uploadDesign(file, nameFromFile(file.name, th ? 'กรอบใหม่' : 'New frame'))} onImportArchive={file => void importTemplates(file)} onExport={() => void exportTemplates()} />
        <FontLibrary th={th} onMessage={onMessage} />
      </aside>
      <section className="template-workspace">
        <div className="template-preview template-print-area"><canvas ref={canvasRef} aria-label={th ? 'ตัวอย่างภาพประกอบ' : 'Composed image preview'} />{!complete && <div className="template-preview-empty">{th ? `เลือกภาพ ${template.count} ภาพเพื่อดูตัวอย่าง` : `Select ${template.count} photo${template.count > 1 ? 's' : ''} to preview`}</div>}</div>
        <section className="photo-slot-designer">
          <div className="template-photo-heading"><strong>{th ? 'จัดตำแหน่งช่องภาพ' : 'Position photo openings'}</strong><button type="button" className="text-link" onClick={resetPhotoSlots}>{th ? 'คืนค่าเลย์เอาต์' : 'Reset layout'}</button></div>
          <p className="muted">{th ? 'ลากกรอบเพื่อย้าย ลากมุมล่างขวาเพื่อปรับขนาด หรือใช้แถบเลื่อนปรับละเอียด' : 'Drag a box to move it, drag its lower right corner to resize, or use the sliders for precise placement.'}</p>
          <div ref={slotEditorRef} className="photo-slot-editor" style={{ aspectRatio: `${canvasWidth} / ${canvasHeight}`, background: template.background }} onPointerMove={moveSlotDrag} onPointerUp={finishSlotDrag} onPointerCancel={finishSlotDrag}>
            {photoSlots.map((slot, index) => <div key={index} className="photo-slot-box" role="group" aria-label={`${th ? 'ช่องภาพ' : 'Photo opening'} ${index + 1}`} style={{ left: `${slot.x}%`, top: `${slot.y}%`, width: `${slot.width}%`, height: `${slot.height}%`, borderColor: template.frame }} onPointerDown={event => startSlotDrag(event, index, 'move')}>
              <span>{index + 1}</span><button type="button" aria-label={`${th ? 'ปรับขนาดช่องภาพ' : 'Resize photo opening'} ${index + 1}`} onPointerDown={event => startSlotDrag(event, index, 'resize')} onClick={event => event.stopPropagation()} />
            </div>)}
            {template.overlay && <img className="photo-slot-overlay" src={template.overlay} alt="" draggable={false} />}
            {(template.imageLayers ?? []).map((layer, index) => <div key={layer.id} className="sticker-placement" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.width}%`, height: `${layer.height}%` }} onPointerDown={event => startSlotDrag(event, index, 'move', 'photo-image')}><img src={layer.src} alt="" draggable={false} /><button type="button" aria-label={`${th ? 'ปรับขนาดสติกเกอร์' : 'Resize sticker'} ${index + 1}`} onPointerDown={event => startSlotDrag(event, index, 'resize', 'photo-image')} onClick={event => event.stopPropagation()} /></div>)}
            {(template.textLayers ?? []).map(layer => <span key={layer.id} className="template-text-preview-layer" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.width}%`, color: layer.color, fontFamily: fontStack(layer.fontId), fontSize: `${layer.fontSize * canvasHeight / canvasWidth}cqw`, textAlign: layer.align }}>{layer.text}</span>)}
          </div>
          <div className="photo-slot-control-list">{photoSlots.map((slot, index) => <fieldset className="photo-slot-controls" key={index}><legend>{th ? `ช่องภาพ ${index + 1}` : `Photo ${index + 1}`}</legend>
            <label>X <input type="range" min="0" max={Math.max(0, 100 - slot.width)} step="0.5" value={slot.x} onChange={event => updateSlot(index, { ...slot, x: Number(event.target.value) })} /><output>{slot.x.toFixed(1)}%</output></label>
            <label>Y <input type="range" min="0" max={Math.max(0, 100 - slot.height)} step="0.5" value={slot.y} onChange={event => updateSlot(index, { ...slot, y: Number(event.target.value) })} /><output>{slot.y.toFixed(1)}%</output></label>
            <label>{th ? 'กว้าง' : 'Width'} <input type="range" min="8" max={Math.max(8, 100 - slot.x)} step="0.5" value={slot.width} onChange={event => updateSlot(index, { ...slot, width: Number(event.target.value) })} /><output>{slot.width.toFixed(1)}%</output></label>
            <label>{th ? 'สูง' : 'Height'} <input type="range" min="6" max={Math.max(6, 100 - slot.y)} step="0.5" value={slot.height} onChange={event => updateSlot(index, { ...slot, height: Number(event.target.value) })} /><output>{slot.height.toFixed(1)}%</output></label>
          </fieldset>)}</div>
        </section>
        {previewError && <p className="template-error" role="alert">{previewError}</p>}
        <div className="template-photo-heading"><strong>{th ? 'เลือกภาพจากคลัง' : 'Choose library photos'}</strong><span>{selected.length}/{template.count}</span></div>
        {!photos.length ? <div className="template-no-photos">{th ? 'ยังไม่มีภาพในคลัง ไปที่หน้าทดสอบกล้อง เพื่อบันทึกภาพก่อน' : 'Your library is empty. Save photos to the library before making a template.'}</div> : <div className="template-photo-grid">{photos.map(photo => <button type="button" key={photo.id} className={`template-photo ${selected.includes(photo.id) ? 'selected' : ''}`} onClick={() => togglePhoto(photo.id)} aria-pressed={selected.includes(photo.id)} aria-label={`${th ? 'เลือกภาพ' : 'Select photo'} ${new Date(photo.savedAt).toLocaleDateString()}`}><PhotoImage photo={photo} /><span>{selected.includes(photo.id) ? selected.indexOf(photo.id) + 1 : '+'}</span></button>)}</div>}
      </section>
      <section className="template-controls">
        <div className="template-tabs" role="tablist" aria-label={th ? 'ส่วนของเทมเพลต' : 'Template settings'}>{([['basic', th ? 'พื้นฐาน' : 'Basics'], ['look', th ? 'สีและลุค' : 'Colour & look'], ['layers', th ? 'กรอบและเลเยอร์' : 'Frame & layers'], ...(template.mediaMode === 'video' ? [['video', th ? 'วิดีโอ' : 'Video']] : []), ...(printEnabled ? [['print', th ? 'พิมพ์' : 'Print']] : [])] as [TemplatePanel, string][]).map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={shownPanel === id} className={shownPanel === id ? 'selected' : ''} onClick={() => setPanel(id)}>{label}</button>)}</div>
        <div className="template-panel" role="tabpanel">
        {shownPanel === 'basic' && <>
        <label className="template-field">{th ? 'ชื่อเทมเพลต' : 'Template name'}<input value={template.name} maxLength={60} onChange={event => update('name', event.target.value)} placeholder={th ? 'เช่น งานวันเกิด' : 'e.g. Birthday'} /></label>
        <label className="template-field">{th ? 'หมวดในคลัง' : 'Library category'}<select value={categoryOf(template)} onChange={event => setTemplate(current => ({ ...current, category: event.target.value }))}>{LAYOUT_CATEGORIES.map(item => <option key={item.id} value={item.id}>{th ? item.th : item.en}</option>)}</select></label>
        <div className="template-field"><span>{th ? 'ชนิดสื่อในโหมดแขก' : 'Guest captures'}</span><div className="template-options" role="group" aria-label={th ? 'ชนิดสื่อในโหมดแขก' : 'Guest captures'}>{(['photo', 'video'] as const).map(mode => <button type="button" key={mode} className={(template.mediaMode ?? 'photo') === mode ? 'selected' : ''} aria-pressed={(template.mediaMode ?? 'photo') === mode} onClick={() => setTemplate(current => ({ ...current, mediaMode: mode === 'video' ? 'video' : undefined }))}>{mode === 'photo' ? (th ? 'ภาพถ่าย' : 'Photos') : (th ? 'วิดีโอ' : 'Video clip')}</button>)}</div></div>
        {template.mediaMode === 'video' && <div className="template-field"><span>{th ? 'รูปแบบคลิป' : 'Clip format'}</span><div className="template-options" role="group" aria-label={th ? 'รูปแบบคลิป' : 'Clip format'}>{([[undefined, th ? 'วิดีโอ' : 'Video'], ['boomerang', 'Boomerang'], ['gif', 'GIF']] as const).map(([format, label]) => <button type="button" key={label} className={template.videoFormat === format ? 'selected' : ''} aria-pressed={template.videoFormat === format} onClick={() => setTemplate(current => ({ ...current, videoFormat: format }))}>{label}</button>)}</div>{template.videoFormat && <small className="muted">{template.videoFormat === 'boomerang' ? (th ? 'ถ่ายสั้น ๆ แล้วเล่นไปข้างหน้าและย้อนกลับวนซ้ำ เป็นไฟล์ GIF ส่งต่อได้ทุกแอป (ไม่มีเสียง)' : 'A short burst played forward then back in a loop, saved as a GIF that works in every app (no sound).') : (th ? 'ถ่ายคลิปสั้น 3 วินาทีเป็นไฟล์ GIF วนซ้ำ ส่งต่อได้ทุกแอป (ไม่มีเสียง)' : 'A 3 second clip saved as a looping GIF that works in every app (no sound).')}</small>}</div>}
        {template.mediaMode === 'video' && !template.videoFormat && <div className="template-field"><span>{th ? 'ความยาวคลิปของแขก' : 'Guest clip length'}</span><div className="template-options" role="group" aria-label={th ? 'ความยาวคลิปของแขก' : 'Guest clip length'}>{[5, 10, 15, 20].map(value => <button type="button" key={value} className={(template.videoSeconds ?? 10) === value ? 'selected' : ''} aria-pressed={(template.videoSeconds ?? 10) === value} onClick={() => setTemplate(current => ({ ...current, videoSeconds: value === 10 ? undefined : value }))}>{value}s</button>)}</div></div>}
        <div className="template-field"><span>{th ? 'ขนาดและรูปแบบ' : 'Size and shape'}</span><div className="template-size-grid" role="group" aria-label={th ? 'ขนาดและรูปแบบ' : 'Size and shape'}>{TEMPLATE_SIZES.map(info => <button type="button" key={info.id} className={(template.size ?? 'classic') === info.id ? 'selected' : ''} aria-pressed={(template.size ?? 'classic') === info.id} title={th ? info.hintTh : info.hintEn} onClick={() => { if ((template.size ?? 'classic') !== info.id) { setTemplate(current => ({ ...current, size: info.id === 'classic' ? undefined : info.id, count: countAfterSizeChange(info.id, current.count), overlay: '', slots: undefined })); setSelected([]); } }}><strong>{th ? info.th : info.en}</strong><small>{info.ratio}</small></button>)}</div><small className="muted">{th ? sizeInfo(template.size).hintTh : sizeInfo(template.size).hintEn} · {canvasSize(template.size, template.count).width} × {canvasSize(template.size, template.count).height} px</small></div>
        <div className="template-field"><span>{th ? 'จำนวนรูป' : 'Photos'}</span><div className="template-options">{allowedCounts(template.size).map(count => <button type="button" key={count} className={template.count === count ? 'selected' : ''} aria-pressed={template.count === count} onClick={() => { if (template.count !== count) setTemplate(current => ({ ...current, count, overlay: '', slots: undefined })); setSelected([]); }}>{count} {th ? 'ภาพ' : count === 1 ? 'photo' : 'photos'}</button>)}</div></div>
        <FontSelect label={th ? 'ฟอนต์หัวภาพและท้ายภาพ' : 'Title and footer font'} value={template.fontId} th={th} onMessage={onMessage} onChange={fontId => update('fontId', fontId)} />
        <label className="template-field">{th ? 'ข้อความหัวภาพ' : 'Title'}<input value={template.title} maxLength={60} onChange={event => update('title', event.target.value)} /></label>
        <label className="template-field">{th ? 'ข้อความท้ายภาพ' : 'Footer text'}<input value={template.footer} maxLength={80} onChange={event => update('footer', event.target.value)} /></label>
        <label className="template-field">{th ? 'สีพื้นหลัง' : 'Background'}<select value={template.background} onChange={event => update('background', event.target.value)}>{COLORS.map(color => <option value={color.value} key={color.value}>{color.name}</option>)}</select></label>
        <label className="template-field">{th ? 'สีกรอบ' : 'Frame color'}<input type="color" value={template.frame} onChange={event => update('frame', event.target.value)} /></label>
        <label className="template-check"><input type="checkbox" checked={template.showDate} onChange={event => update('showDate', event.target.checked)} />{th ? 'ใส่วันที่' : 'Include date'}</label>
        </>}
        {shownPanel === 'look' && <>
        <AiStyleField th={th} value={template.aiStyle} onChange={aiStyle => setTemplate(current => ({ ...current, aiStyle }))} />
        <div className="template-field"><span>{th ? 'ฟิลเตอร์สี' : 'Colour filter'}</span><div className="template-options" role="group" aria-label={th ? 'ฟิลเตอร์สี' : 'Colour filter'}>{[{ id: undefined, th: 'ไม่มี', en: 'None' }, ...PHOTO_FILTERS].map(item => <button type="button" key={item.id ?? 'none'} className={template.filter === item.id ? 'selected' : ''} aria-pressed={template.filter === item.id} onClick={() => update('filter', item.id)}>{th ? item.th : item.en}</button>)}</div></div><div className="template-field"><span>{th ? 'ลุคสีของคุณ (ไฟล์ .cube)' : 'Your colour looks (.cube files)'}</span><div className="template-options" role="group" aria-label={th ? 'ลุคสี LUT' : 'LUT looks'}>{luts.map(item => <span key={item.id} className="lut-chip"><button type="button" className={template.filter === 'lut:' + item.id ? 'selected' : ''} aria-pressed={template.filter === 'lut:' + item.id} onClick={() => update('filter', `lut:${item.id}`)}>{item.name}</button><button type="button" className="lut-remove" aria-label={(th ? 'ลบ ' : 'Remove ') + item.name} onClick={() => { void removeLut(item.id).then(() => { setLuts(listLuts()); if (template.filter === 'lut:' + item.id) update('filter', undefined); }).catch(error => onMessage(error instanceof Error ? error.message : 'Could not remove the LUT.')); }}>×</button></span>)}<label className="lut-import">{th ? '+ นำเข้า .cube' : '+ Import .cube'}<input type="file" accept=".cube" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (!file) return; void importLut(file).then(item => { setLuts(listLuts()); update('filter', `lut:${item.id}`); onMessage((th ? 'นำเข้าลุคแล้ว: ' : 'Imported: ') + item.name); }).catch(error => onMessage((th ? 'นำเข้า LUT ไม่ได้: ' : 'Could not import the LUT: ') + (error instanceof Error ? error.message : ''))); }} /></label></div><small className="camera-hint">{th ? 'ไฟล์ LUT แบบ 3D จาก Lightroom, Photoshop, Premiere หรือ DaVinci ใช้กับรูปตอนจัดลงกรอบ' : '3D LUTs from Lightroom, Photoshop, Premiere or DaVinci; applied when the photos are placed in the frame.'}</small></div><div className="template-field"><span>{(th ? 'หน้าเนียน (Glam) ' : 'Skin smoothing (Glam) ') + (template.glam ? template.glam + '%' : (th ? 'ปิด' : 'off'))}</span><input type="range" min={0} max={100} step={5} value={template.glam ?? 0} aria-label={th ? 'ความเนียนของผิว' : 'Skin smoothing'} onChange={event => update('glam', validGlam(Number(event.target.value)))} /><small className="camera-hint">{th ? 'ทำผิวให้เนียนเฉพาะโทนผิว ตา ปาก ผม และขอบยังคม (ใช้คู่กับฟิลเตอร์ขาวดำ = Glam Booth)' : 'Smooths skin tones only; eyes, lips, hair and edges stay sharp (pair with black & white for a Glam Booth look).'}</small></div>
        </>}
        {shownPanel === 'layers' && <>
        <label className="template-field">{th ? 'โลโก้ (ไม่เกิน 2 MB)' : 'Logo (up to 2 MB)'}<input type="file" accept="image/*" onChange={event => void uploadLogo(event.target.files?.[0])} /></label>
        {template.logo && <button type="button" className="text-link" onClick={() => update('logo', '')}>{th ? 'นำโลโก้ออก' : 'Remove logo'}</button>}
        <label className="template-field">{th ? 'นำเข้าดีไซน์ของคุณ (PNG ที่เจาะช่องใส่รูปโปร่งใส)' : 'Import your own design (PNG with transparent photo windows)'}<input type="file" accept="image/png" onChange={event => { const input = event.currentTarget; const chosen = input.files?.[0]; input.value = ''; void uploadDesign(chosen); }} /></label>
        <small className="muted">{th ? 'แอปหาช่องใส่รูปให้เอง รองรับ 1, 2 หรือ 4 ช่อง ใช้ไฟล์จาก Canva หรือ Photoshop ได้ สัดส่วนควรเป็น 4:5 (1 ช่อง), 2:3 (2 ช่อง) หรือ 3:4 (4 ช่อง)' : 'The app finds the photo windows for you (1, 2 or 4). Works with exports from Canva or Photoshop. Use a 4:5 shape for 1 photo, 2:3 for 2, or 3:4 for 4.'}</small>
        <label className="template-field">{th ? 'กรอบ PNG โปร่งใส (ไม่เกิน 500 KB)' : 'Transparent PNG frame (up to 500 KB)'}<input type="file" accept="image/png" onChange={event => void uploadFrame(event.target.files?.[0])} /></label>
        <small className="muted">{th ? `ทำไฟล์ขนาด ${canvasSize(template.size, template.count).width} × ${canvasSize(template.size, template.count).height} พิกเซลสำหรับขนาดนี้ โดยเว้นช่องรูปเป็นพื้นหลังโปร่งใส` : `Use ${canvasSize(template.size, template.count).width} × ${canvasSize(template.size, template.count).height} pixels for this size, with transparent openings for the photos.`}</small>
        {template.overlay && <button type="button" className="text-link" onClick={() => update('overlay', '')}>{th ? 'นำกรอบออก' : 'Remove frame'}</button>}
        <fieldset className="template-field green-screen-field"><legend>{th ? 'เปลี่ยนฉากหลังอัตโนมัติ (กรีนสกรีน / AI)' : 'Automatic background (green screen / AI)'}</legend>
          <small className="muted">{th ? 'ใช้ผ้าหรือฉากสีเขียวด้านหลังแขก เมื่อถ่ายในโหมดแขก โปรแกรมจะลบสีเขียวแล้วใส่ภาพฉากหลังที่เลือกให้ทุกรูป (รูปที่เก็บเป็นรูปที่เปลี่ยนฉากแล้ว) แสงเรียบ ไม่มีเงาบนฉาก และแขกไม่ใส่เสื้อสีเขียว จะได้ผลดีที่สุด' : 'Hang a green cloth or screen behind guests. In guest mode the green is removed and your background is put in for every photo (the saved photo is the swapped one). Even light, no shadows on the screen and no green clothes work best.'}</small>
          {template.greenScreen && <div className="template-field"><span>{th ? 'วิธีลบฉากเดิม' : 'How to remove the old background'}</span><div className="template-options" role="group" aria-label={th ? 'วิธีลบฉากเดิม' : 'Background removal method'}>{([['chroma', th ? 'ฉากเขียว' : 'Green screen'], ['ai', th ? 'AI (ไม่ต้องใช้ฉากเขียว)' : 'AI (no green screen)']] as const).map(([method, label]) => <button type="button" key={method} className={(template.greenScreen?.method ?? 'chroma') === method ? 'selected' : ''} aria-pressed={(template.greenScreen?.method ?? 'chroma') === method} onClick={() => setTemplate(current => current.greenScreen ? { ...current, greenScreen: { ...current.greenScreen, method: method === 'ai' ? 'ai' : undefined } } : current)}>{label}</button>)}</div>{template.greenScreen.method === 'ai' && <small className="muted">{th ? 'ใช้โมเดล AI ในเครื่องหาตัวคนแล้วเปลี่ยนฉากหลังให้ ไม่ส่งรูปออกนอกเครื่อง ครั้งแรกอาจใช้เวลา 1–2 วินาทีเพิ่ม ถ้าไม่พบคนในภาพจะบันทึกรูปต้นฉบับ ใช้ได้ดีกับคนยืนหน้ากล้อง ขอบผมอาจไม่เนียนเท่าฉากเขียว' : 'An AI model on this computer finds the person and swaps the background. Photos never leave the computer. The first photo can take 1–2 s longer. If nobody is found the original is saved. Works well for people facing the camera; hair edges are less clean than with a green screen.'}</small>}</div>}
          <label className="template-field">{th ? 'ภาพฉากหลัง (JPEG / PNG)' : 'Background picture (JPEG / PNG)'}<input type="file" accept="image/jpeg,image/png" onChange={event => { void uploadGreenBackground(event.target.files?.[0]); event.currentTarget.value = ''; }} /></label>
          {template.greenScreen && <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="green-screen-preview" src={template.greenScreen.background} alt={th ? 'ภาพฉากหลังที่เลือก' : 'Chosen background'} />
            {template.greenScreen.method !== 'ai' && <label className="template-field">{th ? `ความแรงในการลบสีเขียว (${template.greenScreen.tolerance})` : `Green removal strength (${template.greenScreen.tolerance})`}<input type="range" min={GREEN_TOLERANCE_MIN} max={GREEN_TOLERANCE_MAX} value={template.greenScreen.tolerance} onChange={event => { const tolerance = Number(event.target.value); setTemplate(current => current.greenScreen ? { ...current, greenScreen: { ...current.greenScreen, tolerance } } : current); }} /></label>}
            <button type="button" className="text-link" onClick={() => setTemplate(current => ({ ...current, greenScreen: undefined }))}>{th ? 'ปิดกรีนสกรีน' : 'Turn off green screen'}</button>
          </>}
        </fieldset>
        <fieldset className="template-field face-props-field"><legend>{th ? 'พร็อพบนใบหน้า (AR)' : 'Face props (AR)'}</legend>
          <small className="muted">{th ? `หมวก หู แว่น หนวด ติดตามใบหน้าแขกบนจอแบบสด และอยู่ในรูปที่ถ่าย (ทุกคนในภาพ สูงสุด 6 คน) เลือกได้ไม่เกิน ${MAX_FACE_PROPS} ชิ้น ทำงานในเครื่อง ไม่ต้องใช้อินเทอร์เน็ต ใช้กับรูปถ่ายจากเว็บแคม (ไม่ใช่ GIF/วิดีโอ หรือกล้องที่ถ่ายที่ตัวกล้อง)` : `Hats, ears, glasses and more follow each guest's face live on screen and go into the photo (everyone in the picture, up to 6). Pick up to ${MAX_FACE_PROPS}. Runs on this computer, no internet needed. Webcam photos only (not GIF/video or shoot-on-camera).`}</small>
          <div className="face-prop-grid" role="group" aria-label={th ? 'พร็อพบนใบหน้า' : 'Face props'}>{FACE_PROPS.map(prop => { const on = template.faceProps?.includes(prop.id) ?? false; const full = !on && (template.faceProps?.length ?? 0) >= MAX_FACE_PROPS; return <button type="button" key={prop.id} className={on ? 'selected' : ''} aria-pressed={on} disabled={full} title={full ? (th ? `เลือกได้ไม่เกิน ${MAX_FACE_PROPS} ชิ้น` : `Up to ${MAX_FACE_PROPS}`) : undefined} onClick={() => setTemplate(current => { const list = current.faceProps ?? []; const next = list.includes(prop.id) ? list.filter(id => id !== prop.id) : [...list, prop.id]; return { ...current, faceProps: next.length ? next : undefined }; })}><img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(prop.svg)}`} alt="" />{th ? prop.name[0] : prop.name[1]}</button>; })}</div>
          {template.faceProps && <button type="button" className="text-link" onClick={() => setTemplate(current => ({ ...current, faceProps: undefined }))}>{th ? 'ไม่ใช้พร็อพ' : 'No props'}</button>}
        </fieldset>
        <TextLayersEditor onMessage={onMessage} title={th ? 'ข้อความบนภาพถ่าย' : 'Photo text layers'} layers={template.textLayers ?? []} th={th} onChange={layers => update('textLayers', layers)} />
        <ImageLayersEditor title={th ? 'สติกเกอร์ภาพถ่าย' : 'Photo stickers'} layers={template.imageLayers ?? []} th={th} onUpload={file => uploadSticker(file, 'photo-image')} onChange={layers => update('imageLayers', layers)} />
        </>}
        {shownPanel === 'video' && <>
        <label className="template-field">{th ? 'กรอบวิดีโอ PNG โปร่งใส (แนวนอน/แนวตั้ง, ไม่เกิน 500 KB)' : 'Video frame PNG (transparent, landscape or portrait, up to 500 KB)'}<input type="file" accept="image/png" onChange={event => void uploadVideoFrame(event.target.files?.[0])} /></label>
        <small className="muted">{th ? 'รองรับกรอบแนวนอน แนวตั้ง และสี่เหลี่ยม โปรแกรมจะปรับความละเอียดวิดีโอให้ตรงกับสัดส่วนกรอบ' : 'Landscape, portrait, and square frames are supported. Video output is resized to match the frame ratio.'}</small>
        {template.videoOverlay && <>
          <div className="photo-slot-designer">
            <div className="template-photo-heading"><strong>{th ? 'จัดตำแหน่งกรอบวิดีโอ' : 'Position video frame'}</strong><button type="button" className="text-link" onClick={() => update('videoFrame', { x: 0, y: 0, width: 100, height: 100 })}>{th ? 'คืนค่า' : 'Reset'}</button></div>
            <p className="muted">{th ? 'ลากกรอบเพื่อย้าย หรือจับมุมเพื่อย่อและขยาย กรอบนี้จะอยู่เหนือวิดีโอในตัวอย่างและคลิปที่บันทึก' : 'Drag to move or pull the corner to resize. The same placement is used in the camera preview and saved clip.'}</p>
            <div ref={videoFrameEditorRef} className="video-frame-editor photo-slot-editor" style={{ aspectRatio: `${Math.min(2, Math.max(0.5, template.videoAspect ?? 9 / 16))}`, background: 'linear-gradient(135deg,#20262b,#121820 45%,#343128)' }} onPointerMove={moveSlotDrag} onPointerUp={finishSlotDrag} onPointerCancel={finishSlotDrag}>
              <img className="video-frame-edit-image" src={template.videoOverlay} alt="" draggable={false} style={{ left: `${videoFrameRect.x}%`, top: `${videoFrameRect.y}%`, width: `${videoFrameRect.width}%`, height: `${videoFrameRect.height}%` }} onPointerDown={event => startSlotDrag(event, 0, 'move', 'video')} />
              <button type="button" className="video-frame-resize" aria-label={th ? 'ปรับขนาดกรอบวิดีโอ' : 'Resize video frame'} style={{ left: `${videoFrameRect.x + videoFrameRect.width}%`, top: `${videoFrameRect.y + videoFrameRect.height}%` }} onPointerDown={event => startSlotDrag(event, 0, 'resize', 'video')} onClick={event => event.stopPropagation()} />
            </div>
            <fieldset className="photo-slot-controls"><legend>{th ? 'ตำแหน่งและขนาดกรอบวิดีโอ' : 'Video frame position and size'}</legend>
              <label>X <input type="range" min="0" max={100 - videoFrameRect.width} step="0.5" value={videoFrameRect.x} onChange={event => update('videoFrame', { ...videoFrameRect, x: Number(event.target.value) })} /><output>{videoFrameRect.x.toFixed(1)}%</output></label>
              <label>Y <input type="range" min="0" max={100 - videoFrameRect.height} step="0.5" value={videoFrameRect.y} onChange={event => update('videoFrame', { ...videoFrameRect, y: Number(event.target.value) })} /><output>{videoFrameRect.y.toFixed(1)}%</output></label>
              <label>{th ? 'กว้าง' : 'Width'} <input type="range" min="8" max={100 - videoFrameRect.x} step="0.5" value={videoFrameRect.width} onChange={event => update('videoFrame', { ...videoFrameRect, width: Number(event.target.value) })} /><output>{videoFrameRect.width.toFixed(1)}%</output></label>
              <label>{th ? 'สูง' : 'Height'} <input type="range" min="6" max={100 - videoFrameRect.y} step="0.5" value={videoFrameRect.height} onChange={event => update('videoFrame', { ...videoFrameRect, height: Number(event.target.value) })} /><output>{videoFrameRect.height.toFixed(1)}%</output></label>
            </fieldset>
          </div>
          <button type="button" className="text-link" onClick={() => { setTemplate(current => ({ ...current, videoOverlay: '', videoAspect: undefined, videoFrame: { x: 0, y: 0, width: 100, height: 100 } })); }}>{th ? 'นำกรอบวิดีโอออก' : 'Remove video frame'}</button>
        </>}
        <div ref={videoImageEditorRef} className="video-text-preview-stage" style={{ aspectRatio: `${Math.min(2, Math.max(0.5, template.videoAspect ?? 16 / 9))}` }} onPointerMove={moveSlotDrag} onPointerUp={finishSlotDrag} onPointerCancel={finishSlotDrag}>
          {template.videoOverlay && <img className="video-text-preview-frame" src={template.videoOverlay} alt="" style={{ left: `${videoFrameRect.x}%`, top: `${videoFrameRect.y}%`, width: `${videoFrameRect.width}%`, height: `${videoFrameRect.height}%` }} />}
          {(template.videoImageLayers ?? []).map((layer, index) => <div key={layer.id} className="sticker-placement video-sticker-placement" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.width}%`, height: `${layer.height}%` }} onPointerDown={event => startSlotDrag(event, index, 'move', 'video-image')}><img src={layer.src} alt="" draggable={false} /><button type="button" aria-label={`${th ? 'ปรับขนาดสติกเกอร์' : 'Resize sticker'} ${index + 1}`} onPointerDown={event => startSlotDrag(event, index, 'resize', 'video-image')} onClick={event => event.stopPropagation()} /></div>)}
          {(template.videoTextLayers ?? []).map(layer => <span key={layer.id} className="template-text-preview-layer video-template-text" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.width}%`, color: layer.color, fontSize: `${layer.fontSize}cqh`, textAlign: layer.align }}>{layer.text}</span>)}
        </div>
        <TextLayersEditor onMessage={onMessage} title={th ? 'ข้อความบนวิดีโอ' : 'Video text layers'} layers={template.videoTextLayers ?? []} th={th} onChange={layers => update('videoTextLayers', layers)} />
        <ImageLayersEditor title={th ? 'สติกเกอร์วิดีโอ' : 'Video stickers'} layers={template.videoImageLayers ?? []} th={th} onUpload={file => uploadSticker(file, 'video-image')} onChange={layers => update('videoImageLayers', layers)} />
        </>}
        {shownPanel === 'print' && <><fieldset className="print-options"><legend>{th ? 'ตัวเลือกพิมพ์' : 'Print options'}</legend>{template.size === 'strip' && <label className="print-two-up"><input type="checkbox" checked={stripTwoUp} onChange={event => setStripTwoUp(event.target.checked)} /> {th ? 'พิมพ์ 2 แถบต่อแผ่น (เลือกกระดาษ 4×6 แล้วตัดครึ่ง)' : 'Print 2 strips per sheet (use 4×6 paper, cut in half)'}</label>}<label>{th ? 'เครื่องพิมพ์' : 'Printer'}<select value={printerName} onChange={event => setPrinterName(event.target.value)}><option value="">{th ? 'เลือกในกล่องพิมพ์ของระบบ' : 'Choose in system print dialog'}</option><option value="__koko_simulated_printer__">{th ? 'จำลองการพิมพ์ (ไม่ใช้เครื่องจริง)' : 'Simulate print (no printer needed)'}</option>{printers.map(printer => <option key={printer.name} value={printer.name}>{printer.displayName || printer.name}</option>)}</select></label><label>{th ? 'กระดาษ' : 'Paper'}<select value={paper} onChange={event => setPaper(event.target.value as PrintOptionsSnapshot['paper'])}><option value="A4">A4</option><option value="A5">A5</option><option value="Letter">Letter</option><option value="4x6">4 × 6 in</option></select></label><label className="switch"><span>{th ? 'แนวนอน' : 'Landscape'}</span><input type="checkbox" checked={landscape} onChange={event => setLandscape(event.target.checked)} /></label><label>{th ? 'จำนวนสำเนา' : 'Copies'}<input type="number" min={1} max={10} value={copies} onChange={event => setCopies(Math.min(10, Math.max(1, Number(event.target.value) || 1)))} /></label><button className="camera-secondary" type="button" disabled={!complete || busy} onClick={() => void previewSheet()}>{th ? 'ดูตัวอย่างแผ่นพิมพ์' : 'Preview print sheet'}</button>{sheetPreview && <div className="print-sheet-preview" role="dialog" aria-label={th ? 'ตัวอย่างแผ่นพิมพ์' : 'Print sheet preview'}><div className="print-sheet-frame"><img src={sheetPreview} alt="" />{template.size === 'strip' && stripTwoUp && <span className="print-cut-line" aria-hidden="true" />}</div><small>{template.size === 'strip' && stripTwoUp ? (th ? 'เส้นประคือจุดตัดครึ่งแผ่น' : 'Dashed line = where to cut the sheet') : (th ? 'ภาพที่จะพิมพ์' : 'What will be printed')}</small><button type="button" className="text-link" onClick={() => setSheetPreview(null)}>{th ? 'ปิดตัวอย่าง' : 'Close preview'}</button></div>}<button className="camera-secondary" type="button" onClick={() => void window.koko.listPrintPrinters().then(setPrinters).catch(error => onMessage(error instanceof Error ? error.message : 'Printer scan failed.'))}>{th ? 'ค้นหาเครื่องพิมพ์' : 'Refresh printers'}</button></fieldset><section className="print-job-list"><strong>{th ? 'คิวและประวัติพิมพ์' : 'Print queue and history'}</strong>{printJobs.length ? printJobs.map(job => <div key={job.id} className="print-job-row"><span>{job.options.printerName || (th ? 'กล่องพิมพ์ระบบ' : 'System dialog')} · {job.options.paper} · {job.options.copies}× · {job.status}{job.error ? ` · ${job.error}` : ''}</span>{job.status === 'failed' && <button type="button" className="text-link" onClick={() => void window.koko.retryPrintJob(job.id).then(updated => updated && setPrintJobs(current => current.map(item => item.id === updated.id ? updated : item)))}>{th ? 'ลองใหม่' : 'Retry'}</button>}{job.status === 'pending' && <button type="button" className="text-link" onClick={() => void window.koko.cancelPrintJob(job.id).then(updated => updated && setPrintJobs(current => current.map(item => item.id === updated.id ? updated : item)))}>{th ? 'ยกเลิก' : 'Cancel'}</button>}</div>) : <p className="muted">{th ? 'ยังไม่มีงานพิมพ์' : 'No print jobs yet.'}</p>}<small>{th ? 'สถานะส่งแล้วหมายถึง Windows รับงานเข้าคิว ไม่ได้ยืนยันผลพิมพ์จริง' : 'Submitted means Windows accepted the job; it does not confirm paper output.'}</small></section></>}
        </div>
        <div className="template-actions">{printEnabled && <button className="camera-secondary" onClick={() => void printImage()} disabled={!complete || busy}>{th ? 'พิมพ์…' : 'Print…'}</button>}<button className="camera-secondary" onClick={() => saveTemplate()}>{th ? 'บันทึกเทมเพลต' : 'Save template'}</button><button className="camera-secondary" onClick={() => saveTemplate(true)}>{th ? 'บันทึกเป็นเทมเพลตใหม่' : 'Save as new template'}</button><button className="primary" onClick={() => void exportImage()} disabled={!complete || busy}>{busy ? (th ? 'กำลังส่งออก…' : 'Exporting…') : (th ? 'ส่งออก PNG' : 'Export PNG')}</button></div>
      </section>
    </div>
  </>;
}

function PhotoImage({ photo }: { photo: PhotoRecord }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let mounted = true;
    let objectUrl = '';
    window.koko.readPhoto(photo.id).then(result => {
      if (!mounted) return;
      objectUrl = URL.createObjectURL(new Blob([Uint8Array.from(result.jpegBytes)], { type: 'image/jpeg' }));
      setUrl(objectUrl);
    }).catch(() => undefined);
    return () => { mounted = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [photo.id]);
  return url ? <img src={url} alt="" /> : <span aria-hidden="true">▧</span>;
}

function ImageLayersEditor({ title, layers, th, onUpload, onChange }: { title: string; layers: CaptureImageLayer[]; th: boolean; onUpload: (file?: File) => void; onChange: (layers: CaptureImageLayer[]) => void }) {
  function updateLayer(index: number, rect: PhotoSlot) { onChange(layers.map((layer, itemIndex) => itemIndex === index ? { ...layer, ...rect } : layer)); }
  return <details className="text-layer-editor">
    <summary>{title} <span>{layers.length}/{MAX_STICKER_LAYERS}</span></summary>
    <label className="sticker-upload-label">{th ? 'เพิ่ม PNG โปร่งใส (สูงสุด 100 KB)' : 'Add transparent PNG (up to 100 KB)'}<input type="file" accept="image/png" disabled={layers.length >= MAX_STICKER_LAYERS} onChange={event => { onUpload(event.target.files?.[0]); event.currentTarget.value = ''; }} /></label>
    {layers.map((layer, index) => <fieldset className="photo-slot-controls" key={layer.id}><legend>{th ? `สติกเกอร์ ${index + 1}` : `Sticker ${index + 1}`}</legend>
      <label>X <input type="range" min="0" max={100 - layer.width} step="0.5" value={layer.x} onChange={event => updateLayer(index, { ...layer, x: Number(event.target.value) })} /><output>{layer.x}%</output></label>
      <label>Y <input type="range" min="0" max={100 - layer.height} step="0.5" value={layer.y} onChange={event => updateLayer(index, { ...layer, y: Number(event.target.value) })} /><output>{layer.y}%</output></label>
      <label>{th ? 'กว้าง' : 'Width'} <input type="range" min="8" max={100 - layer.x} step="0.5" value={layer.width} onChange={event => updateLayer(index, { ...layer, width: Number(event.target.value) })} /><output>{layer.width}%</output></label>
      <label>{th ? 'สูง' : 'Height'} <input type="range" min="6" max={100 - layer.y} step="0.5" value={layer.height} onChange={event => updateLayer(index, { ...layer, height: Number(event.target.value) })} /><output>{layer.height}%</output></label>
      <button type="button" className="text-link" onClick={() => onChange(layers.filter((_, itemIndex) => itemIndex !== index))}>{th ? 'ลบสติกเกอร์' : 'Remove sticker'}</button>
    </fieldset>)}
  </details>;
}

function TextLayersEditor({ title, layers, th, onChange, onMessage }: { title: string; layers: CaptureTextLayer[]; th: boolean; onChange: (layers: CaptureTextLayer[]) => void; onMessage: (message: string) => void }) {
  function updateLayer(index: number, values: Partial<CaptureTextLayer>) {
    onChange(layers.map((layer, itemIndex) => itemIndex === index ? { ...layer, ...values } : layer));
  }
  function addLayer() {
    if (layers.length >= 6) return;
    onChange([...layers, { id: crypto.randomUUID(), text: th ? 'ข้อความใหม่' : 'New text', x: 8, y: 8, width: 84, fontSize: 5, color: '#ffffff', align: 'center' }]);
  }
  return <details className="text-layer-editor">
    <summary>{title} <span>{layers.length}/6</span></summary>
    {layers.map((layer, index) => <fieldset className="text-layer-fields" key={layer.id}>
      <legend>{th ? `ข้อความ ${index + 1}` : `Text ${index + 1}`}</legend>
      <label>{th ? 'ข้อความ' : 'Text'}<textarea rows={2} maxLength={100} value={layer.text} style={{ fontFamily: fontStack(layer.fontId) }} onChange={event => updateLayer(index, { text: event.target.value })} /></label>
      <FontSelect label={th ? 'ฟอนต์' : 'Font'} value={layer.fontId} th={th} onMessage={onMessage} onChange={fontId => updateLayer(index, { fontId })} />
      <div className="text-layer-inline">
        <label>{th ? 'สี' : 'Color'}<input type="color" value={layer.color} onChange={event => updateLayer(index, { color: event.target.value })} /></label>
        <label>{th ? 'จัดแนว' : 'Align'}<select value={layer.align} onChange={event => updateLayer(index, { align: event.target.value as CaptureTextLayer['align'] })}><option value="left">{th ? 'ซ้าย' : 'Left'}</option><option value="center">{th ? 'กลาง' : 'Center'}</option><option value="right">{th ? 'ขวา' : 'Right'}</option></select></label>
      </div>
      <label>{th ? 'ขนาด' : 'Size'} <input type="range" min="1" max="12" step="0.5" value={layer.fontSize} onChange={event => updateLayer(index, { fontSize: Number(event.target.value) })} /><output>{layer.fontSize}%</output></label>
      <label>X <input type="range" min="0" max={100 - layer.width} step="0.5" value={layer.x} onChange={event => updateLayer(index, { x: Number(event.target.value) })} /><output>{layer.x}%</output></label>
      <label>Y <input type="range" min="0" max="100" step="0.5" value={layer.y} onChange={event => updateLayer(index, { y: Number(event.target.value) })} /><output>{layer.y}%</output></label>
      <label>{th ? 'ความกว้าง' : 'Width'} <input type="range" min="10" max={100 - layer.x} step="0.5" value={layer.width} onChange={event => updateLayer(index, { width: Number(event.target.value) })} /><output>{layer.width}%</output></label>
      <button type="button" className="text-link" onClick={() => onChange(layers.filter((_, itemIndex) => itemIndex !== index))}>{th ? 'ลบข้อความ' : 'Remove text'}</button>
    </fieldset>)}
    <button type="button" className="camera-secondary" onClick={addLayer} disabled={layers.length >= 6}>{th ? 'เพิ่มข้อความ' : 'Add text'}</button>
  </details>;
}

async function addFontsWithMessage(th: boolean, onMessage: (message: string) => void) {
  try {
    const { added, failed } = await importFontFiles();
    if (added.length) onMessage(th ? `เพิ่มฟอนต์ ${added.length} ไฟล์แล้ว` : `Added ${added.length} font${added.length === 1 ? '' : 's'}.`);
    if (failed.length) onMessage((th ? 'นำเข้าฟอนต์ไม่สำเร็จ: ' : 'Could not add: ') + failed.join(' · '));
  } catch (error) { onMessage(error instanceof Error ? error.message : 'Could not add fonts.'); }
}

function FontSelect({ label, value, th, onChange, onMessage }: { label: string; value: string | undefined; th: boolean; onChange: (fontId: string | undefined) => void; onMessage: (message: string) => void }) {
  const fonts = useFonts();
  const missing = Boolean(value) && !fonts.some(font => font.id === value);
  return <label className="template-field">{label}<select value={value ?? ''} onChange={event => onChange(event.target.value || undefined)}>
    <option value="">{th ? 'ฟอนต์มาตรฐาน' : 'Default font'}</option>
    {fonts.map(font => <option key={font.id} value={font.id}>{font.name}</option>)}
    {missing && <option value={value}>{th ? '(ไม่พบฟอนต์ ใช้ฟอนต์มาตรฐานแทน)' : '(font missing, using the default)'}</option>}
  </select><button type="button" className="text-link" onClick={() => void addFontsWithMessage(th, onMessage)}>{th ? '+ เพิ่มไฟล์ฟอนต์' : '+ Add a font file'}</button></label>;
}

function FontLibrary({ th, onMessage }: { th: boolean; onMessage: (message: string) => void }) {
  const fonts = useFonts();
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState('');
  useEffect(() => { void refreshFonts(); }, []);
  async function addFonts() {
    setBusy(true);
    try { await addFontsWithMessage(th, onMessage); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (confirmId !== id) { setConfirmId(id); return; }
    setConfirmId('');
    try { await removeFont(id); onMessage(th ? 'ลบฟอนต์แล้ว เทมเพลตที่ใช้ฟอนต์นี้จะกลับไปใช้ฟอนต์มาตรฐาน' : 'Font removed. Templates that used it fall back to the default font.'); }
    catch (error) { onMessage(error instanceof Error ? error.message : 'Could not remove the font.'); }
  }
  return <section className="font-library">
    <h2>{th ? 'ฟอนต์ของคุณ' : 'Your fonts'}</h2>
    <p>{th ? 'เพิ่มไฟล์ฟอนต์ (.ttf .otf .woff .woff2) เพื่อใช้กับข้อความในเทมเพลต ใช้เฉพาะฟอนต์ที่คุณมีสิทธิ์ใช้งาน' : 'Add font files (.ttf .otf .woff .woff2) to use for template text. Only add fonts you are licensed to use.'}</p>
    <button type="button" className="camera-secondary" onClick={() => void addFonts()} disabled={busy}>{th ? 'เพิ่มไฟล์ฟอนต์' : 'Add font files'}</button>
    {fonts.length === 0 ? <small>{th ? 'ยังไม่มีฟอนต์ที่เพิ่มเอง' : 'No custom fonts yet.'}</small> : <ul className="font-library-list">{fonts.map(font => <li key={font.id}>
      <span className="font-sample" style={{ fontFamily: fontStack(font.id) }}>{font.name} · Aa กขค 123</span>
      <button type="button" className="text-link" onClick={() => void remove(font.id)}>{confirmId === font.id ? (th ? 'กดอีกครั้งเพื่อลบ' : 'Click again to remove') : (th ? 'ลบ' : 'Remove')}</button>
    </li>)}</ul>}
  </section>;
}

/** Template editor: pick one AI style (or none). Shows when the booth has no Google AI key yet. */
function AiStyleField({ th, value, onChange }: { th: boolean; value: AiStyleId | undefined; onChange: (value: AiStyleId | undefined) => void }) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  useEffect(() => { void window.koko.getAiKeyStatus().then(status => setConfigured(status.configured)).catch(() => setConfigured(false)); }, []);
  return <fieldset className="template-field ai-style-field"><legend>{th ? 'สไตล์ภาพด้วย AI (Google Gemini)' : 'AI photo style (Google Gemini)'}</legend>
    <small className="muted">{th ? 'แปลงทุกรูปของแขกเป็นการ์ตูน อนิเมะ หรือภาพวาด ต้องต่ออินเทอร์เน็ต รูปถูกส่งไปที่ Google เสียค่าใช้จ่ายประมาณ 1–2 บาทต่อรูปตามบัญชี Google ของคุณ ใช้เวลาเพิ่มประมาณ 5–20 วินาทีต่อรูป ถ้าแปลงไม่สำเร็จแขกจะได้รูปปกติ' : 'Turns every guest photo into a cartoon, anime or painting. Needs internet; photos are sent to Google and cost about 1–2 baht each on your Google account. Adds about 5–20 s per photo. If it fails the guest gets the normal photo.'}</small>
    <div className="template-options" role="group" aria-label={th ? 'สไตล์ภาพด้วย AI' : 'AI photo style'}>
      <button type="button" className={!value ? 'selected' : ''} aria-pressed={!value} onClick={() => onChange(undefined)}>{th ? 'ไม่ใช้' : 'Off'}</button>
      {AI_STYLES.map(style => <button type="button" key={style.id} className={value === style.id ? 'selected' : ''} aria-pressed={value === style.id} onClick={() => onChange(style.id)}>{th ? style.name[0] : style.name[1]}</button>)}
    </div>
    {value && configured === false && <p role="alert" className="ai-style-warning">{th ? 'ยังไม่ได้ใส่คีย์ Google AI ไปที่ ตั้งค่าเครื่อง > ทั่วไป ก่อน ไม่อย่างนั้นแขกจะได้รูปปกติ' : 'No Google AI key yet: add it in Machine settings > General, otherwise guests get normal photos.'}</p>}
  </fieldset>;
}
