import { useEffect, useRef, useState } from 'react';
import { printerReadiness } from '../shared/printer-readiness';
import { createRoot } from 'react-dom/client';
import type { AppStatus, PhotoRecord, PhotoRecoveryIssue, PhotoStorageStatus, SavedPhoto, SavedVideo, Settings, PhotoboothEvent } from '../shared/contract';
import type { LicenseSnapshot, Plan } from '../shared/license-contract';
import { type CameraStatus } from './camera/camera-adapter';
import { Icon } from './icons';
import { AccountLinkCard } from './account-link-card';
import { UpdateBanner } from './update-banner';
import { TemplatesPage } from './templates';
import { refreshFonts } from './fonts';
import { syncAccountSettings } from './account-settings-apply';
import { QuickStart } from './quick-start';
import { ShootPage } from './shoot-page';
import { PhotoEditor } from './photo-editor';
import { loadLuts } from './lut-store';
import { GuestFormSettingsSection } from './guest-form-ui';
import { AttractOverlay, AttractSettingsSection } from './attract';
import { RemoteShutterSettingsSection } from './remote-shutter';
import { installTouchGuards, NumberPad, setGuestFacing, touchActive, TouchSettingControl } from './touch';

installTouchGuards();
void loadLuts().catch(() => undefined);
import { loadGuestTemplate, syncTemplatesMirror, publishTabletFrames, chooseGuestTemplateById, GuestFramePicker, guestPickFrameEnabled, loadTemplates, type GuestTemplate } from './templates';
import { MyEventsPage } from './events';
import { cameraManager, PhotoThumb } from './ui-common';
import { CaptureSessionsPage } from './sessions';
import { CameraPanel } from './camera-panel';
import { CAPTURE_KEYS, NAV_KEYS, RETAKE_KEYS, ShortcutDialog, ShortcutList, captureKeyAction, isTypingTarget } from './shortcuts';
import { GuestDisplay } from './guest-display';
import { cameraReadinessText, ReadinessItem, ReadinessChecklist, GuestPreviewPage } from './dashboard-parts';
import { GuestEmailSettingsSection } from './guest-email';
import { RemotePauseOverlay, useRemotePause } from './remote-pause';
import { VoiceSettingsSection } from './voice-prompts';
import { DecorateSettingsSection } from './guest-decorate';
import { GuestbookRecorder, GuestbookSettingsSection, loadGuestbook } from './guestbook';
import { PrintLimitsSettings, GuestGallerySettings, PhoneCameraSettings, FtpReceiverSettings, TabletFrameSettings, AutoModeSettings, CameraUsbSettings, CameraFolderWatchSettings, KokoMemorySettings, ReportProblem, GuestExitPinSettings, GuestFramePickSettings, GuestExtraShotsSettings } from './settings-sections';
import { ReceiptSettingsBlock } from './receipt';
import { MachinePrinters } from './machine-printers';

/** Machine settings sections (UI plan U6): things that belong to this computer, not to an event. */
type MachineTab = 'general' | 'camera' | 'printer' | 'storage' | 'display' | 'pin';
const MACHINE_TABS: { id: MachineTab; th: string; en: string; hintTh: string; hintEn: string }[] = [
  { id: 'general', th: 'ทั่วไป', en: 'General', hintTh: 'ภาษา จอสัมผัส ปุ่มลัด', hintEn: 'Language, touch, shortcuts' },
  { id: 'camera', th: 'กล้อง', en: 'Camera', hintTh: 'ตรวจกล้อง รับภาพจากกล้อง', hintEn: 'Check, photo sources' },
  { id: 'printer', th: 'เครื่องพิมพ์', en: 'Printers', hintTh: 'เครื่องพิมพ์รูป ใบเสร็จ QR', hintEn: 'Photo and receipt printers' },
  { id: 'storage', th: 'ที่เก็บรูป', en: 'Photo storage', hintTh: 'โฟลเดอร์ พื้นที่ว่าง', hintEn: 'Folder, free space' },
  { id: 'display', th: 'หน้าจอ', en: 'Displays', hintTh: 'จอที่สองสำหรับแขก', hintEn: 'Second screen for guests' },
  { id: 'pin', th: 'PIN และความปลอดภัย', en: 'PIN & safety', hintTh: 'PIN ออกจากโหมดแขก', hintEn: 'Guest mode exit PIN' }
];
import { GuestScreenEditor, GuestWelcome, guestScreenVars, useGuestScreen } from './guest-screen-ui';
import { screenText } from '../shared/guest-screen';
import { EventWorkspace, EventCountdownSetting, type EventTab, type StatusLight } from './event-workspace';
import { applyEventProfile } from '../shared/event-profile';
import { BoothStatusCard } from './booth-status';

