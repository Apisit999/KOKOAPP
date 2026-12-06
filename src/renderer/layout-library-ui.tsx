import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { categoryCounts, categoryOf, filterLibrary, LAYOUT_CATEGORIES, presetCategory, recentLayouts, type LayoutCategory, type LibraryFilter } from '../shared/layout-library';
import { TEMPLATE_PRESETS } from './template-presets';
import { LayoutMini } from './events';
import { layoutThumbnail, type GuestTemplate } from './templates';

type Item = GuestTemplate;
const FILTER_KEY = 'koko.layout-library-filter.v1';

/** Thumbnail of a saved layout: the real frame with empty photo boxes (drawn once, cached by the drawing code). */
function Thumb({ item }: { item: Item }) {
  const [url, setUrl] = useState<string | undefined>();
  useEffect(() => { let alive = true; void layoutThumbnail(item).then(value => { if (alive) setUrl(value); }); return () => { alive = false; }; }, [item]);
  if (item.mediaMode === 'video') return <span className="layout-card-video">{item.videoFormat === 'gif' ? 'GIF' : item.videoFormat === 'boomerang' ? 'Boomerang' : 'Video'}</span>;
  return url ? <img src={url} alt="" /> : <span className="layout-card-blank" style={{ background: item.background, borderColor: item.frame }} />;
}

/**
 * Layout library (UI plan U5): occasion chips, stars, search, and per layout edit / use for guests / copy / test print / delete.
 * "Add layout" opens ready-made layouts, recent ones and imports (PNG frame or a template file).
 */
export function LayoutLibrary({ th, items, editingId, activeId, printEnabled, onEdit, onUse, onStar, onDuplicate, onDelete, onTestPrint, onAddPreset, onImportPng, onImportArchive, onExport }: {
  th: boolean; items: Item[]; editingId: string; activeId: string; printEnabled: boolean;
  onEdit: (item: Item) => void; onUse: (item: Item) => void; onStar: (item: Item) => void; onDuplicate: (item: Item) => void; onDelete: (item: Item) => void;
  onTestPrint: (item: Item) => void; onAddPreset: (presetId: string) => void; onImportPng: (file: File) => Promise<boolean | undefined>; onImportArchive: (file: File) => void; onExport: () => void;
}) {
  const [filter, setFilter] = useState<LibraryFilter>(() => {
    try { const saved = JSON.parse(localStorage.getItem(FILTER_KEY) ?? 'null'); if (saved && typeof saved.category === 'string') return { category: saved.category, query: '' }; } catch { /* default */ }
    return { category: 'all', query: '' };
  });
  useEffect(() => { try { localStorage.setItem(FILTER_KEY, JSON.stringify({ category: filter.category })); } catch { /* not important */ } }, [filter.category]);
  const [adding, setAdding] = useState(false);
  const counts = categoryCounts(items);
  const shown = filterLibrary(items, filter);
  const chips: { id: LibraryFilter['category']; label: string }[] = [
    { id: 'all', label: th ? 'ทั้งหมด' : 'All' }, { id: 'starred', label: th ? '★ ติดดาว' : '★ Starred' },
    ...LAYOUT_CATEGORIES.map(item => ({ id: item.id as LayoutCategory, label: th ? item.th : item.en }))
  ];
  return <section className="layout-library" aria-label={th ? 'คลังเลย์เอาต์' : 'Layout library'}>
    <header className="layout-library-head">
      <h2>{th ? 'คลังเลย์เอาต์' : 'Layout library'}</h2>
      <button type="button" className="primary" onClick={() => setAdding(true)}>+ {th ? 'เพิ่มเลย์เอาต์' : 'Add layout'}</button>
    </header>
    <input className="layout-search" type="search" value={filter.query} onChange={event => setFilter(current => ({ ...current, query: event.target.value }))} placeholder={th ? 'ค้นหาชื่อเลย์เอาต์' : 'Search layouts'} aria-label={th ? 'ค้นหาชื่อเลย์เอาต์' : 'Search layouts'} />
    <div className="layout-chips" role="tablist" aria-label={th ? 'หมวด' : 'Categories'}>{chips.filter(chip => chip.id === 'all' || chip.id === 'starred' || counts[chip.id]).map(chip => <button key={chip.id} type="button" role="tab" aria-selected={filter.category === chip.id} className={filter.category === chip.id ? 'selected' : ''} onClick={() => setFilter(current => ({ ...current, category: chip.id }))}>{chip.label} <small>{counts[chip.id] ?? 0}</small></button>)}</div>
    {shown.length === 0 && <p className="layout-empty">{items.length === 0 ? (th ? 'ยังไม่มีเลย์เอาต์ กด "เพิ่มเลย์เอาต์" เพื่อเริ่มจากแบบสำเร็จรูปหรือนำเข้า PNG' : 'No layouts yet. Press “Add layout” to start from a ready-made one or import a PNG.') : (th ? 'ไม่มีเลย์เอาต์ในหมวดนี้' : 'Nothing in this category.')}</p>}
    <div className="layout-grid">{shown.map(item => <article key={item.id} className={`layout-card ${item.id === editingId ? 'editing' : ''}`}>
      <button type="button" className="layout-card-thumb" onClick={() => onEdit(item)} aria-label={`${th ? 'แก้ไข' : 'Edit'} ${item.name}`}><Thumb item={item} /></button>
      <button type="button" className={`layout-star ${item.starred ? 'on' : ''}`} onClick={() => onStar(item)} aria-pressed={item.starred === true} aria-label={th ? 'ติดดาว' : 'Star'}>{item.starred ? '★' : '☆'}</button>
      <div className="layout-card-body">
        <strong title={item.name}>{item.name}</strong>
        <small>{item.mediaMode === 'video' ? (th ? 'วิดีโอ' : 'Video') : `${item.count} ${th ? 'ภาพ' : item.count === 1 ? 'photo' : 'photos'}`} · {(() => { const category = LAYOUT_CATEGORIES.find(entry => entry.id === categoryOf(item)); return th ? category?.th : category?.en; })()}</small>
        {item.id === activeId && <span className="layout-badge">{th ? 'แขกใช้อยู่' : 'Guests use this'}</span>}
        {item.id === editingId && <span className="layout-badge editing">{th ? 'กำลังแก้' : 'Editing'}</span>}
      </div>
      <div className="layout-card-actions">
        {item.id !== activeId && <button type="button" className="text-link" onClick={() => onUse(item)}>{th ? 'ใช้กับแขก' : 'Use for guests'}</button>}
        <button type="button" className="text-link" onClick={() => onDuplicate(item)}>{th ? 'ทำสำเนา' : 'Copy'}</button>
        {printEnabled && item.mediaMode !== 'video' && <button type="button" className="text-link" onClick={() => onTestPrint(item)}>{th ? 'พิมพ์ทดสอบ' : 'Test print'}</button>}
        <button type="button" className="text-link danger" onClick={() => onDelete(item)}>{th ? 'ลบ' : 'Delete'}</button>
      </div>
    </article>)}</div>
    <button type="button" className="text-link layout-export" onClick={onExport} disabled={!items.length}>{th ? 'ส่งออกเลย์เอาต์ทั้งหมดเป็นไฟล์ (ย้ายไปเครื่องอื่น)' : 'Export all layouts to a file (to move them to another computer)'}</button>
    {adding && <AddLayoutDialog th={th} items={items} onClose={() => setAdding(false)} onPreset={id => { onAddPreset(id); setAdding(false); }} onOpen={item => { onEdit(item); setAdding(false); }}
      onImportPng={async file => { if (await onImportPng(file)) setAdding(false); }} onImportArchive={file => { onImportArchive(file); setAdding(false); }} />}
  </section>;
}