function App() {
  useEffect(() => { void refreshFonts(); }, []);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [mode, setMode] = useState<'operator' | 'guest'>('operator');
  const [exitPromptOpen, setExitPromptOpen] = useState(false);
  const [exitPinInput, setExitPinInput] = useState('');
  const [exitPinError, setExitPinError] = useState('');
  const [verifyingExitPin, setVerifyingExitPin] = useState(false);
  const exitPinInputRef = useRef<HTMLInputElement | null>(null);
  const [page, setPage] = useState('event');
  const [eventTab, setEventTab] = useState<EventTab>('capture');
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [deviceDiagnostics, setDeviceDiagnostics] = useState(false);
  const [settingsTab, setSettingsTab] = useState<MachineTab>('general');
  const [printerCount, setPrinterCount] = useState<number | null>(null);
  useEffect(() => { void window.koko.listPrintPrinters().then(list => setPrinterCount(list.length)).catch(() => setPrinterCount(null)); }, [page]);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  const [message, setMessage] = useState('');
  const [photoStorage, setPhotoStorage] = useState<PhotoStorageStatus | null>(null);
  const [recoveryIssues, setRecoveryIssues] = useState<PhotoRecoveryIssue[]>([]);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [showRecoveryDetails, setShowRecoveryDetails] = useState(false);
  const [recoveringPhotoId, setRecoveringPhotoId] = useState('');
  const [choosingStorage, setChoosingStorage] = useState(false);
  const [cameraState, setCameraState] = useState<CameraStatus>('searching');
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [editingPhoto, setEditingPhoto] = useState<PhotoRecord | null>(null);
  // Guest mode and the on-site shoot face the guests: touch layout there when touch mode is automatic.
  useEffect(() => { setGuestFacing(mode === 'guest' || page === 'shoot'); }, [mode, page]);
  const [eventData, setEventData] = useState<{ events: (PhotoboothEvent & { photoCount: number })[]; activeEventId: string | null }>({ events: [], activeEventId: null });
  const [captureSessions, setCaptureSessions] = useState<import('../shared/contract').CaptureSessionRecord[]>([]);
  const [sessionsHasMore, setSessionsHasMore] = useState(false);
  const [sessionsLoadingMore, setSessionsLoadingMore] = useState(false);
  const [guestTemplate, setGuestTemplate] = useState<GuestTemplate | null>(() => loadGuestTemplate());
  const [guestRoundBusy, setGuestRoundBusy] = useState(false);
  const [guestbookOpen, setGuestbookOpen] = useState(false);
  const guestScreen = useGuestScreen();
  const [guestStep, setGuestStep] = useState<'welcome' | 'frame' | 'camera'>('welcome');
  const guestStepNow = guestScreen.welcome.enabled ? guestStep : 'camera';
  const guestStepRef = useRef(guestStepNow); guestStepRef.current = guestStepNow;
  const roundWasBusy = useRef(false);
  // A round ended (finished or cancelled): the next guest starts at the welcome screen.
  useEffect(() => { if (guestRoundBusy) roundWasBusy.current = true; else if (roundWasBusy.current) { roundWasBusy.current = false; setGuestStep('welcome'); } }, [guestRoundBusy]);
  // Nobody started a round on the camera screen for a minute: go back to the welcome screen.
  useEffect(() => {
    if (mode !== 'guest' || guestStepNow !== 'camera' || guestRoundBusy || !guestScreen.welcome.enabled) return;
    const timer = window.setTimeout(() => setGuestStep('welcome'), 60000);
    return () => window.clearTimeout(timer);
  }, [mode, guestStepNow, guestRoundBusy, guestScreen.welcome.enabled]);
  const remote = useRemotePause({ guestMode: mode === 'guest', roundBusy: guestRoundBusy || guestbookOpen, eventId: eventData.activeEventId, eventName: eventData.events.find(item => item.id === eventData.activeEventId)?.name ?? '', cameraReady: cameraState === 'ready' });
  // Keep the on-disk copy of the templates in step (and restore it if this window's storage was wiped).
  useEffect(() => { void syncTemplatesMirror().then(restored => { if (restored) window.location.reload(); }); }, []);
  // Tablet frame chooser: keep the published list current and apply a guest's tap.
  useEffect(() => {
    publishTabletFrames();
    return window.koko.onTabletFrameChosen(id => { const chosen = chooseGuestTemplateById(id); if (chosen) { setGuestTemplate(chosen); publishTabletFrames(); } });
  }, []);
  const [guestDisplayActive, setGuestDisplayActive] = useState(false);
  const [availableGuestDisplays, setAvailableGuestDisplays] = useState<Array<{ id: number; label: string; width: number; height: number }>>([]);
  const [selectedGuestDisplayId, setSelectedGuestDisplayId] = useState<number | null>(null);
  const [galleryEventFilter, setGalleryEventFilter] = useState('all');
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [activePhoto, setActivePhoto] = useState<PhotoRecord | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const lastPhotoButton = useRef<HTMLButtonElement | null>(null);
  const modalCloseButton = useRef<HTMLButtonElement | null>(null);
  const [exportingId, setExportingId] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [hasMorePhotos, setHasMorePhotos] = useState(false);
  const [license, setLicense] = useState<LicenseSnapshot | null>(null);
  const [licenseLoading, setLicenseLoading] = useState(true);
  const [licenseKey, setLicenseKey] = useState('');
  const [activatingLicense, setActivatingLicense] = useState(false);
  const [claimingFreeLicense, setClaimingFreeLicense] = useState(false);
  const [deactivatingLicense, setDeactivatingLicense] = useState(false);
  const [licenseError, setLicenseError] = useState('');
  const [licensePlans, setLicensePlans] = useState<Plan[]>([]);
  const [licensePlansLoading, setLicensePlansLoading] = useState(false);
  const settings = status?.settings;
  const th = settings?.language !== 'en';
  useEffect(() => { document.documentElement.lang = th ? 'th' : 'en'; }, [th]);
  async function refreshEventData() { setEventData(await window.koko.listEvents()); setEventsLoaded(true); }
  // Each event keeps its own booth settings: when the active event changes, its settings are put in place.
  useEffect(() => {
    if (!eventsLoaded) return;
    if (applyEventProfile(localStorage, eventData.activeEventId)) { setGuestTemplate(loadGuestTemplate()); publishTabletFrames(); }
  }, [eventsLoaded, eventData.activeEventId]);
  async function openGuestDisplay() {
    try {
      const displays = await window.koko.listDisplays();
      const guestDisplays = displays.filter(item => !item.current);
      setAvailableGuestDisplays(guestDisplays);
      const display = guestDisplays.find(item => item.id === selectedGuestDisplayId) ?? guestDisplays[0];
      if (!display) { setMessage(th ? 'เชื่อมต่อจอที่สองก่อนเปิดหน้าจอแขก' : 'Connect a second display before opening the guest screen.'); return; }
      await window.koko.openGuestDisplay(display.id);
      setGuestDisplayActive(true);
      setMessage(th ? `เปิดหน้าจอแขกบน ${display.label} แล้ว` : `Guest display opened on ${display.label}.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : (th ? 'เปิดหน้าจอแขกไม่สำเร็จ' : 'Could not open the guest display.')); }
  }
  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      void window.koko.listDisplays().then(displays => {
        if (!mounted) return;
        const guestDisplays = displays.filter(item => !item.current);
        setAvailableGuestDisplays(guestDisplays);
        setSelectedGuestDisplayId(current => current !== null && guestDisplays.some(item => item.id === current) ? current : guestDisplays[0]?.id ?? null);
      }).catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 2500);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);
  useEffect(() => {
    let mounted = true;
    const refresh = () => { void window.koko.isGuestDisplayOpen().then(open => { if (mounted) setGuestDisplayActive(open); }).catch(() => undefined); };
    refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);
  // Booth settings chosen on the website (per account): on start, then every 5 minutes.
  useEffect(() => { void syncAccountSettings(); const timer = window.setInterval(() => void syncAccountSettings(), 5 * 60_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { window.koko.getStatus().then(next => { setStatus(next); if (next.guestModeActive) { setPage('studio'); setMode('guest'); } }).catch(() => setMessage('Unable to load app status')); }, []);
  useEffect(() => window.koko.onOperatorAccessRequest(() => { setPage('studio'); setMode('guest'); requestGuestExit(); }), []);
  useEffect(() => { window.koko.getPhotoStorageStatus().then(setPhotoStorage).catch(() => setMessage('Unable to load photo storage status')); }, []);
  useEffect(() => window.koko.onCameraFolderPhotoImport(({ fileName, photo }) => {
    setMessage(th ? `นำเข้าภาพจากกล้องแล้ว: ${fileName}` : `Camera photo imported: ${fileName}`);
    if (page === 'gallery' || page === 'studio' || page === 'templates' || page === 'printing') {
      const limit = page === 'studio' ? 6 : 100;
      const eventId = page === 'gallery' ? (galleryEventFilter === 'all' ? undefined : galleryEventFilter === 'unassigned' ? null : galleryEventFilter) : undefined;
      void window.koko.listPhotos(0, limit, eventId).then(result => { setPhotos(result); setHasMorePhotos(page === 'gallery' && result.length === limit); }).catch(() => undefined);
    } else if (photo.eventId === eventData.activeEventId) setPhotos(current => [photo, ...current.filter(item => item.id !== photo.id)]);
  }), [page, galleryEventFilter, eventData.activeEventId, th]);
  useEffect(() => { void refreshEventData().catch(() => setMessage('Could not load local events')); }, []);
  useEffect(() => {
    if (page !== 'sessions') return;
    let mounted = true;
    window.koko.listCaptureSessions(100, 0).then(items => { if (mounted) { setCaptureSessions(items); setSessionsHasMore(items.length === 100); } })
      .catch(() => { if (mounted) setMessage(th ? 'โหลดประวัติรอบถ่ายไม่สำเร็จ' : 'Could not load capture sessions.'); });
    return () => { mounted = false; };
  }, [page, th]);
  useEffect(() => { cameraManager.enumerateDevices().then(() => setCameraState(cameraManager.getStatus())).catch(() => setCameraState('error')); }, []);
  useEffect(() => {
    let mounted = true;
    window.koko.getLicenseStatus().then(value => { if (mounted) setLicense(value); })
      .catch(() => { if (mounted) setLicense({ state: 'server_error', checkedAt: null, expiresAt: null, offlineUntil: null, features: [] }); })
      .finally(() => { if (mounted) setLicenseLoading(false); });
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    if (page !== 'account') return;
    let mounted = true;
    setLicensePlansLoading(true);
    window.koko.getLicensePlans().then(value => { if (mounted) setLicensePlans(value); })
      .catch(() => { if (mounted) setLicensePlans([]); })
      .finally(() => { if (mounted) setLicensePlansLoading(false); });
    return () => { mounted = false; };
  }, [page]);
  useEffect(() => {
    if (page !== 'gallery' && page !== 'studio' && page !== 'templates' && page !== 'printing') return;
    const limit = page === 'studio' ? 6 : 100;
    const eventId = page === 'studio' ? eventData.activeEventId : page === 'gallery' ? (galleryEventFilter === 'all' ? undefined : galleryEventFilter === 'unassigned' ? null : galleryEventFilter) : undefined;
    let mounted = true;
    setLibraryLoading(true);
    setLibraryError('');
    window.koko.listPhotos(0, limit, eventId).then(result => {
      if (!mounted) return;
      setPhotos(result);
      setHasMorePhotos(page === 'gallery' && result.length === limit);
    }).catch(() => { if (mounted) setLibraryError(th ? 'เปิดคลังภาพไม่สำเร็จ โปรดตรวจสอบโฟลเดอร์จัดเก็บ' : 'Could not load photos. Check the configured storage folder.'); })
      .finally(() => { if (mounted) setLibraryLoading(false); });
    return () => { mounted = false; };
  }, [page, th, eventData.activeEventId, galleryEventFilter]);
  useEffect(() => {
    if (page !== 'gallery' || !photoStorage?.configured) return;
    let mounted = true;
    setRecoveryLoading(true);
    window.koko.inspectPhotoRecovery().then(items => { if (mounted) setRecoveryIssues(items); })
      .catch(() => { if (mounted) setRecoveryIssues([{ kind: 'storage-unavailable', id: null }]); })
      .finally(() => { if (mounted) setRecoveryLoading(false); });
    return () => { mounted = false; };
  }, [page, photoStorage?.configured]);
  useEffect(() => {
    if (!activePhoto) { setPreviewUrl(''); setPreviewError(''); return; }
    let mounted = true;
    let objectUrl = '';
    setPreviewError('');
    requestAnimationFrame(() => modalCloseButton.current?.focus());
    window.koko.readPhoto(activePhoto.id).then(result => {
      if (!mounted) return;
      const jpeg = Uint8Array.from(result.jpegBytes);
      objectUrl = URL.createObjectURL(new Blob([jpeg.buffer], { type: 'image/jpeg' }));
      setPreviewUrl(objectUrl);
    }).catch(() => { if (mounted) setPreviewError(th ? 'เปิดภาพนี้ไม่ได้ ไฟล์อาจหายหรือข้อมูลไม่ตรงกับดัชนี' : 'This photo could not be opened. The file may be missing or damaged.'); });
    return () => { mounted = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [activePhoto, th]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const lastKeyAt = useRef(0);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && shortcutsOpen) { event.preventDefault(); setShortcutsOpen(false); return; }
      if (event.key === 'Escape') {
        // Owner's choice: Esc on the operator's keyboard leaves Guest mode without the PIN; the on-screen button still asks for it.
        if (mode === 'guest') { event.preventDefault(); event.stopPropagation(); void leaveGuestMode().catch(() => setMessage(th ? 'ออกจากโหมดแขกไม่สำเร็จ' : 'Could not leave Guest mode.')); return; }
        if (activePhoto) { setActivePhoto(null); requestAnimationFrame(() => lastPhotoButton.current?.focus()); return; }
        return;
      }
      if (isTypingTarget(event.target) || exitPromptOpen) return;
      if (mode === 'operator') {
        if ((event.key === '?' || event.key === 'F1') && !event.ctrlKey) { event.preventDefault(); setShortcutsOpen(true); return; }
        if (event.key === 'F11') { event.preventDefault(); void window.koko.toggleFullscreen(); return; }
        if (event.ctrlKey && !event.shiftKey && !event.altKey && NAV_KEYS[event.code]) { event.preventDefault(); go(NAV_KEYS[event.code]); return; }
        if (event.ctrlKey && event.code === 'KeyG') { event.preventDefault(); void guest(); return; }
      }
      if (page !== 'studio' || shortcutsOpen || activePhoto) return;
      const capture = (CAPTURE_KEYS as readonly string[]).includes(event.code) || (event.key === 'Enter' && !event.code);
      // Retake keys only in guest mode: on the operator screen a stray Backspace/R must not throw away a round.
      const retake = mode === 'guest' && (RETAKE_KEYS as readonly string[]).includes(event.code);
      if (!capture && !retake) return;
      // A capture key on the welcome or frame screen moves the guest on instead of shooting straight away.
      if (mode === 'guest' && capture && guestStepRef.current !== 'camera') {
        const next = document.querySelector<HTMLButtonElement>(guestStepRef.current === 'welcome' ? '.guest-welcome-layer .gs-start' : '.guest-frame-step .guest-frame-picker-row button.on, .guest-frame-step .guest-frame-picker-row button');
        if (next) { event.preventDefault(); lastKeyAt.current = Date.now(); next.click(); }
        return;
      }
      // A held button or a bouncing switch repeats the key: one press = one action.
      if (event.repeat || Date.now() - lastKeyAt.current < 700) { event.preventDefault(); return; }
      // Focused buttons would also react to Space/Enter themselves; take over so the key does exactly one thing.
      const target = retake ? document.querySelector<HTMLButtonElement>('.review-retake:not(:disabled)') : captureKeyAction(document);
      if (!target) return;
      event.preventDefault(); lastKeyAt.current = Date.now(); target.click();
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [activePhoto, mode, page, exitPromptOpen, shortcutsOpen]);
  useEffect(() => { if (exitPromptOpen && !touchActive()) requestAnimationFrame(() => exitPinInputRef.current?.focus()); }, [exitPromptOpen]);
  async function leaveGuestMode() {
    await window.koko.setGuestModeActive(false);
    setExitPromptOpen(false); setExitPinInput(''); setExitPinError(''); setMode('operator'); await window.koko.setFullscreen(false);
  }
  function requestGuestExit() { setExitPromptOpen(true); setExitPinInput(''); setExitPinError(''); }
  async function confirmGuestExit() {
    if (verifyingExitPin || exitPinInput.length < 4) return;
    setVerifyingExitPin(true); setExitPinError('');
    try {
      const accepted = await window.koko.verifyGuestExitPin(exitPinInput);
      if (!accepted) { setExitPinError(th ? 'PIN ไม่ถูกต้อง หรือถูกพักชั่วคราว' : 'Incorrect PIN or temporarily locked.'); return; }
      await leaveGuestMode();
    } catch { setExitPinError(th ? 'ตรวจสอบ PIN ไม่สำเร็จ โปรดลองอีกครั้ง' : 'Could not verify the PIN. Try again.'); }
    finally { setVerifyingExitPin(false); }
  }
  async function update(next: Settings) {
    try { const saved = await window.koko.saveSettings(next); setStatus(old => old && { ...old, settings: saved }); setMessage(th ? 'บันทึกการตั้งค่าแล้ว' : 'Settings saved'); }
    catch { setMessage(th ? 'บันทึกการตั้งค่าไม่สำเร็จ' : 'Could not save settings'); }
  }
  async function choosePhotoStorage() {
    setChoosingStorage(true);
    try {
      const next = await window.koko.choosePhotoStorage();
      setPhotoStorage(next);
      setMessage(next.configured ? (th ? 'ตั้งค่าโฟลเดอร์เก็บภาพแล้ว' : 'Photo storage folder is ready') : (th ? 'ยกเลิกการเลือกโฟลเดอร์' : 'Folder selection cancelled'));
    } catch { setMessage(th ? 'ตั้งค่าโฟลเดอร์ไม่สำเร็จ โปรดตรวจสอบสิทธิ์และพื้นที่ว่าง' : 'Could not configure this folder. Check access and free space.'); }
    finally { setChoosingStorage(false); }
  }
  async function openPhotoStorageFolder() {
    try {
      if (!photoStorage?.configured) { openSettings('storage'); setMessage(th ? 'เลือกโฟลเดอร์เก็บภาพก่อน' : 'Choose a photo folder first'); return; }
      await window.koko.openPhotoStorage();
    } catch { setMessage(th ? 'เปิดโฟลเดอร์ภาพไม่สำเร็จ' : 'Could not open the photo folder'); }
  }
  async function exportPhoto(photo: PhotoRecord) {
    setExportingId(photo.id);
    try {
      const exported = await window.koko.exportPhoto(photo.id);
      if (exported) setMessage(th ? 'ส่งออกภาพแล้ว' : 'Photo exported');
    } catch { setMessage(th ? 'ส่งออกภาพไม่สำเร็จ โปรดลองอีกครั้ง' : 'Could not export the photo. Try again.'); }
    finally { setExportingId(''); }
  }
  async function loadMorePhotos() {
    setLibraryLoading(true);
    try {
      const selectedEvent = galleryEventFilter === 'all' ? undefined : galleryEventFilter === 'unassigned' ? null : galleryEventFilter;
      const next = await window.koko.listPhotos(photos.length, 100, selectedEvent);
      setPhotos(old => [...old, ...next]);
      setHasMorePhotos(next.length === 100);
    } catch { setLibraryError(th ? 'โหลดภาพเพิ่มเติมไม่สำเร็จ' : 'Could not load more photos.'); }
    finally { setLibraryLoading(false); }
  }
  async function loadMoreSessions() {
    if (sessionsLoadingMore || !sessionsHasMore) return;
    setSessionsLoadingMore(true);
    try {
      const next = await window.koko.listCaptureSessions(100, captureSessions.length);
      setCaptureSessions(current => {
        const known = new Set(current.map(item => item.id));
        return [...current, ...next.filter(item => !known.has(item.id))];
      });
      setSessionsHasMore(next.length === 100);
    } catch { setMessage(th ? 'โหลดประวัติเพิ่มเติมไม่สำเร็จ' : 'Could not load more capture sessions.'); }
    finally { setSessionsLoadingMore(false); }
  }
  async function importRecoveredPhoto(id: string) {
    setRecoveringPhotoId(id);
    try {
      const imported = await window.koko.importRecoveredPhoto(id);
      if (!imported) return;
      const filter = galleryEventFilter === 'all' ? undefined : galleryEventFilter === 'unassigned' ? null : galleryEventFilter;
      const [items, storage, latest] = await Promise.all([
        window.koko.inspectPhotoRecovery(), window.koko.getPhotoStorageStatus(), window.koko.listPhotos(0, 100, filter)
      ]);
      setRecoveryIssues(items); setPhotoStorage(storage); setPhotos(latest); setHasMorePhotos(latest.length === 100);
      setMessage(th ? 'นำภาพเข้าคลังแล้ว โดยไม่ผูกกับงานใด' : 'Recovered photo imported without an event assignment.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (th ? 'กู้คืนภาพไม่สำเร็จ' : 'Could not import the recovered photo.'));
    } finally { setRecoveringPhotoId(''); }
  }
  async function quarantineRecoveryItem(kind: 'incomplete-write' | 'index-temp', token: string) {
    setRecoveringPhotoId(token);
    try {
      const moved = await window.koko.quarantineRecoveryItem(kind, token);
      if (!moved) return;
      const [items, storage] = await Promise.all([window.koko.inspectPhotoRecovery(), window.koko.getPhotoStorageStatus()]);
      setRecoveryIssues(items); setPhotoStorage(storage);
      setMessage(th ? 'ย้ายไฟล์ไป recovery-quarantine แล้ว โดยเก็บไฟล์ไว้' : 'Temporary file moved to recovery-quarantine and preserved.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (th ? 'ย้ายไฟล์ไปกักกันไม่สำเร็จ' : 'Could not quarantine the file.'));
    } finally { setRecoveringPhotoId(''); }
  }
  async function rebuildPhotoIndex() {
    setRecoveringPhotoId('rebuild-index');
    try {
      const count = await window.koko.rebuildPhotoIndex();
      if (count === null) return;
      const filter = galleryEventFilter === 'all' ? undefined : galleryEventFilter === 'unassigned' ? null : galleryEventFilter;
      const [items, storage, latest, events] = await Promise.all([
        window.koko.inspectPhotoRecovery(), window.koko.getPhotoStorageStatus(), window.koko.listPhotos(0, 100, filter), window.koko.listEvents()
      ]);
      setRecoveryIssues(items); setPhotoStorage(storage); setPhotos(latest); setHasMorePhotos(latest.length === 100); setEventData(events); setEventsLoaded(true);
      setMessage(th ? `สร้างดัชนีใหม่แล้ว กู้คืน ${count} ภาพโดยไม่ผูกกับงาน` : `Index rebuilt. Recovered ${count} photo(s) without event assignments.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (th ? 'สร้างดัชนีคลังภาพใหม่ไม่สำเร็จ' : 'Could not rebuild the photo library index.'));
    } finally { setRecoveringPhotoId(''); }
  }
  async function handleCaptureSaved(photo: SavedPhoto) {
    setMessage(th ? 'บันทึกภาพสำเร็จ' : 'Photo saved successfully');
    setPhotoStorage(await window.koko.getPhotoStorageStatus());
    const latest = await window.koko.listPhotos(0, 6, eventData.activeEventId);
    setPhotos(latest);
    void refreshEventData().catch(() => setMessage(th ? 'บันทึกภาพแล้ว แต่โหลดข้อมูลงาน ไม่สำเร็จ' : 'Photo saved, but event counts could not be refreshed.'));
    if (!latest.some(item => item.id === photo.id)) setMessage(th ? 'บันทึกภาพแล้ว แต่โหลดตัวอย่างภาพไม่สำเร็จ' : 'Photo saved, but its preview could not be loaded.');
  }
  async function deletePhoto(photo: PhotoRecord) {
    setDeletingId(photo.id);
    try {
      const removed = await window.koko.deletePhoto(photo.id);
      if (!removed) return;
      setPhotos(current => current.filter(item => item.id !== photo.id));
      setPhotoStorage(await window.koko.getPhotoStorageStatus());
      void refreshEventData().catch(() => undefined);
      setActivePhoto(null);
      setMessage(th ? 'ย้ายภาพไปถังขยะแล้ว' : 'Photo moved to system Trash');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (th ? 'ย้ายภาพไปถังขยะไม่สำเร็จ' : 'Could not move this photo to Trash'));
    } finally { setDeletingId(''); }
  }
  async function activateLicense() {
    setActivatingLicense(true);
    setLicenseError('');
    try {
      const result = await window.koko.activateLicense(licenseKey);
      setLicense(result);
      setLicenseKey('');
    } catch (error) {
      setLicenseError(error instanceof Error ? error.message : (th ? 'เปิดใช้งานไม่สำเร็จ' : 'License activation failed'));
    } finally { setActivatingLicense(false); }
  }
  async function claimFreeLicense() {
    setClaimingFreeLicense(true);
    setLicenseError('');
    try {
      const result = await window.koko.claimFreeLicense();
      setLicense(result);
    } catch (error) {
      setLicenseError(error instanceof Error ? error.message : (th ? 'รับสิทธิ์ Free ไม่สำเร็จ' : 'Could not claim the Free license'));
    } finally { setClaimingFreeLicense(false); }
  }
  async function deactivateLicense() {
    setDeactivatingLicense(true);
    setLicenseError('');
    try {
      await window.koko.deactivateLicense();
      setLicense(await window.koko.getLicenseStatus());
      setMessage(th ? 'ยกเลิกการผูกอุปกรณ์กับสิทธิ์ใช้งานแล้ว' : 'This device was deactivated from the license');
    } catch (error) {
      setLicenseError(error instanceof Error ? error.message : (th ? 'ยกเลิกอุปกรณ์ไม่สำเร็จ' : 'Could not deactivate this device'));
    } finally { setDeactivatingLicense(false); }
  }
  function closePhotoPreview() {
    setActivePhoto(null);
    requestAnimationFrame(() => lastPhotoButton.current?.focus());
  }
  async function guest() {
    if (!status?.guestExitPinConfigured) {
      setMessage(th ? 'ตั้ง PIN ออกจากโหมดแขกก่อนเริ่มใช้งาน' : 'Set a Guest mode exit PIN before starting.');
      openSettings('pin');
      return;
    }
    if (licenseLoading || (license?.state !== 'active' && license?.state !== 'offline_grace') || !license.features.includes('capture')) {
      setMessage(th ? 'ต้องตรวจสอบสิทธิ์ใช้งานก่อนเริ่มโหมดแขก' : 'Verify the capture license before starting Guest mode.');
      go('account');
      return;
    }
    if (!photoStorage?.configured) {
      setMessage(th ? 'เลือกโฟลเดอร์เก็บภาพก่อนเริ่มโหมดแขก' : 'Choose a photo storage folder before starting Guest mode.');
      openSettings('storage');
      return;
    }
    try { await window.koko.setGuestModeActive(true); }
    catch { setMessage(th ? 'เปิดโหมดแขกไม่สำเร็จ' : 'Could not enter Guest mode.'); return; }
    setPage('studio');
    setGuestStep('welcome');
    setMode('guest');
    await window.koko.setFullscreen(true);
  }
  // Guest flow (UI plan U4): welcome -> frame (when guests may pick one) -> camera, and back to welcome after each round.
  function startGuestRound() {
    if (guestPickFrameEnabled() && loadTemplates().length > 1) setGuestStep('frame'); else beginGuestCamera();
  }
  function beginGuestCamera() {
    setGuestStep('camera');
    if (!guestScreen.capture.autoStart) return;
    // The camera may still be connecting: press the shutter as soon as it can be pressed (give up after 15 s).
    const started = Date.now();
    const press = () => {
      if (guestStepRef.current !== 'camera') return;
      const disc = document.querySelector<HTMLButtonElement>('.guest-camera-panel .capture-disc');
      if (disc && !disc.disabled) { disc.click(); return; }
      if (Date.now() - started < 15000) window.setTimeout(press, 250);
    };
    window.setTimeout(press, 300);
  }
  async function handleVideoSaved(_video: SavedVideo) {
    setMessage(th ? 'บันทึกวิดีโอลงเครื่องแล้ว' : 'Video saved to this computer');
    if (page === 'sessions') {
      const sessions = await window.koko.listCaptureSessions(100, 0);
      setCaptureSessions(sessions); setSessionsHasMore(sessions.length === 100);
    }
  }
  const navItems = [
    { id: 'events', group: 'event', icon: 'calendar', th: 'งานของฉัน', en: 'My events' },
    { id: 'sessions', group: 'event', icon: 'image', th: 'ผลงาน', en: 'Results' },
    { id: 'gallery', group: 'deliver', icon: 'image', th: 'แกลเลอรี', en: 'Gallery' },
    { id: 'settings', group: 'system', icon: 'settings', th: 'ตั้งค่าเครื่อง', en: 'This computer' }
  ] as const;
  const navGroups = [
    { id: 'event', th: 'งาน', en: 'EVENTS' },
    { id: 'system', th: 'ระบบ', en: 'SYSTEM' }
  ] as const;
  const subTabs: Record<string, readonly { id: string; th: string; en: string }[]> = {
    sessions: [{ id: 'sessions', th: 'รอบถ่าย', en: 'Sessions' }, { id: 'gallery', th: 'แกลเลอรี', en: 'Gallery' }]
  };
  const navParent: Record<string, string> = { gallery: 'sessions', event: 'events', shoot: 'events', studio: 'events' };
  const navActive = navParent[page] ?? page;
  const tabGroup = subTabs[navActive];
  const title = navItems.find(item => item.id === page);
  const captureLicensed = (license?.state === 'active' || license?.state === 'offline_grace') && Boolean(license?.features.includes('capture'));
  const printLicensed = (license?.state === 'active' || license?.state === 'offline_grace') && Boolean(license?.features.includes('printing'));
  const eventReadiness: ReadinessItem[] = [
    { title: th ? 'โฟลเดอร์เก็บภาพ' : 'Photo folder', detail: '', state: photoStorage?.configured ? 'ready' : 'todo', action: th ? 'เลือกโฟลเดอร์' : 'Choose', onClick: () => openSettings('storage'), blocking: true },
    { title: th ? 'เปิดใช้งานโปรแกรม' : 'Activation', detail: '', state: captureLicensed ? 'ready' : 'todo', action: th ? 'เปิดใช้งาน' : 'Activate', onClick: () => go('account'), blocking: true },
    { title: th ? 'PIN ออกจากโหมดแขก' : 'Guest exit PIN', detail: '', state: status?.guestExitPinConfigured ? 'ready' : 'todo', action: th ? 'ตั้ง PIN' : 'Set PIN', onClick: () => openSettings('pin'), blocking: true },
    { title: th ? 'เฟรมของงาน' : 'Event frame', detail: '', state: guestTemplate ? 'ready' : 'todo', action: th ? 'เลือกเฟรม' : 'Choose', onClick: () => go('templates') }
  ];
  const statusLights: StatusLight[] = [
    { label: th ? 'กล้อง' : 'Camera', state: cameraState === 'ready' || cameraState === 'detected' ? 'good' : ['searching', 'connecting', 'busy'].includes(cameraState) ? 'warn' : 'bad', detail: cameraReadinessText(cameraState, th), onClick: () => openSettings('camera') },
    { label: th ? 'เครื่องพิมพ์' : 'Printer', state: printerCount ? 'good' : 'warn', detail: th ? printerReadiness(printerCount).detail.th : printerReadiness(printerCount).detail.en, onClick: () => openSettings('printer') },
    { label: online ? (th ? 'ออนไลน์' : 'Online') : (th ? 'ออฟไลน์' : 'Offline'), state: online ? 'good' : 'warn', detail: online ? (th ? 'ต่ออินเทอร์เน็ตอยู่ รูปอัปโหลดทันที' : 'Connected; photos upload right away.') : (th ? 'ไม่มีอินเทอร์เน็ต ถ่ายต่อได้ รูปจะอัปโหลดเมื่อต่อเน็ตได้' : 'No internet. Keep shooting; photos upload when it is back.') }
  ];
  const guestWords = screenText(guestScreen, th, { eventName: eventData.events.find(item => item.id === eventData.activeEventId)?.name ?? null, photoCount: guestTemplate?.count ?? 1 });
  const machineLink = <p className="event-machine-link">{th ? 'กล้อง ช่องทางรับภาพ และ PIN เป็นของเครื่องนี้ ตั้งได้ที่ ' : 'Cameras, photo sources and the PIN belong to this computer: '}<button className="text-link" onClick={() => go('settings')}>{th ? 'ตั้งค่าเครื่อง →' : 'This computer →'}</button></p>;
  const eventTabBody = eventTab === 'capture' ? <><EventCountdownSetting th={th} /><VoiceSettingsSection th={th} /><GuestbookSettingsSection th={th} eventId={eventData.activeEventId} /><AutoModeSettings th={th} onMessage={setMessage} /><GuestExtraShotsSettings th={th} />{machineLink}</>
    : eventTab === 'templates' ? <><TemplatesPage photos={photos} th={th} onMessage={setMessage} onUseTemplate={setGuestTemplate} printEnabled={false} /><h2 className="event-section-title">{th ? 'ตัวเลือกกรอบสำหรับแขก' : 'Frame options for guests'}</h2><GuestFramePickSettings th={th} /><DecorateSettingsSection th={th} /><TabletFrameSettings th={th} onMessage={setMessage} /></>
    : eventTab === 'share' ? <><GuestEmailSettingsSection th={th} /><GuestGallerySettings th={th} storageReady={Boolean(photoStorage?.configured)} onMessage={setMessage} /><KokoMemorySettings th={th} onMessage={setMessage} /><ReceiptSettingsBlock th={th} event={eventData.events.find(item => item.id === eventData.activeEventId) ?? null} /></>
    : eventTab === 'print' ? <><PrintLimitsSettings th={th} activeEventId={eventData.activeEventId} activeEventName={eventData.events.find(item => item.id === eventData.activeEventId)?.name ?? null} onMessage={setMessage} />{printLicensed ? <TemplatesPage photos={photos} th={th} onMessage={setMessage} onUseTemplate={setGuestTemplate} printEnabled /> : <section className="storage-settings"><div><strong>{th ? 'การพิมพ์ต้องเปิดใช้งานโปรแกรมก่อน' : 'Printing needs an active license'}</strong><p>{th ? 'ไปที่บัญชีเพื่อเปิดใช้งาน แล้วกลับมาตั้งเครื่องพิมพ์ที่นี่' : 'Activate on the Account page, then set up the printer here.'}</p></div><button className="camera-secondary" onClick={() => go('account')}>{th ? 'ไปที่บัญชี' : 'Account'}</button></section>}</>
    : eventTab === 'screen' ? <><GuestScreenEditor th={th} eventName={eventData.events.find(item => item.id === eventData.activeEventId)?.name ?? ''} template={guestTemplate} /><h2 className="event-section-title">{th ? 'จอที่สองและจอวนเรียกแขก' : 'Second display and attract screen'}</h2><GuestPreviewPage th={th} active={guestDisplayActive} displays={availableGuestDisplays} selectedDisplayId={selectedGuestDisplayId} onSelectDisplay={setSelectedGuestDisplayId} onOpenDisplay={() => void openGuestDisplay()} onCloseDisplay={() => void window.koko.closeGuestDisplay().then(() => setGuestDisplayActive(false))} onGuestMode={() => void guest()} /><AttractSettingsSection th={th} onMessage={setMessage} /></>
    : eventTab === 'form' ? <GuestFormSettingsSection th={th} onMessage={setMessage} />
    : null;
  // Old page ids (templates, printing, guest view, start) now live as tabs of the event.
  const LEGACY_EVENT_TABS: Record<string, EventTab> = { templates: 'templates', printing: 'print', 'guest-preview': 'screen' };
  const go = (next: string) => {
    if (LEGACY_EVENT_TABS[next]) { setEventTab(LEGACY_EVENT_TABS[next]); next = 'event'; }
    if (next === 'start' || next === 'dashboard') next = 'event';
    setPage(next); setMode('operator');
  };
  /** Opens machine settings at one section (from "not ready" buttons and status lights). */
  function openSettings(tab: MachineTab) { setSettingsTab(tab); setDeviceDiagnostics(false); go('settings'); }
  async function openEvent(id: string) {
    try { await window.koko.setActiveEvent(id); await refreshEventData(); setEventTab('info'); go('event'); }
    catch { setMessage(th ? 'เปิดงานไม่สำเร็จ' : 'Could not open the event.'); }
  }
  const activeEvent = eventData.events.find(item => item.id === eventData.activeEventId) ?? null;
  const readinessItems: ReadinessItem[] = [
    { title: th ? 'งานอีเวนต์' : 'Event', detail: activeEvent ? activeEvent.name : (th ? 'เลือกหรือสร้างงานก่อนเริ่มรอบถ่าย' : 'Choose or create an event for this session.'), state: activeEvent ? 'ready' : 'todo', action: activeEvent ? (th ? 'เปลี่ยนงาน' : 'Change event') : (th ? 'เลือกงาน' : 'Choose event'), onClick: () => go('events') },
    { title: th ? 'กล้อง' : 'Camera', detail: cameraReadinessText(cameraState, th), state: cameraState === 'ready' ? 'ready' : 'todo', action: th ? 'ตรวจสอบ' : 'Check camera', onClick: () => { setDeviceDiagnostics(true); go('settings'); } },
    { title: th ? 'พื้นที่เก็บภาพ' : 'Photo storage', detail: photoStorage?.configured ? (photoStorage.directoryName ?? (th ? 'ตั้งค่าแล้ว' : 'Configured')) : (th ? 'เลือกโฟลเดอร์ปลายทางในเครื่อง' : 'Choose a local destination folder.'), state: photoStorage?.configured ? 'ready' : 'todo', action: photoStorage?.configured ? (th ? 'ดูการตั้งค่า' : 'Review') : (th ? 'ตั้งค่า' : 'Set up'), onClick: () => go('settings') },
    { title: th ? 'เทมเพลต Keepsake' : 'Keepsake template', detail: guestTemplate ? guestTemplate.name : (th ? 'เลือกกรอบและรูปแบบสำหรับงานนี้' : 'Choose the frame and layout for this event.'), state: guestTemplate ? 'ready' : 'todo', action: guestTemplate ? (th ? 'แก้ไข' : 'Edit') : (th ? 'เลือกเทมเพลต' : 'Choose template'), onClick: () => go('templates') },
    { title: th ? 'อัลบั้มและ QR' : 'Album & QR', detail: license?.state === 'active' ? (th ? 'เปิดใช้งานแล้ว พร้อมสร้างลิงก์หลังอัปโหลดจบรอบ' : 'License is active; the link is created after upload.') : (th ? 'ต้องเปิดใช้งานก่อนอัปโหลดอัลบั้ม' : 'An active license is needed to upload albums.'), state: license?.state === 'active' ? 'ready' : 'todo', action: license?.state === 'active' ? (th ? 'ดูบัญชี' : 'Account') : (th ? 'เปิดใช้งาน' : 'Connect license'), onClick: () => go('account') },
    { title: th ? 'หน้าจอแขก' : 'Guest display', detail: guestDisplayActive ? (th ? 'กำลังแสดงบนจอที่สอง' : 'Showing on the second display.') : availableGuestDisplays.length ? (th ? 'พบจอที่สอง เปิดใช้ได้ตามต้องการ' : 'A second display is available when needed.') : (th ? 'ต่อจอที่สองเมื่ออยากแสดงภาพแยกให้แขก' : 'Connect a second screen when you want a separate guest view.'), state: guestDisplayActive ? 'ready' : 'optional', action: guestDisplayActive ? (th ? 'เปิดจออีกครั้ง' : 'Focus display') : (th ? 'เปิดจอแขก' : 'Open display'), onClick: () => void openGuestDisplay() },
    { title: th ? 'จัดภาพและพิมพ์' : 'Compose & print', detail: (th ? 'เลือกภาพ จัดวาง แล้วพิมพ์ · ' : 'Arrange photos, then print. ') + (th ? printerReadiness(printerCount).detail.th : printerReadiness(printerCount).detail.en), state: printerReadiness(printerCount).state, action: th ? 'เปิดการพิมพ์' : 'Print setup', onClick: () => go('printing') }
  ];
  const requiredFeature = page === 'studio' ? 'capture' : null;
  const hasRequiredFeature = requiredFeature !== null && license?.features.includes(requiredFeature);
  const gated = requiredFeature !== null && (licenseLoading || (license?.state !== 'active' && license?.state !== 'offline_grace') || !hasRequiredFeature);
  const diagnostics = page === 'settings' && deviceDiagnostics;
  const statusLabel: Record<CameraStatus, string> = { searching: th ? 'กำลังตรวจสอบ' : 'Checking', detected: th ? 'พบกล้อง' : 'Camera found', 'not-found': th ? 'ไม่พบกล้อง' : 'No camera', connecting: th ? 'กำลังเชื่อมต่อ' : 'Connecting', ready: th ? 'พร้อมใช้งาน' : 'Ready', 'permission-denied': th ? 'ต้องอนุญาตใช้กล้อง' : 'Permission needed', busy: th ? 'กล้องกำลังถูกใช้งาน' : 'Camera is in use', disconnected: th ? 'กล้องหลุดการเชื่อมต่อ' : 'Disconnected', error: th ? 'ตรวจสอบกล้อง' : 'Needs attention' };
  const pageName = page === 'event' ? (activeEvent?.name ?? (th ? 'งานของฉัน' : 'My events')) : page === 'studio' ? (th ? 'ทดสอบกล้อง / ถ่ายเอง' : 'Camera test / manual capture') : page === 'shoot' ? (th ? 'ถ่ายโดยช่างภาพ' : 'Photographer mode') : page === 'dashboard' ? (th ? 'แดชบอร์ด' : 'Dashboard') : page === 'account' ? (th ? 'บัญชีและสิทธิ์ใช้งาน' : 'Account & License') : title ? (th ? title.th : title.en) : (th ? 'ศูนย์ช่วยเหลือ' : 'Help Center');
  return <div lang={th ? 'th' : 'en'} className={`${settings?.highContrast ? 'app contrast' : 'app'} ${page === 'studio' ? 'is-studio' : ''} ${window.koko.isMacOS ? 'macos' : ''} ${mode === 'guest' ? 'guest-themed-app' : ''}`} style={mode === 'guest' ? guestScreenVars(guestScreen) : undefined}>
    {mode === 'operator' ? <div className="shell">
      <aside className="sidebar"><button className="brand brand-button" onClick={() => go('dashboard')} aria-label="Keepsake Studio Dashboard"><img className="brand-symbol" src="./koko-studio-mark.png" alt="" /><span className="brand-lockup"><span className="brand-wordmark" lang="en">Keepsake</span><small>STUDIO · BY KOKO MEMORY</small></span></button>
        <nav aria-label="Main navigation">{navGroups.map(group => <div className="nav-group" key={group.id}><p className="side-label">{th ? group.th : group.en}</p>{navItems.filter(item => item.group === group.id && !navParent[item.id]).map(item => <button key={item.id} className={navActive === item.id ? 'active' : ''} onClick={() => go(item.id)} title={th ? item.th : item.en}><span className="nav-icon"><Icon name={item.icon} size={18} /></span><span>{th ? item.th : item.en}</span></button>)}</div>)}</nav>
        <div className="sidebar-bottom"><div className="sidebar-license"><span className={`license-dot ${license?.state === 'active' || license?.state === 'offline_grace' ? 'good' : ''}`} /><span>{licenseLoading ? (th ? 'กำลังตรวจสอบสิทธิ์ใช้งาน' : 'Checking license') : license?.state === 'active' ? (th ? 'เปิดใช้งานแล้ว' : 'License active') : license?.state === 'offline_grace' ? 'Offline grace' : (th ? 'ยังไม่ได้เปิดใช้งาน' : 'License not active')}</span></div><button className={`sidebar-account ${page === 'account' ? 'active' : ''}`} onClick={() => go('account')} title={th ? 'บัญชีและสิทธิ์ใช้งาน' : 'Account & License'}><span className="nav-icon"><Icon name="user" size={17} /></span><span>{th ? 'บัญชี' : 'Account'}</span><Icon name="chevron" size={14} /></button><div className="edition-meta"><span>{license?.state === 'active' ? (th ? 'เปิดใช้งานแล้ว' : 'LICENSED EDITION') : (th ? 'ยังไม่เปิดใช้งาน' : 'DESKTOP EDITION')}</span><small>v{status?.version ?? '…'}</small></div></div>
      </aside>
      <div className="workspace"><header className="topbar"><div className="topbar-title"><span className="crumb">Keepsake</span><span className="crumb-sep">/</span><span>{pageName}</span></div><div className="topbar-actions"><span className={`camera-top-status ${cameraState === 'ready' ? 'good' : ''}`}><i />{cameraState === 'ready' ? 'LIVE' : statusLabel[cameraState]}</span><button className="topbar-settings" onClick={() => go('settings')} title={th ? 'ตั้งค่า' : 'Settings'} aria-label={th ? 'ตั้งค่า' : 'Settings'}><Icon name="settings" size={18} /></button><button className="topbar-account" onClick={() => go('account')}><Icon name="user" size={17} />{th ? 'บัญชี' : 'Account'}</button><span className={`license-chip ${license?.state === 'active' || license?.state === 'offline_grace' ? 'is-active' : ''}`}><span />{licenseLoading ? (th ? 'กำลังตรวจสอบ' : 'Checking') : license?.state === 'active' ? (th ? 'ใช้งานได้' : 'ACTIVE') : license?.state === 'offline_grace' ? (th ? 'ออฟไลน์ (ผ่อนผัน)' : 'OFFLINE GRACE') : license?.state === 'expired' ? (th ? 'หมดอายุ' : 'EXPIRED') : license?.state === 'revoked' ? (th ? 'ถูกเพิกถอน' : 'REVOKED') : license?.state === 'device_limit' ? (th ? 'ครบจำนวนเครื่อง' : 'DEVICE LIMIT') : (th ? 'ยังไม่เปิดใช้' : 'UNLICENSED')}</span></div></header>
        <main className={`page-content ${page === 'studio' ? 'studio-page' : ''}`}><UpdateBanner th={th} />{tabGroup && <div className="segmented-control sub-tabs" role="tablist">{tabGroup.map(tab => <button key={tab.id} role="tab" aria-selected={page === tab.id} className={page === tab.id ? 'selected' : ''} onClick={() => go(tab.id)}>{th ? tab.th : tab.en}</button>)}</div>}{page === 'event' && activeEvent ? <EventWorkspace th={th} events={eventData.events} activeEventId={eventData.activeEventId} tab={eventTab} onTab={setEventTab} readiness={eventReadiness} lights={statusLights} template={guestTemplate} onRefresh={refreshEventData} onMessage={setMessage} onStartBooth={() => void guest()} onShoot={() => go('shoot')} onTestCapture={() => go('studio')} onAllEvents={() => go('events')}>{eventTabBody}</EventWorkspace> : page === 'dashboard' ? <>
          <div className="welcome-row"><div><p className="eyebrow">{th ? 'ยินดีต้อนรับสู่ Keepsake Studio' : 'WELCOME TO KEEPSAKE STUDIO'}</p><h1>{th ? 'พร้อมสร้างช่วงเวลาพิเศษหรือยัง?' : 'Ready to make something memorable?'}</h1><p className="lead">{th ? 'ตั้งค่าพื้นฐานให้พร้อม แล้วเริ่มต้นเซสชันถ่ายภาพของคุณ' : 'Get your setup ready and start a new photo session.'}</p></div><div className="welcome-actions"><button className="camera-secondary" onClick={() => void guest()}>{th ? 'เริ่มโหมดแขก' : 'Start Guest mode'}</button><button className="primary start-button" onClick={() => go('studio')}><span>＋</span>{th ? 'เริ่มเซสชัน' : 'Start Session'}<span>→</span></button></div></div>
          <ReadinessChecklist items={readinessItems} th={th} />
          <section className="dashboard-cards"><article className="summary-card camera-summary"><div className="card-heading"><div><span className="card-icon pink">◎</span><span><small>{th ? 'สถานะอุปกรณ์' : 'DEVICE STATUS'}</small><h2>{th ? 'กล้อง' : 'Camera'}</h2></span></div><span className={`status-dot ${cameraState === 'ready' || cameraState === 'detected' ? 'good' : ''}`}>{statusLabel[cameraState]}</span></div><p>{cameraState === 'ready' ? (th ? 'กล้องพร้อมแล้ว ดูภาพตัวอย่างได้ในการตรวจสอบอุปกรณ์' : 'Camera is ready. Open diagnostics to preview it.') : (cameraState === 'detected' ? (th ? 'พบกล้องแล้ว เปิดการตรวจสอบอุปกรณ์เพื่อดูภาพตัวอย่างก่อนเริ่ม' : 'A camera was found. Open diagnostics to check its preview before you start.') : cameraState === 'searching' || cameraState === 'connecting' ? (th ? 'กำลังตรวจสอบกล้อง' : 'Checking for cameras…') : (cameraState === 'permission-denied' ? (th ? 'ระบบบล็อกการเข้าถึงกล้อง เปิดสิทธิ์กล้องให้แอปในการตั้งค่า Windows แล้วตรวจสอบอีกครั้ง' : 'Camera access is blocked. Allow camera access for this app in Windows settings, then check again.') : cameraState === 'busy' ? (th ? 'โปรแกรมอื่นกำลังใช้กล้องอยู่ ปิดโปรแกรมนั้นแล้วลองใหม่' : 'Another program is using the camera. Close it and try again.') : cameraState === 'disconnected' ? (th ? 'กล้องถูกถอดออก เสียบกล้องกลับแล้วตรวจสอบอุปกรณ์' : 'The camera was unplugged. Reconnect it, then open Device Diagnostics.') : cameraState === 'error' ? (th ? 'กล้องรายงานข้อผิดพลาด เปิดการตรวจสอบอุปกรณ์เพื่อดูรายละเอียด' : 'The camera reported an error. Open Device Diagnostics for details.') : (th ? 'เชื่อมต่อกล้องก่อนเริ่มใช้งาน' : 'Connect a camera before starting a session.')))}</p><button className="text-link" onClick={() => { setDeviceDiagnostics(true); go('settings'); }}>{th ? 'ตรวจสอบอุปกรณ์' : 'Device Diagnostics'} <span>→</span></button></article>
          <article className="summary-card license-summary"><div className="card-heading"><div><span className="card-icon violet">✦</span><span><small>{th ? 'บัญชีของคุณ' : 'YOUR ACCOUNT'}</small><h2>{th ? 'สถานะสิทธิ์ใช้งาน' : 'License status'}</h2></span></div><span className={`status-dot ${license?.state === 'active' ? 'good' : 'neutral'}`}>{licenseLoading ? (th ? 'กำลังตรวจสอบ' : 'Checking') : license?.state === 'active' ? (th ? 'ใช้งานได้' : 'Active') : license?.state === 'offline_grace' ? (th ? 'ช่วงใช้งานไม่ต่อเน็ต' : 'Offline grace') : license?.state === 'expired' ? (th ? 'หมดอายุ' : 'Expired') : license?.state === 'device_limit' ? (th ? 'เกินจำนวนเครื่อง' : 'Device limit') : license?.state === 'revoked' ? (th ? 'ถูกเพิกถอน' : 'Revoked') : (th ? 'ตรวจสอบไม่ได้' : 'Unverified')}</span></div><p>{license?.state === 'active' ? (th ? 'ตรวจสอบสิทธิ์ใช้งานแล้ว' : 'License was verified with the service.') : license?.state === 'offline_grace' ? (th ? `ใช้งานในเครื่องได้ถึง ${license.offlineUntil ?? '—'}` : `Local use allowed until ${license.offlineUntil ?? '—'}`) : (th ? 'ยังยืนยันสิทธิ์ใช้งานไม่ได้' : 'Entitlement cannot currently be verified by the licensing service.')}</p><button className="text-link" onClick={() => go('account')}>{th ? 'ดูบัญชีและสิทธิ์ใช้งาน' : 'Account & license'} <span>→</span></button></article>
          <article className="summary-card storage-summary"><div className="card-heading"><div><span className="card-icon blue">▧</span><span><small>{th ? 'จัดเก็บในเครื่อง' : 'LOCAL STORAGE'}</small><h2>{th ? 'คลังภาพ' : 'Photo library'}</h2></span></div><span className={`status-dot ${photoStorage?.configured ? 'good' : 'neutral'}`}>{photoStorage?.configured ? (th ? 'พร้อมใช้งาน' : 'Ready') : (th ? 'ตั้งค่าโฟลเดอร์' : 'Set up folder')}</span></div><p>{photoStorage?.configured ? (th ? `เก็บภาพ ${photoStorage.photoCount} ภาพใน ${photoStorage.directoryName}` : `${photoStorage.photoCount} photo(s) in ${photoStorage.directoryName}`) : (th ? 'ตั้งค่าโฟลเดอร์จัดเก็บก่อนเริ่มถ่ายภาพ' : 'Choose a storage folder before capturing photos.')}</p><button className="text-link" onClick={() => go('settings')}>{th ? 'ตั้งค่าพื้นที่จัดเก็บ' : 'Storage settings'} <span>→</span></button></article>
          <BoothStatusCard th={th} onOpenSettings={() => go('settings')} /></section>
        </> : gated ? <section className="gate-card"><div className="gate-symbol">K</div><p className="eyebrow">{th ? 'Keepsake / ' + (page === 'studio' ? 'สตูดิโอถ่ายภาพ' : 'การพิมพ์') : 'Keepsake / ' + (page === 'studio' ? 'CAPTURE STUDIO' : 'PRINTING')}</p><h1>{licenseLoading ? (th ? 'กำลังตรวจสอบสิทธิ์ใช้งาน' : 'Checking your license') : license?.state === 'expired' ? (th ? 'สิทธิ์ใช้งานหมดอายุแล้ว' : 'Your license has expired') : license?.state === 'revoked' ? (th ? 'สิทธิ์ใช้งานนี้ถูกเพิกถอน' : 'This license was revoked') : license?.state === 'device_limit' ? (th ? 'ใช้ครบจำนวนเครื่องแล้ว' : 'Device limit reached') : (th ? 'ต้องตรวจสอบสิทธิ์ใช้งานก่อนใช้งาน' : 'License verification required')}</h1><p className="lead">{licenseLoading ? (th ? 'กำลังตรวจสอบสิทธิ์ใช้งาน' : 'Verifying your entitlement with the licensing service.') : license?.state === 'expired' ? (th ? 'ต่ออายุสิทธิ์ใช้งานเพื่อเริ่มเซสชันใหม่ ภาพเดิมยังอยู่ในคลังภาพและส่งออกได้' : 'Renew your license to start new sessions. Existing photos remain available in Gallery.') : license?.state === 'revoked' ? (th ? 'ติดต่อผู้ดูแลบัญชีหรือฝ่ายช่วยเหลือ ภาพที่บันทึกไว้ยังเปิดได้' : 'Contact your account administrator or support. Saved photos remain accessible.') : license?.state === 'device_limit' ? (th ? 'ปิดใช้งานอุปกรณ์อื่นในบัญชี หรือดูวิธีจัดการอุปกรณ์' : 'Deactivate another device on your account or review device management.') : (th ? 'ยังยืนยันสิทธิ์ไม่ได้ ตรวจว่าเครื่องต่ออินเทอร์เน็ตอยู่ แล้วกดลองใหม่ที่หน้าบัญชีและสิทธิ์ใช้งาน (เมื่อเปิดใช้งานแล้ว ใช้ถ่ายภาพต่อได้โดยไม่ต้องมีอินเทอร์เน็ตนาน 3 วัน การเปิดใช้งานครั้งแรกต้องออนไลน์)' : 'Your license could not be checked. Make sure this computer is online, then retry from Account & License. Once activated, the booth keeps working offline for 3 days; the first activation needs internet.')}</p><div className="inline-error"><span>●</span>{th ? `สถานะ: ${licenseLoading ? 'กำลังตรวจสอบ' : ({ server_error: 'ติดต่อเซิร์ฟเวอร์สิทธิ์ใช้งานไม่ได้', unlicensed: 'ยังไม่ได้เปิดใช้งานสิทธิ์ใช้งาน', unauthenticated: 'ยังไม่ได้เข้าสู่ระบบ' } as Record<string, string>)[license?.state ?? 'server_error'] ?? license?.state}` : `Status: ${licenseLoading ? 'loading' : license?.state ?? 'server_error'}`}</div><button className="primary" onClick={() => go('account')}>{th ? 'ไปที่บัญชีและสิทธิ์ใช้งาน' : 'Go to Account & License'}</button>{!licenseLoading && <button className="text-link gate-secondary" onClick={() => go('gallery')}>{th ? 'เปิดคลังภาพและกู้คืน' : 'Open Gallery & recovery'} →</button>}</section>
        : page === 'shoot' ? <ShootPage th={th} storageReady={Boolean(photoStorage?.configured)} onCapture={photo => handleCaptureSaved(photo)} onOpenTemplates={() => go('templates')} onOpenPrinting={() => go('printing')} eventId={eventData.activeEventId} eventName={eventData.events.find(item => item.id === eventData.activeEventId)?.name ?? null} receiptMessage={eventData.events.find(item => item.id === eventData.activeEventId)?.receiptMessage ?? null} guestDisplayActive={guestDisplayActive} onOpenGuestDisplay={() => void openGuestDisplay()} />
        : page === 'studio' ? <><div className="studio-heading"><div><h1 lang={th ? 'th' : 'en'}>{th ? 'ถ่ายภาพ' : 'Capture Studio'}</h1><p className="studio-tagline">{th ? 'เก็บภาพช่วงเวลาที่มีความหมาย' : 'CAPTURE MORE THAN MEMORIES'}</p></div></div><CameraPanel th={th} onStatus={setCameraState} onCapture={photo => void handleCaptureSaved(photo)} onVideoCapture={video => void handleVideoSaved(video)} storageReady={Boolean(photoStorage?.configured)} storageName={photoStorage?.directoryName} activeEventId={eventData.activeEventId} activeEventName={eventData.events.find(item => item.id === eventData.activeEventId)?.name ?? null} activeReceiptMessage={eventData.events.find(item => item.id === eventData.activeEventId)?.receiptMessage ?? null} photos={photos} onOpenPhoto={photo => setActivePhoto(photo)} onDeletePhoto={photo => void deletePhoto(photo)} onExportPhoto={photo => void exportPhoto(photo)} onOpenStorage={() => void openPhotoStorageFolder()} onOpenGallery={() => go('gallery')} onOpenPrint={() => go('printing')} onOpenGuestDisplay={() => void openGuestDisplay()} guestDisplayActive={guestDisplayActive} availableGuestDisplays={availableGuestDisplays} selectedGuestDisplayId={selectedGuestDisplayId} onSelectGuestDisplay={setSelectedGuestDisplayId} onOpenSettings={() => { setDeviceDiagnostics(true); go('settings'); }} /></>
        : page === 'settings' ? <><h1>{diagnostics ? (th ? 'ตรวจสอบอุปกรณ์' : 'Device Diagnostics') : (th ? 'ตั้งค่าเครื่องนี้' : 'This computer')}</h1><p className="lead">{diagnostics ? (th ? 'ตรวจสอบการเชื่อมต่อและภาพตัวอย่างกล้อง' : 'Check camera connectivity and preview.') : (th ? 'จัดการประสบการณ์และพื้นที่จัดเก็บบนอุปกรณ์นี้' : 'Manage your app experience and local storage.')}</p>{diagnostics ? <><button className="back-link" onClick={() => setDeviceDiagnostics(false)}>← {th ? 'กลับไปตั้งค่า' : 'Back to settings'}</button><CameraPanel th={th} onStatus={setCameraState} /></> : <><p className="event-machine-link">{th ? 'หน้านี้คือสิ่งที่เป็นของเครื่องนี้ ส่วนเฟรม ฟอร์ม การแชร์ การพิมพ์ และจอแขก ตั้งแยกตามงานที่หน้า ' : 'Frames, form, sharing, printing and the guest screen are set per event on '}<button className="text-link" onClick={() => go('events')}>{th ? 'งานของฉัน →' : 'My events →'}</button></p>
          <div className="event-body machine-settings"><nav className="event-sections" role="tablist" aria-orientation="vertical" aria-label={th ? 'หมวดการตั้งค่า' : 'Setting groups'}>{MACHINE_TABS.map(item => <button key={item.id} type="button" role="tab" aria-selected={settingsTab === item.id} className={settingsTab === item.id ? 'selected' : ''} onClick={() => setSettingsTab(item.id)}><span>{th ? item.th : item.en}</span><small>{th ? item.hintTh : item.hintEn}</small></button>)}</nav><div className="event-tab-body" key={settingsTab}>
          {settingsTab === 'general' && <><section className="settings"><label>{th ? 'ภาษา' : 'Language'}<select value={settings?.language ?? 'th'} onChange={e => settings && void update({ ...settings, language: e.target.value as 'th' | 'en' })}><option value="th">ไทย</option><option value="en">English</option></select></label><label className="switch"><span>{th ? 'หน้าจอคอนทราสต์สูง' : 'High-contrast screen'}<small>{th ? 'ตัวหนังสือและเส้นขอบเข้มขึ้น อ่านง่ายเมื่อจอโดนแสงจ้า' : 'Darker text and borders, easier to read in bright light'}</small></span><input type="checkbox" checked={settings?.highContrast ?? false} onChange={e => settings && void update({ ...settings, highContrast: e.target.checked })}/></label><TouchSettingControl th={th} /><label className="switch"><span>{th ? 'เปิดเต็มหน้าจอเมื่อเริ่มแอป' : 'Start in fullscreen'}<small>{th ? 'กด Esc เพื่อออกจากเต็มหน้าจอ' : 'Press Esc to exit fullscreen'}</small></span><input type="checkbox" checked={settings?.fullscreen ?? false} onChange={e => settings && void update({ ...settings, fullscreen: e.target.checked })}/></label></section><section className="settings-shortcuts"><h2>{th ? 'คีย์ลัดและปุ่มกดไร้สาย' : 'Shortcuts and wireless buttons'}</h2><ShortcutList th={th} /></section></>}
          {settingsTab === 'camera' && <><section className="diagnostics-link"><div><strong>{th ? 'การวินิจฉัยอุปกรณ์' : 'Device diagnostics'}</strong><p>{th ? 'ตรวจสอบกล้องและสิทธิ์การเข้าถึง' : 'Inspect cameras and device permissions.'}</p></div><button className="camera-secondary" onClick={() => { setDeviceDiagnostics(true); setMessage(''); }}> {th ? 'เปิดการวินิจฉัย' : 'Open diagnostics'} →</button></section><RemoteShutterSettingsSection th={th} onMessage={setMessage} />
          <PhoneCameraSettings th={th} storageReady={Boolean(photoStorage?.configured)} onMessage={setMessage} />
          <FtpReceiverSettings th={th} storageReady={Boolean(photoStorage?.configured)} onMessage={setMessage} />
          <CameraUsbSettings th={th} storageReady={Boolean(photoStorage?.configured)} onMessage={setMessage} />
          <CameraFolderWatchSettings th={th} storageReady={Boolean(photoStorage?.configured)} onMessage={setMessage} /></>}
          {settingsTab === 'printer' && <><MachinePrinters th={th} onOpenEventPrint={() => go('printing')} /><ReceiptSettingsBlock th={th} event={eventData.events.find(item => item.id === eventData.activeEventId) ?? null} /></>}
          {settingsTab === 'storage' && <><section className="storage-settings"><div><strong>{th ? 'โฟลเดอร์เก็บภาพ' : 'Photo storage folder'}</strong><p>{photoStorage?.configured ? (th ? 'เลือกแล้ว: ' + photoStorage.directoryName : 'Selected: ' + photoStorage.directoryName) : (th ? 'ยังไม่ได้เลือกโฟลเดอร์' : 'No folder selected')}</p>{photoStorage?.configured && <small>{th ? 'บันทึกแล้ว ' + photoStorage.photoCount + ' ภาพ' : photoStorage.photoCount + ' saved photo(s)'}{photoStorage.needsAttention && <span className="storage-warning">{th ? ' · ต้องตรวจสอบไฟล์กู้คืน ' + photoStorage.pendingRecovery + ' รายการ' : ' · Recovery needs attention (' + photoStorage.pendingRecovery + ')'}</span>}</small>}</div><button className="camera-secondary" onClick={() => void choosePhotoStorage()} disabled={choosingStorage}>{choosingStorage ? (th ? 'กำลังเลือก…' : 'Choosing…') : (th ? 'เลือกโฟลเดอร์' : 'Choose folder')}</button>{!photoStorage?.configured && <p>{th ? 'ภาพจะไม่ถูกบันทึกจนกว่าจะเลือกโฟลเดอร์นี้' : 'Photos will not be saved until a folder is selected.'}</p>}</section></>}
          {settingsTab === 'display' && <GuestPreviewPage th={th} active={guestDisplayActive} displays={availableGuestDisplays} selectedDisplayId={selectedGuestDisplayId} onSelectDisplay={setSelectedGuestDisplayId} onOpenDisplay={() => void openGuestDisplay()} onCloseDisplay={() => void window.koko.closeGuestDisplay().then(() => setGuestDisplayActive(false))} onGuestMode={() => void guest()} />}
          {settingsTab === 'pin' && <><GuestExitPinSettings th={th} configured={status?.guestExitPinConfigured ?? false} onConfigured={value => setStatus(old => old && { ...old, guestExitPinConfigured: value })} onMessage={setMessage} /></>}
          </div></div>
</>}</>
        : page === 'account' ? <><h1>{th ? 'บัญชีและสิทธิ์ใช้งาน' : 'Account & License'}</h1><p className="lead">{th ? 'รับสิทธิ์ Free สำหรับอุปกรณ์นี้ หรือใส่รหัสเปิดใช้งานที่ได้จาก KOKO MEMORY' : 'Claim the Free plan for this device or activate a KOKO MEMORY license.'}</p><section className="account-state"><div className="account-state-icon">◉</div><div><span className={`status-dot ${license?.state === 'active' ? 'good' : 'neutral'}`}>{licenseLoading ? (th ? 'กำลังตรวจสอบ' : 'Checking') : licenseStateText(license?.state, th)}</span><h2>{license?.state === 'active' ? (th ? 'เปิดใช้งานแล้ว' : 'License active') : license?.state === 'offline_grace' ? (th ? 'ใช้งานแบบไม่ต่อเน็ตได้ชั่วคราว' : 'Offline grace is active') : license?.state === 'expired' ? (th ? 'สิทธิ์ใช้งานหมดอายุ' : 'License expired') : license?.state === 'device_limit' ? (th ? 'ใช้ครบจำนวนเครื่องแล้ว' : 'Device limit reached') : license?.state === 'revoked' ? (th ? 'สิทธิ์ใช้งานถูกเพิกถอน' : 'License revoked') : (th ? 'ยังยืนยันสิทธิ์ไม่ได้' : 'Entitlement is unverified')}</h2><p>{license?.state === 'active' || license?.state === 'offline_grace' ? (th ? `ใช้ได้: ${license.features.map(f => featureText(f, th)).join(' · ') || '—'}` : `Includes: ${license.features.map(f => featureText(f, th)).join(' · ') || '—'}`) : (th ? 'กดรับสิทธิ์ Free หรือใส่รหัสเปิดใช้งานด้านล่างเพื่อเริ่มใช้งาน' : 'Claim the Free plan or enter a license key below to start.')}</p><p className="muted">{th ? `หมดอายุ: ${license?.expiresAt ? shortDate(license.expiresAt, th) : 'ไม่มีวันหมดอายุ'} · ใช้ได้โดยไม่ต่อเน็ตถึง ${license?.offlineUntil ? shortDate(license.offlineUntil, th) : '—'}` : `Expires: ${license?.expiresAt ? shortDate(license.expiresAt, th) : 'never'} · Works offline until ${license?.offlineUntil ? shortDate(license.offlineUntil, th) : '—'}`}</p></div></section>{!['active', 'offline_grace'].includes(String(license?.state)) && <section className="activate-card free-plan-card"><h2>{th ? 'ใช้ฟรีบนอุปกรณ์นี้' : 'Use Keepsake Free on this device'}</h2><p>{th ? 'ใช้งานถ่ายภาพ เทมเพลต และพิมพ์ในเครื่องได้ ไม่รวมอัลบั้มคลาวด์ จำนวน 1 อุปกรณ์' : 'Includes local capture, templates, and printing on one device. Cloud albums are not included.'}</p><button className="primary" type="button" onClick={() => void claimFreeLicense()} disabled={claimingFreeLicense || license?.state === 'active' || license?.state === 'offline_grace'}>{claimingFreeLicense ? (th ? 'กำลังรับสิทธิ์…' : 'Claiming…') : (th ? 'รับสิทธิ์ Free' : 'Claim Free license')}</button></section>}<AccountLinkCard th={th} canLink={license?.state === 'active'} onLinked={setLicense} /><section className="activate-card"><h2>{th ? 'ใส่รหัสเปิดใช้งาน' : 'Activate a license key'}</h2><p>{th ? 'ใส่รหัสเปิดใช้งานที่ได้รับหลังซื้อแพ็กเกจ ต้องต่ออินเทอร์เน็ตตอนเปิดใช้ครั้งแรก' : 'Enter the license key you received after buying a plan. The first activation needs the internet.'}</p><form onSubmit={event => { event.preventDefault(); void activateLicense(); }}><label>{th ? 'รหัสเปิดใช้งาน' : 'License key'}<input value={licenseKey} onChange={event => setLicenseKey(event.target.value)} autoComplete="off" spellCheck={false} maxLength={256} placeholder="KOKO-XXXX-XXXX-XXXX" /></label><button className="primary" type="submit" disabled={activatingLicense || licenseKey.trim().length < 8}>{activatingLicense ? (th ? 'กำลังตรวจสอบ…' : 'Verifying…') : (th ? 'ตรวจสอบและเปิดใช้' : 'Verify & activate')}</button></form>{licenseError && <p className="activation-error" role="alert">{licenseError}</p>}</section><section className="plan-state"><div><span className="card-icon violet">✦</span><h2>{th ? 'แพ็กเกจ' : 'Available plans'}</h2><p>{licensePlansLoading ? (th ? 'กำลังโหลดแพ็กเกจ…' : 'Loading plans…') : licensePlans.length ? (th ? 'ราคาล่าสุดจากระบบ KOKO MEMORY ซื้อหรือต่ออายุได้ที่หน้าบัญชีบนเว็บ' : 'Latest prices from KOKO MEMORY. Buy or renew on your account page on the web.') : (th ? 'ตอนนี้โหลดแพ็กเกจไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่' : 'Plans could not be loaded. Check the internet and try again.')}</p>{licensePlans.map(plan => <p className="muted" key={plan.id}>{plan.name} · {(plan.amountMinor / 100).toLocaleString(th ? 'th-TH' : 'en-US', { style: 'currency', currency: plan.currency })} · {plan.deviceLimit} {th ? 'อุปกรณ์' : 'devices'}</p>)}</div><span className={`status-dot ${licensePlans.length ? 'good' : 'neutral'}`}>{licensePlansLoading ? (th ? 'กำลังโหลด' : 'Loading') : licensePlans.length ? (th ? 'ล่าสุด' : 'Latest') : (th ? 'ไม่พร้อมใช้งาน' : 'Unavailable')}</span></section><div className="account-links"><button onClick={() => go('help')}>{th ? 'ศูนย์ช่วยเหลือ' : 'Help Center'} <span>→</span></button><button onClick={() => go('gallery')}>{th ? 'คลังภาพและการกู้คืน' : 'Photo access & recovery'} <span>→</span></button>{license?.state === 'active' && <button disabled={deactivatingLicense} onClick={() => void deactivateLicense()}>{deactivatingLicense ? (th ? 'กำลังยกเลิก…' : 'Deactivating…') : (th ? 'ยกเลิกการผูกอุปกรณ์นี้' : 'Deactivate this device')} <span>↗</span></button>}</div></>
        : page === 'help' ? <><h1>{th ? 'ศูนย์ช่วยเหลือ' : 'Help Center'}</h1><p className="lead">{th ? 'แนวทางช่วยเหลือในเครื่อง' : 'Local support information.'}</p><section className="account-state"><div className="account-state-icon">?</div><div><h2>{th ? 'ต้องการความช่วยเหลือ?' : 'Need help?'}</h2><p>{th ? 'ตรวจสอบกล้องและพื้นที่จัดเก็บได้ที่ ตั้งค่า > ตรวจสอบอุปกรณ์ และ ตั้งค่าแอป หากมีปัญหาให้บันทึกข้อความผิดพลาดที่เห็นไว้สำหรับทีมสนับสนุน' : 'Check your camera in Settings > Device Diagnostics and review your storage settings. Keep any error message for support.'}</p></div></section><ReportProblem th={th} /></>
        : page === 'gallery' ? <><div className="gallery-title-row"><div><h1>{th ? 'คลังภาพ' : 'Gallery'}</h1><p className="lead">{th ? 'ภาพที่บันทึกไว้ในเครื่องนี้ ใช้งานได้แม้ยังไม่เปิดใช้งานหรือไม่มีอินเทอร์เน็ต' : 'Photos saved on this device remain available without a license or internet connection.'}</p></div><span className="gallery-count">{photos.length}{hasMorePhotos ? '+' : ''} {th ? 'ภาพ' : 'photos'}</span></div>
          <div className="gallery-event-filter"><label>{th ? 'แสดงภาพ' : 'Show photos'}<select value={galleryEventFilter} onChange={event => setGalleryEventFilter(event.target.value)}><option value="all">{th ? 'ทุกงาน' : 'All photos'}</option><option value="unassigned">{th ? 'ยังไม่ผูกกับงาน' : 'Unassigned'}</option>{eventData.events.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{eventData.activeEventId && <span>{th ? 'งานที่กำลังถ่าย' : 'Active capture event'}: {eventData.events.find(item => item.id === eventData.activeEventId)?.name}</span>}</div>{(photoStorage?.needsAttention || recoveryIssues.length > 0) && <div className="recovery-banner"><span>!</span><div className="recovery-copy"><strong>{th ? 'ต้องตรวจสอบพื้นที่จัดเก็บ' : 'Storage needs attention'}</strong><small>{th ? `พบรายการตรวจสอบ ${recoveryIssues.length || photoStorage?.pendingRecovery || 0} รายการ ภาพที่สมบูรณ์ยังเปิดและส่งออกได้` : `${recoveryIssues.length || photoStorage?.pendingRecovery || 0} item(s) need review. Verified photos remain available for viewing and export.`}</small>{showRecoveryDetails && <div className="recovery-details" aria-live="polite">{recoveryLoading ? <span>{th ? 'กำลังตรวจสอบ…' : 'Inspecting storage…'}</span> : recoveryIssues.length ? recoveryIssues.slice(0, 20).map((issue, index) => <div key={`${issue.kind}-${issue.id ?? index}`}><strong>{issue.kind === 'orphan-photo' ? (th ? 'พบ JPEG ที่ยังไม่อยู่ในคลัง' : 'Unindexed JPEG found') : issue.kind === 'incomplete-write' ? (th ? 'พบไฟล์เขียนไม่สมบูรณ์' : 'Incomplete photo write') : issue.kind === 'index-temp' ? (th ? 'พบไฟล์ดัชนีชั่วคราว' : 'Temporary index file') : issue.kind === 'missing-photo' ? (th ? 'ไม่พบไฟล์ของภาพในคลัง' : 'Library photo file is missing or has changed') : issue.kind === 'invalid-index' ? (th ? 'ดัชนีคลังภาพเสียหาย' : 'Photo index is invalid') : (th ? 'เปิดพื้นที่จัดเก็บไม่ได้' : 'Storage could not be inspected')}</strong>{issue.id && <code>{issue.id}</code>}{issue.kind === 'orphan-photo' && issue.id && <button type="button" onClick={() => void importRecoveredPhoto(issue.id!)} disabled={recoveringPhotoId === issue.id}>{recoveringPhotoId === issue.id ? (th ? 'กำลังตรวจ…' : 'Checking…') : (th ? 'ตรวจและนำเข้า' : 'Verify & import')}</button>}{(issue.kind === 'incomplete-write' || issue.kind === 'index-temp') && issue.token && <button type="button" onClick={() => void quarantineRecoveryItem(issue.kind as 'incomplete-write' | 'index-temp', issue.token!)} disabled={recoveringPhotoId === issue.token}>{recoveringPhotoId === issue.token ? (th ? 'กำลังย้าย…' : 'Moving…') : (th ? 'ย้ายไปกักกัน' : 'Quarantine')}</button>}{issue.kind === 'invalid-index' && <button type="button" onClick={() => void rebuildPhotoIndex()} disabled={recoveringPhotoId === 'rebuild-index'}>{recoveringPhotoId === 'rebuild-index' ? (th ? 'กำลังสร้าง…' : 'Rebuilding…') : (th ? 'ตรวจและสร้างดัชนีใหม่' : 'Verify & rebuild index')}</button>}</div>) : <span>{th ? 'ไม่พบรายการกู้คืนที่ต้องดำเนินการ' : 'No recovery items were found.'}</span>}{recoveryIssues.length > 20 && <span>{th ? `แสดง 20 จาก ${recoveryIssues.length} รายการ` : `Showing 20 of ${recoveryIssues.length} items`}</span>}<small>{th ? 'ดัชนีเดิมและไฟล์ชั่วคราวจะถูกเก็บใน recovery-quarantine ภาพที่กู้คืนจะไม่ผูกกับงานใด' : 'The original index and temporary files are preserved in recovery-quarantine. Rebuilt photos remain unassigned to events.'}</small></div>}</div><button onClick={() => setShowRecoveryDetails(value => !value)}>{showRecoveryDetails ? (th ? 'ซ่อน' : 'Hide') : (th ? 'ตรวจรายการ' : 'Inspect items')} {showRecoveryDetails ? '↑' : '→'}</button></div>}
          {libraryLoading && photos.length === 0 ? <section className="empty-state"><span className="loading-mark">◌</span><h2>{th ? 'กำลังโหลดคลังภาพ' : 'Loading your library'}</h2><p>{th ? 'กำลังตรวจสอบรายการภาพที่บันทึกไว้' : 'Checking your locally saved photos.'}</p></section> : libraryError ? <section className="empty-state error-state"><span>!</span><h2>{th ? 'เปิดคลังภาพไม่ได้' : 'Library unavailable'}</h2><p>{libraryError}</p><button className="camera-secondary" onClick={() => { setLibraryError(''); setPage('dashboard'); setTimeout(() => setPage('gallery'), 0); }}>{th ? 'ลองอีกครั้ง' : 'Try again'}</button></section> : photos.length === 0 ? <section className="empty-state"><span>▧</span><h2>{th ? 'ยังไม่มีภาพที่บันทึกไว้' : 'No saved photos yet'}</h2><p>{photoStorage?.configured ? (th ? 'ภาพที่บันทึกสำเร็จจะแสดงที่นี่ ภาพจะอยู่ในโฟลเดอร์จัดเก็บของคุณ' : 'Photos that are saved successfully will appear here and remain in your selected storage folder.') : (th ? 'เลือกโฟลเดอร์จัดเก็บเพื่อเตรียมพื้นที่สำหรับภาพของคุณ' : 'Choose a storage folder to prepare a place for your photos.')}</p><button className="camera-secondary" onClick={() => go('settings')}>{th ? 'ตั้งค่าพื้นที่จัดเก็บ' : 'Storage settings'} →</button></section> : <><div className="photo-grid">{photos.map(photo => <article className="photo-card" key={photo.id}><button className="photo-thumb" onClick={event => { lastPhotoButton.current = event.currentTarget; setActivePhoto(photo); }} aria-label={th ? 'เปิดดูภาพ' : 'Preview photo'}><PhotoThumb photo={photo} /><small>{photo.width} × {photo.height}</small></button><div className="photo-info"><strong>{new Date(photo.savedAt).toLocaleString(th ? 'th-TH' : 'en-US')}</strong><small>{(photo.byteLength / 1024 / 1024).toFixed(1)} MB · JPEG</small><button className="export-button" onClick={() => void exportPhoto(photo)} disabled={exportingId === photo.id}>{exportingId === photo.id ? (th ? 'กำลังส่งออก…' : 'Exporting…') : (th ? 'ส่งออกภาพ' : 'Export photo')} ↓</button></div></article>)}</div>{hasMorePhotos && <div className="load-more"><button className="camera-secondary" onClick={() => void loadMorePhotos()} disabled={libraryLoading}>{libraryLoading ? (th ? 'กำลังโหลด…' : 'Loading…') : (th ? 'โหลดภาพเพิ่มเติม' : 'Load more photos')}</button></div>}</>}
        </> : page === 'sessions' ? <CaptureSessionsPage sessions={captureSessions} th={th} onOpenPhoto={photo => setActivePhoto(photo)} onLoadMore={() => void loadMoreSessions()} hasMore={sessionsHasMore} loadingMore={sessionsLoadingMore} onRoundsChanged={() => void window.koko.listCaptureSessions(100, 0).then(items => { setCaptureSessions(items); setSessionsHasMore(items.length === 100); }).catch(() => undefined)} /> : page === 'events' || page === 'event' ? <MyEventsPage events={eventData.events} activeEventId={eventData.activeEventId} onRefresh={refreshEventData} onMessage={setMessage} th={th} onOpen={id => void openEvent(id)} onTemplateChosen={template => { setGuestTemplate(template); publishTabletFrames(); }} /> : null}
        </main>{activePhoto && <div className="photo-modal-backdrop" role="presentation" onClick={closePhotoPreview}><section className="photo-modal" role="dialog" aria-modal="true" aria-label={th ? 'ตัวอย่างภาพ' : 'Photo preview'} onClick={event => event.stopPropagation()}><button ref={modalCloseButton} className="modal-close" onClick={closePhotoPreview} aria-label={th ? 'ปิด' : 'Close'}>×</button>{previewError ? <div className="modal-error" role="alert">{previewError}</div> : previewUrl ? <img src={previewUrl} alt={th ? 'ภาพที่บันทึกไว้' : 'Saved photo'} /> : <div className="modal-loading">{th ? 'กำลังเปิดภาพ…' : 'Opening photo…'}</div>}<div className="modal-caption"><span>{activePhoto.width} × {activePhoto.height} · {new Date(activePhoto.savedAt).toLocaleString(th ? 'th-TH' : 'en-US')}</span><div className="modal-actions"><button className="camera-secondary" onClick={() => { setEditingPhoto(activePhoto); setActivePhoto(null); }}>{th ? 'แต่งรูป' : 'Edit'}</button><button className="camera-secondary" onClick={() => { setActivePhoto(null); go('studio'); }}>{th ? 'ถ่ายใหม่' : 'Retake'}</button><button className="camera-secondary delete-button" onClick={() => void deletePhoto(activePhoto)} disabled={deletingId === activePhoto.id}>{deletingId === activePhoto.id ? (th ? 'กำลังย้าย…' : 'Moving…') : (th ? 'ลบภาพ' : 'Delete')}</button><button className="primary" onClick={() => void exportPhoto(activePhoto)} disabled={deletingId === activePhoto.id || exportingId === activePhoto.id}>{exportingId === activePhoto.id ? (th ? 'กำลังส่งออก…' : 'Exporting…') : (th ? 'ส่งออกภาพ' : 'Export photo')} ↓</button></div></div></section></div>}{editingPhoto && <PhotoEditor th={th} photo={editingPhoto} onClose={() => setEditingPhoto(null)} onSaved={(saved, text) => { setEditingPhoto(null); void handleCaptureSaved(saved); setMessage(text); }} />}<footer><span><i className="footer-indicator" />{th ? 'ทำงานในเครื่อง' : 'Running locally'}</span><span>{th ? `กล้อง: ${statusLabel[cameraState]} · v${status?.version ?? '…'}` : `Camera: ${statusLabel[cameraState]} · v${status?.version ?? '…'}`}</span></footer>
      </div>
    </div> : <main className={`guest guest-capture guest-themed ${guestScreen.style.showBrand ? '' : 'no-brand'} ${guestScreen.welcome.message ? 'has-message' : ''}`}>{exitPromptOpen ? null : <AttractOverlay busy={guestRoundBusy || guestbookOpen} />}{guestbookOpen && !exitPromptOpen && <GuestbookRecorder th={th} eventId={eventData.activeEventId} onClose={() => setGuestbookOpen(false)} />}{!exitPromptOpen && remote.showOverlay && <RemotePauseOverlay th={th} onStaff={requestGuestExit} />}<header className="guest-toolbar"><div className="guest-brand-lockup"><img src="./koko-studio-mark.png" alt="" /><span><span className="brand-wordmark" lang="en">Keepsake</span><span className="brand-subtitle">STUDIO · BY KOKO MEMORY</span></span></div><button className="camera-secondary" onClick={requestGuestExit}>{th ? 'กลับไปหน้าควบคุม' : 'Back to controls'}</button></header><div className="guest-heading"><h1>{guestWords.title}</h1><p className="guest-invite">{guestWords.message}</p></div>{guestStepNow === 'welcome' && !exitPromptOpen && <div className="guest-welcome-layer"><GuestWelcome th={th} settings={guestScreen} eventName={eventData.events.find(item => item.id === eventData.activeEventId)?.name ?? ''} photoCount={guestTemplate?.count ?? 1} onStart={startGuestRound} onExit={requestGuestExit} extra={loadGuestbook().enabled && <button type="button" className="gs-secondary" onClick={() => setGuestbookOpen(true)}>{th ? "🎥 ฝากคำอวยพรถึงเจ้าภาพ" : "🎥 Leave a video message"}</button>} /></div>}{guestStepNow === 'frame' && !exitPromptOpen && <div className="guest-welcome-layer guest-frame-step"><h1 className="gs-title">{th ? 'เลือกกรอบรูปที่ชอบ' : 'Choose your frame'}</h1><GuestFramePicker th={th} activeId={guestTemplate?.id ?? null} locked={false} onChoose={template => { setGuestTemplate(template); beginGuestCamera(); }} /><button type="button" className="gs-secondary" onClick={() => setGuestStep('welcome')}>{th ? '← ย้อนกลับ' : '← Back'}</button></div>}{!guestScreen.welcome.enabled && loadGuestbook().enabled && <button type="button" className="guestbook-open" disabled={guestRoundBusy} onClick={() => setGuestbookOpen(true)}>{th ? "🎥 ฝากคำอวยพรถึงเจ้าภาพ" : "🎥 Leave a video message"}</button>}{!guestScreen.welcome.enabled && guestPickFrameEnabled() && <GuestFramePicker th={th} activeId={guestTemplate?.id ?? null} locked={guestRoundBusy} onChoose={setGuestTemplate} />}<CameraPanel th={th} guestMode guestTemplate={guestTemplate} onBusyChange={setGuestRoundBusy} guestDisplayActive={guestDisplayActive} availableGuestDisplays={availableGuestDisplays} selectedGuestDisplayId={selectedGuestDisplayId} onSelectGuestDisplay={setSelectedGuestDisplayId} onOpenGuestDisplay={() => void openGuestDisplay()} onStatus={setCameraState} onCapture={photo => void handleCaptureSaved(photo)} onVideoCapture={video => void handleVideoSaved(video)} storageReady={Boolean(photoStorage?.configured)} storageName={photoStorage?.directoryName} activeEventId={eventData.activeEventId} activeEventName={eventData.events.find(item => item.id === eventData.activeEventId)?.name ?? null} activeReceiptMessage={eventData.events.find(item => item.id === eventData.activeEventId)?.receiptMessage ?? null} photos={photos} onOpenPhoto={photo => setActivePhoto(photo)} onDeletePhoto={photo => void deletePhoto(photo)} onExportPhoto={photo => void exportPhoto(photo)} onOpenStorage={() => void openPhotoStorageFolder()} onOpenGallery={requestGuestExit} onOpenSettings={requestGuestExit} /></main>}
    {shortcutsOpen && <ShortcutDialog th={th} onClose={() => setShortcutsOpen(false)} />}
    {mode === 'guest' && exitPromptOpen && <div className="photo-modal-backdrop guest-exit-backdrop" role="presentation" onClick={() => { if (!verifyingExitPin) { setExitPromptOpen(false); setExitPinInput(''); setExitPinError(''); } }}><section className="photo-modal guest-exit-dialog" role="dialog" aria-modal="true" aria-labelledby="guest-exit-title" onClick={event => event.stopPropagation()}><div className="guest-exit-copy"><p className="eyebrow">KEEPSAKE / OPERATOR ACCESS</p><h2 id="guest-exit-title">{th ? 'กลับไปหน้าควบคุม' : 'Return to operator controls'}</h2><p>{th ? 'ใส่ PIN ผู้ดูแลเพื่อออกจากโหมดแขก' : 'Enter the operator PIN to leave Guest mode.'}</p><form onSubmit={event => { event.preventDefault(); void confirmGuestExit(); }}><label>{th ? 'PIN ผู้ดูแล' : 'Operator PIN'}<input ref={exitPinInputRef} type="password" inputMode="numeric" autoComplete="current-password" maxLength={12} value={exitPinInput} onChange={event => { setExitPinInput(event.target.value.replace(/\D/g, '')); setExitPinError(''); }} /></label>{touchActive() && <NumberPad th={th} value={exitPinInput} onChange={next => { setExitPinInput(next); setExitPinError(''); }} onSubmit={() => void confirmGuestExit()} />}{exitPinError && <p className="guest-exit-error" role="alert">{exitPinError}</p>}<div className="guest-pin-actions"><button className="camera-secondary" type="button" disabled={verifyingExitPin} onClick={() => { setExitPromptOpen(false); setExitPinInput(''); setExitPinError(''); }}>{th ? 'อยู่หน้าถ่ายภาพ' : 'Stay in Photobooth'}</button><button className="primary" type="submit" disabled={verifyingExitPin || exitPinInput.length < 4}>{verifyingExitPin ? (th ? 'กำลังตรวจสอบ…' : 'Checking…') : (th ? 'ยืนยัน PIN' : 'Verify PIN')}</button></div></form></div></section></div>}
    {((message && mode !== 'guest') || status?.lastError) && <div className="notice" role="status">{(mode !== 'guest' && message) || status?.lastError}</div>}
  </div>;
}
const root = createRoot(document.getElementById('root')!);
root.render(new URLSearchParams(window.location.search).get('guestDisplay') === '1' ? <GuestDisplay /> : <App />);





/** Plain-language labels for the account page (no raw state codes or ISO timestamps). */
function licenseStateText(state: string | undefined, th: boolean) {
  const map: Record<string, [string, string]> = { active: ['ใช้งานได้', 'Active'], offline_grace: ['ใช้งานแบบออฟไลน์', 'Offline'], expired: ['หมดอายุ', 'Expired'], device_limit: ['ครบจำนวนเครื่อง', 'Device limit'], revoked: ['ถูกเพิกถอน', 'Revoked'] };
  const pair = state ? map[state] : undefined;
  return pair ? (th ? pair[0] : pair[1]) : (th ? 'ยังไม่เปิดใช้งาน' : 'Not activated');
}
function featureText(feature: string, th: boolean) {
  const map: Record<string, [string, string]> = { capture: ['ถ่ายภาพ', 'Capture'], printing: ['พิมพ์', 'Printing'], templates: ['เทมเพลต', 'Templates'], cloud_sync: ['อัลบั้มออนไลน์', 'Online albums'] };
  return map[feature] ? (th ? map[feature][0] : map[feature][1]) : feature;
}
function shortDate(value: string, th: boolean) {
  return new Date(value).toLocaleString(th ? 'th-TH' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