type AddTab = 'ready' | 'recent' | 'import';
function AddLayoutDialog({ th, items, onClose, onPreset, onOpen, onImportPng, onImportArchive }: {
  th: boolean; items: Item[]; onClose: () => void; onPreset: (id: string) => void; onOpen: (item: Item) => void; onImportPng: (file: File) => void; onImportArchive: (file: File) => void;
}) {
  const [tab, setTab] = useState<AddTab>('ready');
  const [category, setCategory] = useState<LayoutCategory | 'all'>('all');
  const png = useRef<HTMLInputElement>(null);
  const archive = useRef<HTMLInputElement>(null);
  const recent = recentLayouts(items);
  const presets = TEMPLATE_PRESETS.filter(preset => category === 'all' || presetCategory(preset.id) === category);
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [onClose]);
  const tabs: { id: AddTab; th: string; en: string }[] = [{ id: 'ready', th: 'แบบสำเร็จรูป', en: 'Ready-made' }, { id: 'recent', th: 'ใช้ล่าสุด', en: 'Recent' }, { id: 'import', th: 'นำเข้าไฟล์', en: 'Import' }];
  // Rendered at the app frame (.shell keeps the operator theme): inside the library column other panels would cover it.
  return createPortal(<div className="wizard-backdrop" role="presentation" onClick={onClose}>
    <section className="wizard add-layout" role="dialog" aria-modal="true" aria-labelledby="add-layout-title" onClick={event => event.stopPropagation()}>
      <header className="wizard-head"><h2 id="add-layout-title">{th ? 'เพิ่มเลย์เอาต์' : 'Add a layout'}</h2>
        <div className="segmented-control" role="tablist">{tabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'selected' : ''} onClick={() => setTab(item.id)}>{th ? item.th : item.en}</button>)}</div>
      </header>
      <div className="wizard-body">
        {tab === 'ready' && <>
          <div className="layout-chips">{[{ id: 'all' as const, th: 'ทั้งหมด', en: 'All' }, ...LAYOUT_CATEGORIES].map(item => <button key={item.id} type="button" className={category === item.id ? 'selected' : ''} onClick={() => setCategory(item.id)}>{th ? item.th : item.en}</button>)}</div>
          <div className="wizard-layouts">{presets.map(preset => <button key={preset.id} type="button" className="wizard-choice" onClick={() => onPreset(preset.id)}><LayoutMini preset={preset} /><span>{th ? preset.name.th : preset.name.en}</span><small>{preset.count} {th ? 'ภาพต่อรอบ' : 'per round'}</small></button>)}</div>
          {presets.length === 0 && <p className="layout-empty">{th ? 'ยังไม่มีแบบสำเร็จรูปในหมวดนี้ ลองเริ่มจากหมวดทั่วไปแล้วเปลี่ยนสีได้' : 'No ready-made layouts here yet; start from General and change the colours.'}</p>}
        </>}
        {tab === 'recent' && (recent.length ? <div className="layout-grid">{recent.map(item => <button key={item.id} type="button" className="layout-card layout-card-pick" onClick={() => onOpen(item)}><span className="layout-card-thumb"><Thumb item={item} /></span><span className="layout-card-body"><strong>{item.name}</strong><small>{new Date(Math.max(Date.parse(item.updatedAt ?? '') || 0, Date.parse(item.usedAt ?? '') || 0)).toLocaleDateString(th ? 'th-TH' : 'en-GB')}</small></span></button>)}</div>
          : <p className="layout-empty">{th ? 'ยังไม่มีเลย์เอาต์ที่แก้หรือใช้ล่าสุด' : 'No recently changed or used layouts yet.'}</p>)}
        {tab === 'import' && <div className="import-options">
          <button type="button" className="import-option" onClick={() => png.current?.click()}><strong>{th ? 'ไฟล์ PNG กรอบรูป' : 'PNG frame'}</strong><span>{th ? 'ออกแบบใน Canva หรือ Photoshop แล้วเจาะช่องใส่รูปให้โปร่งใส โปรแกรมหาช่องรูปเองและเลือกขนาดกระดาษให้ (1–4 ช่อง ไม่เกิน 8 MB)' : 'Design in Canva or Photoshop with see-through photo windows; the openings and paper size are found for you (1–4 windows, up to 8 MB).'}</span></button>
          <button type="button" className="import-option" onClick={() => archive.current?.click()}><strong>{th ? 'ไฟล์เลย์เอาต์ (.json)' : 'Layout file (.json)'}</strong><span>{th ? 'ไฟล์ที่ส่งออกจาก Keepsake Studio เครื่องอื่น รวมฟอนต์ที่ใช้' : 'A file exported from another Keepsake Studio, fonts included.'}</span></button>
          <input ref={png} type="file" accept="image/png" hidden onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ''; if (file) onImportPng(file); }} />
          <input ref={archive} type="file" accept="application/json,.json" hidden onChange={event => { const file = event.target.files?.[0]; event.currentTarget.value = ''; if (file) onImportArchive(file); }} />
        </div>}
      </div>
      <footer className="wizard-foot"><button type="button" className="camera-secondary" onClick={onClose}>{th ? 'ปิด' : 'Close'}</button></footer>
    </section>
  </div>, document.querySelector('.shell') ?? document.body);
}
