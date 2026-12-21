import React, { useEffect, useRef, useState } from 'react';
import { printGuestReceipt } from './receipt';
import QRCode from 'qrcode';
import { GuestEmailShare, loadGuestEmail } from './guest-email';
import { useVoiceGuide } from './voice-prompts';
import { submitAutoPrint } from './print-rotation';
import { GuestDecorator, loadDecorate } from './guest-decorate';
import { MIN_FREE_PHOTO_STORAGE_BYTES } from '../shared/contract';
import type { PhotoRecord, SavedPhoto, SavedVideo, Settings, GuestDisplayPayload } from '../shared/contract';
import { CameraError, type CameraDevice, type CameraStatus } from './camera/camera-adapter';
import { videoLooksLikeNoSignal } from './camera/no-signal-check';
import { swapBackground } from './camera/background-swap';
import { addFaceProps, startLiveFaceProps } from './camera/face-tracking';
import { aiStyleErrorText, applyAiStyle } from './camera/ai-style-apply';
import { waitForCaptureDelay } from './camera/capture-delay';
import { Icon } from './icons';
import { applyTemplateLook, drawComposition, guestExtraShots, printableSheet } from './templates';
import { GuestPhotoPicker } from './guest-photo-picker';
import { ACCOUNT_SETTINGS_EVENT, savedCountdown } from './account-settings-apply';
import { defaultPick, shotsForRound } from '../shared/photo-pick';
import { boomerangOrder, encodeGif, type GifFrame } from '../shared/gif-encoder';
import { AUTO_MODE_KEY, autoFinishDelay, normalizeAutoMode, shouldAutoPrint } from '../shared/auto-mode';
import { allowedCopies, printsLeft } from '../shared/print-limits';
import { eventPrinted, loadPrintLimits, recordEventPrints } from './print-limits-store';
import { GuestFormDialog, loadGuestForm, stampSignature } from './guest-form-ui';
import type { GuestAnswers } from '../shared/guest-form';

const loadAutoMode = () => { try { return normalizeAutoMode(JSON.parse(localStorage.getItem(AUTO_MODE_KEY) ?? 'null')); } catch { return normalizeAutoMode(null); } };
import { friendlyErrorText } from './error-text';
import { type GuestTemplate } from './templates';
import { normalizedRectToPixels } from './template-layout';
import { drawImageLayers, drawTextLayers, loadImageLayers } from './template-layers';
import { ensureFonts, fontStack } from './fonts';
import { cameraManager, hasLowPhotoStorage, formatStorageSpace, PhotoThumb } from './ui-common';
import { loadRemoteShutter, shutterErrorText } from './remote-shutter';
import { ShareButtonContent, shareButtonStyle, useGuestScreen } from './guest-screen-ui';
import { screenText, type ShareButtonId } from '../shared/guest-screen';

/**
 * The built-in sample photos are SVG. createImageBitmap cannot decode SVG in Electron's Chromium ("The source image could not be
 * decoded"), but an image element can, so the sample mode decodes through one.
 */
const EXTERNAL_CAMERA_ID = '__external__';
const EXTERNAL_PHOTO_WAIT_MS = 4 * 60_000;
/** digiCamControl saves within seconds; past this the save folder is probably not the one Keepsake imports from. */
const AUTO_SHUTTER_PHOTO_WAIT_MS = 45_000;

async function decodeSampleImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}

export function CameraPanel({ th, onStatus, onCapture, onVideoCapture, storageReady = false, storageAvailableBytes = null, photos = [], onOpenPhoto, onDeletePhoto, onExportPhoto, onOpenStorage, onOpenGallery, onOpenSettings, onOpenPrint, onOpenGuestDisplay, guestDisplayActive = false, availableGuestDisplays = [], selectedGuestDisplayId = null, onSelectGuestDisplay, storageName = null, activeEventId = null, activeEventName = null, activeReceiptMessage = null, guestMode = false, guestTemplate = null, onBusyChange }: {
  th: boolean; onStatus?: (status: CameraStatus) => void; onCapture?: (photo: SavedPhoto) => void | Promise<void>; onVideoCapture?: (video: SavedVideo) => void | Promise<void>; storageReady?: boolean;
  storageAvailableBytes?: number | null;
  photos?: PhotoRecord[]; onOpenPhoto?: (photo: PhotoRecord) => void; onDeletePhoto?: (photo: PhotoRecord) => void;
  onExportPhoto?: (photo: PhotoRecord) => void; onOpenStorage?: () => void; onOpenGallery?: () => void; onOpenSettings?: () => void;
  onOpenPrint?: () => void; onOpenGuestDisplay?: () => void; guestDisplayActive?: boolean;
  availableGuestDisplays?: Array<{ id: number; label: string; width: number; height: number }>;
  selectedGuestDisplayId?: number | null; onSelectGuestDisplay?: (displayId: number) => void;
  storageName?: string | null; activeEventId?: string | null; activeEventName?: string | null; activeReceiptMessage?: string | null; guestMode?: boolean; guestTemplate?: GuestTemplate | null; onBusyChange?: (busy: boolean) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const facePropsCanvasRef = useRef<HTMLCanvasElement>(null);
  const selectedIdRef = useRef('');
  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraAspect, setCameraAspect] = useState<number | null>(null);
  const [cameraState, setCameraState] = useState<CameraStatus>('searching');
  const [noSignal, setNoSignal] = useState(false);
  // "Shoot on the camera" source: the photographer or a remote presses the shutter and photos arrive by USB or folder.
  const [externalMode, setExternalMode] = useState(false);
  const [externalSources, setExternalSources] = useState<{ usbReady: boolean; usbBusy: boolean; folder: boolean; phone: boolean }>({ usbReady: false, usbBusy: false, folder: false, phone: false });
  const externalQueueRef = useRef<SavedPhoto[]>([]);
  const externalWakeRef = useRef<(() => void) | null>(null);
  const [countdown, setCountdown] = useState(() => savedCountdown());
  // The owner changed the booth settings on the website: take the new countdown, but never in the middle of a round.
  useEffect(() => { const onApplied = () => { if (!capturingRef.current) setCountdown(savedCountdown()); }; window.addEventListener(ACCOUNT_SETTINGS_EVENT, onApplied); return () => window.removeEventListener(ACCOUNT_SETTINGS_EVENT, onApplied); }, []);
  const [photoCount, setPhotoCount] = useState<number>(() => guestMode ? guestTemplate?.count ?? 1 : 1);
  const guestScreen = useGuestScreen();
  const [captureMode, setCaptureMode] = useState<'photo' | 'video'>(() => guestMode && guestTemplate?.mediaMode === 'video' ? 'video' : 'photo');
  // Guest mode with spare shots: take more photos than the frame has boxes, then the guest picks.
  const shotCount = guestMode && guestTemplate && captureMode === 'photo' ? shotsForRound(photoCount, guestExtraShots()) : photoCount;
  const [pick, setPick] = useState<{ shots: { id: string; url: string }[]; need: number } | null>(null);
  const pickDoneRef = useRef<((ids: string[]) => void) | null>(null);
  /** Shows the picker and waits for the guest; after 90 s (or if the staff cancels) it uses the first photos taken. */
  async function askGuestPick(records: PhotoRecord[], need: number, signal: AbortSignal): Promise<PhotoRecord[]> {
    const shots = await Promise.all(records.map(async record => ({ id: record.id, url: URL.createObjectURL(new Blob([Uint8Array.from((await window.koko.readPhoto(record.id)).jpegBytes)], { type: 'image/jpeg' })) })));
    try {
      const ids = await new Promise<string[]>((resolve, reject) => {
        const finish = (value: string[]) => { window.clearTimeout(timer); signal.removeEventListener('abort', onAbort); pickDoneRef.current = null; resolve(value); };
        const onAbort = () => { window.clearTimeout(timer); pickDoneRef.current = null; reject(new DOMException('Capture canceled', 'AbortError')); };
        const timer = window.setTimeout(() => finish(defaultPick(records.map(record => record.id), need)), 90_000);
        signal.addEventListener('abort', onAbort);
        pickDoneRef.current = finish;
        setPick({ shots, need });
      });
      return ids.map(id => records.find(record => record.id === id)).filter((record): record is PhotoRecord => Boolean(record));
    } finally { setPick(null); shots.forEach(shot => URL.revokeObjectURL(shot.url)); }
  }
  const previewVideoAspect = guestMode && captureMode === 'video' && guestTemplate?.videoAspect
    ? guestTemplate.videoAspect : cameraAspect && Number.isFinite(cameraAspect) ? cameraAspect : 16 / 9;
  const [videoDuration, setVideoDuration] = useState(10);
  const [recordVideoAudio, setRecordVideoAudio] = useState(false);
  const [recordingVideo, setRecordingVideo] = useState(false);
  const [roundVideoId, setRoundVideoId] = useState('');
  const [roundVideoUrl, setRoundVideoUrl] = useState('');
  const [roundVideoIsGif, setRoundVideoIsGif] = useState(false);
  const [countdownValue, setCountdownValue] = useState<number | null>(null);
  const [autoFinishLeft, setAutoFinishLeft] = useState<number | null>(null);
  const pendingPrintRef = useRef<Uint8Array | null>(null);
  // Guests choose their copies (when the owner allows it); the print limits cap the number either way.
  const [guestCopies, setGuestCopies] = useState(1);
  const [printReady, setPrintReady] = useState(false);
  // Guest form (agreement, questions, signature) filled in before the round; a retake keeps the same answers.
  const [formOpen, setFormOpen] = useState(false);
  const answersRef = useRef<GuestAnswers | null>(null);
  const [captureProgress, setCaptureProgress] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [captureNotice, setCaptureNotice] = useState('');
  const [roundIncomplete, setRoundIncomplete] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewCount, setReviewCount] = useState(0);
  const [roundPhotoIds, setRoundPhotoIds] = useState<string[]>([]);
  const [roundSessionId, setRoundSessionId] = useState('');
  const roundSessionIdRef = useRef('');
  const [roundShareUrl, setRoundShareUrl] = useState('');
  const [receiptSettings, setReceiptSettings] = useState<{ ready: boolean; auto: boolean }>({ ready: false, auto: false });
  const [receiptCopies, setReceiptCopies] = useState(1);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const receiptPrintedRef = useRef(new Set<string>());
  useEffect(() => { void window.koko.getReceiptSettings().then(value => { setReceiptSettings({ ready: value.printer !== null, auto: value.autoPrint }); setReceiptCopies(value.copies); }).catch(() => undefined); }, [reviewing]);
  /** Prints the guest slip once per round; later calls for the same round do nothing unless the operator asks again. */
  async function printReceipt(sessionId: string, manual: boolean) {
    if (!manual && receiptPrintedRef.current.has(sessionId)) return;
    receiptPrintedRef.current.add(sessionId);
    setReceiptBusy(true);
    try { await printGuestReceipt(sessionId, { name: activeEventName, receiptMessage: activeReceiptMessage }, th, manual ? receiptCopies : undefined); if (manual) setCaptureNotice(th ? 'ส่งใบเสร็จไปที่เครื่องพิมพ์แล้ว' : 'Receipt sent to the printer'); }
    catch (error) { receiptPrintedRef.current.delete(sessionId); setCaptureNotice(error instanceof Error ? error.message : (th ? 'พิมพ์ใบเสร็จไม่สำเร็จ' : 'Could not print the receipt')); }
    finally { setReceiptBusy(false); }
  }
  const [roundCloudUploaded, setRoundCloudUploaded] = useState(false);
  const [cloudUnavailable, setCloudUnavailable] = useState(false);
  const [boothHosted, setBoothHosted] = useState(false);
  /** A guest typing an email address: the round must not end under them. */
  const [emailTyping, setEmailTyping] = useState(false);
  /** The guest is drawing on their picture: the round waits too. */
  const [decorating, setDecorating] = useState(false);
  const compositionPhotoIdRef = useRef<string | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [guestCompositionUrl, setGuestCompositionUrl] = useState('');
  const [shareQrDataUrl, setShareQrDataUrl] = useState('');
  const [showGrid, setShowGrid] = useState(false);
  const capturingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const authorizationRef = useRef('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const guestDisplayPayloadRef = useRef<GuestDisplayPayload>({ language: th ? 'th' : 'en', eventName: '', status: 'disconnected', mediaMode: 'photo', countdown: null, resultCount: 0, previewDataUrl: '', qrDataUrl: '', message: '' });
  useEffect(() => onStatus?.(cameraState), [cameraState, onStatus]);
  // AR face props follow the guests' faces on the live picture (photo rounds from the webcam only).
  const livePropIds = guestMode && captureMode === 'photo' ? guestTemplate?.faceProps ?? [] : [];
  const livePropKey = livePropIds.join(',');
  useEffect(() => {
    const video = videoRef.current, canvas = facePropsCanvasRef.current;
    if (!livePropKey || !stream || !video || !canvas) return;
    return startLiveFaceProps(video, canvas, livePropKey.split(',') as typeof livePropIds);
  }, [livePropKey, stream, externalMode]);
  // Tells the guest screen when a round is running, so the frame cannot change half way.
  const roundBusy = capturing || recordingVideo || countdownValue !== null || reviewing;
  useEffect(() => { onBusyChange?.(roundBusy); }, [roundBusy, onBusyChange]);
  useEffect(() => { if (guestMode) { setPhotoCount(guestTemplate?.count ?? 1); setCaptureMode(guestTemplate?.mediaMode === 'video' ? 'video' : 'photo'); setVideoDuration(guestTemplate?.mediaMode === 'video' ? guestTemplate.videoSeconds ?? 10 : 10); } }, [guestMode, guestTemplate]);
  // Guests should never have to find a "start camera" button: open the preview as soon as a camera is found.
  useEffect(() => { if (guestMode && cameraState === 'detected' && !stream) void connect(selectedIdRef.current || undefined); }, [guestMode, cameraState, stream]);
  useEffect(() => {
    const status: GuestDisplayPayload['status'] = reviewing ? 'review' : countdownValue !== null ? 'countdown' : capturing || recordingVideo ? 'capturing' : cameraState === 'ready' && !noSignal ? 'ready' : cameraState === 'connecting' || cameraState === 'searching' ? 'connecting' : 'disconnected';
    const message = reviewing
      ? roundCloudUploaded && roundShareUrl ? (th ? 'สแกน QR เพื่อรับภาพและวิดีโอ' : 'Scan the QR to receive your photos and videos') : (th ? 'กำลังเตรียมผลงาน กรุณารอสักครู่' : 'Preparing your captures. Please wait.')
      : externalMode && capturing && loadRemoteShutter().enabled ? (th ? `ยิ้มเลย! กำลังถ่ายภาพที่ ${Math.max(captureProgress, 1)} จาก ${shotCount}` : `Smile! Taking photo ${Math.max(captureProgress, 1)} of ${photoCount}`)
      : externalMode && capturing ? (th ? `กดชัตเตอร์ที่กล้องได้เลย ภาพที่ ${Math.max(captureProgress, 1)} จาก ${shotCount}` : `Press the shutter on the camera. Photo ${Math.max(captureProgress, 1)} of ${photoCount}`)
      : cameraState === 'ready' && !noSignal ? (th ? 'พร้อมแล้ว เริ่มถ่ายได้เลย' : 'Ready when you are') : (th ? 'กรุณารอเจ้าหน้าที่ตรวจสอบกล้อง' : 'Please wait while the attendant checks the camera');
    guestDisplayPayloadRef.current = {
      language: th ? 'th' : 'en', eventName: activeEventName ?? '', status, mediaMode: captureMode,
      countdown: countdownValue, resultCount: reviewing ? reviewCount : roundPhotoIds.length + (roundVideoId ? 1 : 0),
      previewDataUrl: guestDisplayPayloadRef.current.previewDataUrl,
      qrDataUrl: reviewing && roundShareUrl ? shareQrDataUrl : '', message
    };
    if (guestDisplayActive) void window.koko.publishGuestDisplay(guestDisplayPayloadRef.current).catch(() => undefined);
  }, [guestDisplayActive, th, activeEventName, reviewing, countdownValue, capturing, recordingVideo, cameraState, noSignal, roundCloudUploaded, roundShareUrl, captureMode, reviewCount, roundPhotoIds.length, roundVideoId, shareQrDataUrl, externalMode, captureProgress, photoCount]);
  useEffect(() => {
    if (!guestDisplayActive || cameraState !== 'ready' || !stream) return;
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270;
    const context = canvas.getContext('2d'); if (!context) return;
    let sending = false;
    const timer = window.setInterval(() => {
      if (sending || !video.videoWidth || !video.videoHeight) return;
      sending = true;
      context.fillStyle = '#080808'; context.fillRect(0, 0, canvas.width, canvas.height);
      const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
      const width = video.videoWidth * scale; const height = video.videoHeight * scale;
      context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      canvas.toBlob(blob => {
        if (!blob) { sending = false; return; }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            guestDisplayPayloadRef.current = { ...guestDisplayPayloadRef.current, previewDataUrl: reader.result };
            void window.koko.publishGuestDisplay(guestDisplayPayloadRef.current).catch(() => undefined);
          }
          sending = false;
        };
        reader.onerror = () => { sending = false; };
        reader.readAsDataURL(blob);
      }, 'image/jpeg', 0.55);
    }, 500);
    return () => window.clearInterval(timer);
  }, [guestDisplayActive, cameraState, stream]);
  useEffect(() => () => { if (guestCompositionUrl) URL.revokeObjectURL(guestCompositionUrl); }, [guestCompositionUrl]);
  useEffect(() => () => { if (roundVideoUrl) URL.revokeObjectURL(roundVideoUrl); }, [roundVideoUrl]);
  useEffect(() => {
    let current = true;
    if (!reviewing || !roundCloudUploaded || !roundShareUrl) { setShareQrDataUrl(''); return; }
    void QRCode.toDataURL(roundShareUrl, { errorCorrectionLevel: 'M', margin: 2, width: 240, color: { dark: '#111111', light: '#ffffff' } })
      .then(dataUrl => { if (current) setShareQrDataUrl(dataUrl); })
      .catch(() => { if (current) setShareQrDataUrl(''); });
    return () => { current = false; };
  }, [reviewing, roundCloudUploaded, roundShareUrl]);

  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      try {
        const found = await cameraManager.enumerateDevices();
        if (!mounted) return;
        setDevices(found);
        setCameraState(cameraManager.getStatus());
        if (selectedIdRef.current && !found.some(device => device.deviceId === selectedIdRef.current) && cameraManager.getStream()) {
          if (videoRef.current) cameraManager.stopPreview(videoRef.current);
          else cameraManager.disconnect();
          setStream(null);
          setSelectedId('');
          selectedIdRef.current = '';
          setCameraState(found.length ? 'disconnected' : 'not-found');
        }
      } catch { if (mounted) setCameraState('error'); }
    };
    const unsubscribe = cameraManager.onDevicesChanged(() => void refresh());
    void refresh();
    return () => {
      mounted = false;
      unsubscribe();
      if (videoRef.current) cameraManager.stopPreview(videoRef.current);
      else cameraManager.disconnect();
    };
  }, []);

  useEffect(() => window.koko.onExternalRoundPhoto(photo => {
    externalQueueRef.current.push(photo);
    externalWakeRef.current?.();
  }), []);
  useEffect(() => {
    if (!externalMode) return;
    let active = true;
    const refresh = () => {
      void Promise.all([window.koko.getCameraUsbStatus(), window.koko.getCameraFolderWatchStatus(), window.koko.getPhoneCameraStatus()]).then(([usb, folder, phone]) => {
        if (active) setExternalSources({ usbReady: usb.enabled && usb.state === 'ready', usbBusy: usb.enabled && usb.state === 'busy', folder: folder.enabled, phone: phone.enabled && Boolean(phone.url) });
      }).catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [externalMode]);

  useEffect(() => {
    const video = videoRef.current;
    if (stream && video) void Promise.resolve(cameraManager.startPreview(video, stream)).then(() => {
      if (cameraManager.getStream() === stream) setCameraState('ready');
    }).catch(() => {
      if (cameraManager.getStream() === stream) cameraManager.stopPreview(video);
      setStream(null);
      setCameraState('error');
    });
  }, [stream]);

  // Canon EOS Webcam Utility keeps the device "connected" even when the camera is gone,
  // so watch the picture itself and show the real state on the status pill.
  useEffect(() => {
    setNoSignal(false);
    if (!stream || cameraState !== 'ready' || !/EOS Webcam/i.test(stream.getVideoTracks()[0]?.label ?? '')) return;
    let active = true;
    let running = false;
    const timer = setInterval(() => {
      const video = videoRef.current;
      if (running || !video || capturingRef.current) return;
      running = true;
      void videoLooksLikeNoSignal(video).then(value => { if (active) setNoSignal(value); }).finally(() => { running = false; });
    }, 2000);
    return () => { active = false; clearInterval(timer); };
  }, [stream, cameraState]);

  useEffect(() => () => {
    abortRef.current?.abort();
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
    const authorization = authorizationRef.current;
    if (authorization) void window.koko.cancelCapture(authorization).catch(() => undefined);
  }, []);
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && capturingRef.current) { event.preventDefault(); event.stopPropagation(); abortRef.current?.abort(); }
    };
    // Capture phase: runs before the app-wide Esc handler, so cancelling a countdown does not also leave Guest mode.
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, []);

  async function connect(deviceId?: string) {
    if (videoRef.current) cameraManager.stopPreview(videoRef.current);
    else cameraManager.disconnect();
    setStream(null);
    if (deviceId === EXTERNAL_CAMERA_ID) {
      setExternalMode(true);
      setSelectedId(EXTERNAL_CAMERA_ID);
      selectedIdRef.current = EXTERNAL_CAMERA_ID;
      setCameraState('ready');
      return;
    }
    setExternalMode(false);
    setCameraState('connecting');
    try {
      const next = await cameraManager.connect(deviceId || undefined);
      if (!next) return;
      const actualId = next.getVideoTracks()[0]?.getSettings().deviceId ?? deviceId ?? '';
      setSelectedId(actualId);
      selectedIdRef.current = actualId;
      setStream(next);
      setCameraState('connecting');
      next.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
        if (cameraManager.getStream() === next) {
          cameraManager.disconnect();
          setStream(null);
          setCameraState('disconnected');
        }
      }, { once: true }));
      const found = await cameraManager.enumerateDevices();
      setDevices(found);
    } catch (error) {
      const code = error instanceof CameraError ? error.code : 'unknown';
      setCameraState(code === 'permission-denied' ? 'permission-denied' : code === 'not-found' ? 'not-found' : 'error');
    }
  }

  const stop = () => {
    if (videoRef.current) cameraManager.stopPreview(videoRef.current);
    else cameraManager.disconnect();
    setStream(null);
    setCameraState(devices.length ? 'detected' : 'not-found');
  };
  function nextExternalPhoto(signal: AbortSignal, waitMs = EXTERNAL_PHOTO_WAIT_MS): Promise<SavedPhoto> {
    return new Promise<SavedPhoto>((resolve, reject) => {
      const cleanup = () => { externalWakeRef.current = null; window.clearTimeout(timer); signal.removeEventListener('abort', onAbort); };
      const check = () => {
        const photo = externalQueueRef.current.shift();
        if (photo) { cleanup(); resolve(photo); }
      };
      const onAbort = () => { cleanup(); reject(new DOMException('Capture canceled', 'AbortError')); };
      const timer = window.setTimeout(() => {
        cleanup();
        reject(new Error(th ? 'รอรูปจากกล้องนานเกินไป ตรวจสาย USB หรือการตั้งค่าโฟลเดอร์ แล้วเริ่มรอบใหม่' : 'Timed out waiting for the camera photo. Check the USB cable or folder setting and start a new round.'));
      }, waitMs);
      signal.addEventListener('abort', onAbort, { once: true });
      externalWakeRef.current = check;
      check();
    });
  }

  async function capture() {
    const video = videoRef.current;
    if (!onCapture || capturingRef.current || (!externalMode && (!stream || !video))) return;
    if (externalMode && captureMode !== 'photo') return;
    if (!storageReady || storageSpaceLow) {
      setCaptureError(storageSpaceLow
        ? (th ? `พื้นที่ว่างน้อยกว่า ${formatStorageSpace(MIN_FREE_PHOTO_STORAGE_BYTES)} กรุณาเพิ่มพื้นที่ก่อนเริ่มถ่าย` : `Free space is below ${formatStorageSpace(MIN_FREE_PHOTO_STORAGE_BYTES)}. Make more room before capturing.`)
        : (th ? 'เลือกโฟลเดอร์เก็บภาพก่อนเริ่มถ่าย' : 'Choose a photo storage folder before capturing.'));
      return;
    }
    const label = stream?.getVideoTracks()[0]?.label ?? '';
    if (!externalMode && video && /EOS Webcam/i.test(label) && await videoLooksLikeNoSignal(video)) {
      setCaptureError(th ? 'ไม่ได้รับภาพจากกล้อง Canon ตรวจสาย USB เปิดกล้อง และปิดโปรแกรมอื่นที่ใช้กล้องอยู่ (เช่น digiCamControl, EOS Utility)' : 'No picture from the Canon camera. Check the USB cable, turn the camera on, and close other apps using it (e.g. digiCamControl, EOS Utility).');
      return;
    }
    if (capturingRef.current) return;
    capturingRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setCapturing(true);
    setCaptureError('');
    setCaptureNotice('');
    setRoundIncomplete(false);
    setRoundShareUrl('');
    setRoundCloudUploaded(false);
    setCloudUnavailable(false);
    setRoundPhotoIds([]);
    setRoundVideoId('');
    setRoundVideoUrl('');
    setGuestCompositionUrl('');
    const roundRecords: PhotoRecord[] = [];
    const savedPhotoIds: string[] = [];
    let savedVideoId = '';
    let sessionId = '';
    let sessionFinished = false;
    try {
      const requestedCount = captureMode === 'photo' ? shotCount : 1;
      const grant = await window.koko.beginCapture(requestedCount, guestMode ? guestTemplate : null, captureMode);
      sessionId = grant.sessionId;
      roundSessionIdRef.current = grant.sessionId;
      if (guestMode && answersRef.current) void window.koko.saveGuestAnswers(grant.sessionId, answersRef.current).catch(() => setCaptureNotice(th ? 'บันทึกคำตอบของแขกไม่สำเร็จ' : 'Could not save the guest answers.'));
      setRoundSessionId(grant.sessionId);
      setRoundShareUrl(grant.cloudShareUrl ?? '');
      setRoundCloudUploaded(Boolean(grant.cloudShareUrl));
      authorizationRef.current = grant.authorizationId;
      if (controller.signal.aborted) throw new DOMException('Capture canceled', 'AbortError');
      if (externalMode) await window.koko.externalRoundStart(grant.authorizationId);
      // digiCamControl on: the real camera gets the same countdowns as a webcam, and Keepsake presses its shutter.
      const remote = loadRemoteShutter();
      const autoShutter = externalMode && remote.enabled;
      for (let value = externalMode && !autoShutter ? 0 : countdown; value > 0; value--) {
        setCountdownValue(value);
        await waitForCaptureDelay(1000, controller.signal);
      }
      setCountdownValue(null);
      if (captureMode === 'photo') {
        for (let index = 0; index < shotCount; index++) {
          if (controller.signal.aborted) throw new DOMException('Capture canceled', 'AbortError');
          setCaptureProgress(index + 1);
          // Every photo after the first gets its own countdown, so guests can change pose between shots.
          if (index > 0 && (!externalMode || autoShutter)) {
            if (countdown > 0) {
              for (let value = countdown; value > 0; value--) { setCountdownValue(value); await waitForCaptureDelay(1000, controller.signal); }
              setCountdownValue(null);
            } else await waitForCaptureDelay(650, controller.signal);
          }
          let saved: SavedPhoto;
          if (externalMode) {
            if (autoShutter) {
              const shot = await window.koko.remoteShutter(remote.url);
              if (!shot.ok) throw new Error(shutterErrorText(shot.code, th));
            }
            saved = await nextExternalPhoto(controller.signal, autoShutter ? AUTO_SHUTTER_PHOTO_WAIT_MS : undefined);
          }
          else {
            let blob = await cameraManager.captureStill(video!, stream!);
            if (controller.signal.aborted) throw new DOMException('Capture canceled', 'AbortError');
            // Green screen: swap the backdrop before anything is saved, so the library, cloud, QR page and prints all get the finished photo.
            if (guestMode && guestTemplate?.greenScreen) {
              try {
                const swapped = await swapBackground(blob, guestTemplate.greenScreen);
                blob = swapped.blob;
                if (!swapped.swapped) setCaptureNotice(th ? 'ไม่พบคนในภาพ จึงบันทึกรูปต้นฉบับ' : 'Nobody was found in the photo, so the original was saved.');
              } catch { setCaptureNotice(th ? 'เปลี่ยนฉากหลังไม่สำเร็จ บันทึกรูปต้นฉบับแทน' : 'Could not swap the background; the original photo was saved instead.'); }
            }
            // AI style (Google Gemini): the slow, online step; a failure keeps the camera photo and says why.
            if (guestMode && guestTemplate?.aiStyle) {
              setCaptureNotice(th ? 'กำลังแปลงภาพด้วย AI…' : 'Applying the AI style…');
              try { blob = await applyAiStyle(blob, guestTemplate.aiStyle); setCaptureNotice(''); }
              catch (error) { setCaptureNotice(aiStyleErrorText(error, th)); }
            }
            // AR face props go on before the look, so the whole picture gets the same colours.
            if (guestMode && guestTemplate?.faceProps?.length) { try { blob = (await addFaceProps(blob, guestTemplate.faceProps)).blob; } catch { /* keep the photo without props */ } }
            // The template look (filter, LUT, Glam) goes onto the photo itself, so the single photos in the QR gallery match the framed picture.
            if (guestMode && guestTemplate) { try { blob = await applyTemplateLook(blob, guestTemplate); } catch { /* keep the untouched photo */ } }
            const bytes = new Uint8Array(await blob.arrayBuffer());
            saved = await window.koko.savePhoto(bytes, grant.authorizationId);
          }
          setRoundCloudUploaded(current => current && saved.cloudUploaded === true);
          setRoundPhotoIds(current => [...current, saved.id]);
          savedPhotoIds.push(saved.id);
          try { roundRecords.push((await window.koko.readPhoto(saved.id)).photo); } catch { /* The original is safely saved; preview loading can recover later. */ }
          try { await onCapture(saved); } catch { setCaptureNotice(th ? 'บันทึกภาพแล้ว แต่โหลดตัวอย่างภาพไม่สำเร็จ' : 'Photo saved, but the gallery preview did not refresh.'); }        }
      } else if (guestMode && (guestTemplate?.videoFormat === 'gif' || guestTemplate?.videoFormat === 'boomerang')) {
        // GIF / Boomerang: grab frames from the live picture, then encode one looping GIF. No sound, works in every messaging app.
        if (!stream || !video || !video.videoWidth) throw new Error(th ? 'ยังไม่ได้เชื่อมต่อกล้อง' : 'Camera is not connected.');
        const boomerang = guestTemplate.videoFormat === 'boomerang';
        const FPS = 10; const total = Math.round(FPS * (boomerang ? 1.5 : 3));
        const scale = Math.min(1, 400 / Math.max(video.videoWidth, video.videoHeight));
        const gifWidth = Math.max(2, Math.round(video.videoWidth * scale / 2) * 2); const gifHeight = Math.max(2, Math.round(video.videoHeight * scale / 2) * 2);
        const grab = document.createElement('canvas'); grab.width = gifWidth; grab.height = gifHeight;
        const grabContext = grab.getContext('2d', { willReadFrequently: true });
        if (!grabContext) throw new Error(th ? 'เครื่องนี้สร้าง GIF ไม่ได้' : 'This computer cannot make a GIF.');
        const frames: GifFrame[] = [];
        setRecordingVideo(true);
        try {
          for (let n = 0; n < total; n++) {
            if (controller.signal.aborted) throw new DOMException('Capture canceled', 'AbortError');
            grabContext.drawImage(video, 0, 0, gifWidth, gifHeight);
            frames.push({ rgba: grabContext.getImageData(0, 0, gifWidth, gifHeight).data });
            await waitForCaptureDelay(1000 / FPS, controller.signal);
          }
        } finally { setRecordingVideo(false); }
        setCaptureNotice(th ? 'กำลังสร้าง GIF…' : 'Making your GIF…');
        await new Promise(resolve => setTimeout(resolve, 30)); // let the notice paint before the encoder keeps the thread busy
        const ordered = boomerang ? boomerangOrder(frames) : frames;
        const gifBytes = encodeGif(ordered, gifWidth, gifHeight, 1000 / FPS);
        setCaptureNotice('');
        if (controller.signal.aborted) throw new DOMException('Capture canceled', 'AbortError');
        const durationMs = Math.max(500, Math.min(30_000, Math.round(ordered.length * (1000 / FPS))));
        const saved = await window.koko.saveVideo(gifBytes, gifWidth, gifHeight, durationMs, grant.authorizationId);
        savedVideoId = saved.id;
        setRoundVideoId(saved.id);
        setRoundVideoIsGif(true);
        setRoundCloudUploaded(current => current && saved.cloudUploaded === true);
        setRoundVideoUrl(URL.createObjectURL(new Blob([Uint8Array.from(gifBytes)], { type: 'image/gif' })));
        try { await onVideoCapture?.(saved); } catch { setCaptureNotice(th ? 'บันทึก GIF แล้ว แต่โหลดสถานะคลังไม่สำเร็จ' : 'GIF saved, but the library status did not refresh.'); }
      } else {
        if (!stream || !video) throw new Error(th ? 'ยังไม่ได้เชื่อมต่อกล้อง' : 'Camera is not connected.');
        if (typeof MediaRecorder === 'undefined') throw new Error(th ? 'เครื่องนี้ไม่รองรับการอัดวิดีโอ' : 'Video recording is not supported on this device.');
        const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
        let recordingStream = stream;
        let microphoneStream: MediaStream | null = null;
        let framedCanvas: HTMLCanvasElement | null = null;
        let frameBitmap: ImageBitmap | null = null;
        let stickerBitmaps: Awaited<ReturnType<typeof loadImageLayers>> = [];
        let drawFrame = 0;
        if (guestMode && (guestTemplate?.videoOverlay || guestTemplate?.videoTextLayers?.length || guestTemplate?.videoImageLayers?.length)) {
          if (guestTemplate.videoOverlay) frameBitmap = await createImageBitmap(await (await fetch(guestTemplate.videoOverlay)).blob());
          stickerBitmaps = await loadImageLayers(guestTemplate.videoImageLayers);
          await ensureFonts((guestTemplate.videoTextLayers ?? []).map(layer => layer.fontId));
          framedCanvas = document.createElement('canvas');
          const cameraSize = stream.getVideoTracks()[0]?.getSettings();
          const sourceWidth = frameBitmap ? frameBitmap.width : video.videoWidth || cameraSize?.width || 16;
          const sourceHeight = frameBitmap ? frameBitmap.height : video.videoHeight || cameraSize?.height || 9;
          const outputScale = 1920 / Math.max(sourceWidth, sourceHeight);
          framedCanvas.width = Math.max(2, Math.round(sourceWidth * outputScale / 2) * 2);
          framedCanvas.height = Math.max(2, Math.round(sourceHeight * outputScale / 2) * 2);
          const outputWidth = framedCanvas.width; const outputHeight = framedCanvas.height;
          const context = framedCanvas.getContext('2d');
          if (!context || !framedCanvas.captureStream) throw new Error(th ? 'ไม่สามารถสร้างวิดีโอพร้อมกรอบบนเครื่องนี้ได้' : 'Framed video recording is not supported on this device.');
          const renderFrame = () => {
            context.fillStyle = '#000'; context.fillRect(0, 0, outputWidth, outputHeight);
            if (video.videoWidth && video.videoHeight) {
              const scale = Math.max(outputWidth / video.videoWidth, outputHeight / video.videoHeight);
              const cropWidth = outputWidth / scale; const cropHeight = outputHeight / scale;
              context.drawImage(video, (video.videoWidth - cropWidth) / 2, (video.videoHeight - cropHeight) / 2, cropWidth, cropHeight, 0, 0, outputWidth, outputHeight);
            }
            if (frameBitmap) {
              const frame = guestTemplate!.videoFrame ?? { x: 0, y: 0, width: 100, height: 100 };
              const frameRect = normalizedRectToPixels(frame, outputWidth, outputHeight);
              context.drawImage(frameBitmap, frameRect.x, frameRect.y, frameRect.width, frameRect.height);
            }
            drawImageLayers(context, stickerBitmaps, outputWidth, outputHeight);
            drawTextLayers(context, guestTemplate?.videoTextLayers, outputWidth, outputHeight, fontStack);
            drawFrame = requestAnimationFrame(renderFrame);
          };
          renderFrame();
          recordingStream = framedCanvas.captureStream(30);
        }
        if (recordVideoAudio) {
          microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          if (controller.signal.aborted) {
            microphoneStream.getTracks().forEach(track => track.stop());
            throw new DOMException('Capture canceled', 'AbortError');
          }
          if (framedCanvas) microphoneStream.getAudioTracks().forEach(track => recordingStream.addTrack(track));
          else recordingStream = new MediaStream([...recordingStream.getVideoTracks(), ...microphoneStream.getAudioTracks()]);
        }
        let recorder: MediaRecorder;
        try {
          recorder = new MediaRecorder(recordingStream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 4_000_000, ...(recordVideoAudio ? { audioBitsPerSecond: 128_000 } : {}) });
        } catch (error) {
          microphoneStream?.getTracks().forEach(track => track.stop());
          if (framedCanvas) recordingStream.getVideoTracks().forEach(track => track.stop());
          throw error;
        }
        recorderRef.current = recorder;
        const chunks: Blob[] = [];
        const recordingStarted = performance.now();
        const clipPromise = new Promise<Blob>((resolve, reject) => {
          recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data); });
          recorder.addEventListener('error', () => reject(new Error(th ? 'กล้องอัดวิดีโอไม่สำเร็จ' : 'The camera could not record this clip.')), { once: true });
          recorder.addEventListener('stop', () => resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'video/webm' })), { once: true });
        });
        const stopOnCancel = () => { if (recorder.state === 'recording') recorder.stop(); };
        controller.signal.addEventListener('abort', stopOnCancel, { once: true });
        try { recorder.start(250); }
        catch (error) {
          microphoneStream?.getTracks().forEach(track => track.stop());
          if (framedCanvas) recordingStream.getVideoTracks().forEach(track => track.stop());
          throw error;
        }
        setRecordingVideo(true);
        const durationTimer = window.setTimeout(stopOnCancel, videoDuration * 1000);
        let clip: Blob;
        try { clip = await clipPromise; }
        finally {
          window.clearTimeout(durationTimer); controller.signal.removeEventListener('abort', stopOnCancel);
          if (drawFrame) cancelAnimationFrame(drawFrame);
          if (framedCanvas) recordingStream.getVideoTracks().forEach(track => track.stop());
          microphoneStream?.getTracks().forEach(track => track.stop());
          frameBitmap?.close();
          stickerBitmaps.forEach(layer => layer.bitmap.close());
        }
        if (controller.signal.aborted) throw new DOMException('Video recording canceled', 'AbortError');
        if (!clip.size || clip.size > 100 * 1024 * 1024 || !clip.type.toLowerCase().startsWith('video/webm')) throw new Error(th ? 'คลิปมีรูปแบบหรือขนาดที่ไม่รองรับ' : 'The clip format or file size is not supported.');
        const bytes = new Uint8Array(await clip.arrayBuffer());
        const trackSize = stream.getVideoTracks()[0]?.getSettings();
        const durationMs = Math.max(500, Math.min(30_000, Math.round(performance.now() - recordingStarted)));
        const saved = await window.koko.saveVideo(bytes, framedCanvas?.width || video.videoWidth || trackSize?.width || 1280, framedCanvas?.height || video.videoHeight || trackSize?.height || 720, durationMs, grant.authorizationId);
        savedVideoId = saved.id;
        setRoundVideoId(saved.id);
        setRoundCloudUploaded(current => current && saved.cloudUploaded === true);
        setRoundVideoIsGif(false);
        setRoundVideoUrl(URL.createObjectURL(clip));
        try { await onVideoCapture?.(saved); } catch { setCaptureNotice(th ? 'บันทึกคลิปแล้ว แต่โหลดสถานะคลังไม่สำเร็จ' : 'Clip saved, but the library status did not refresh.'); }
      }
      await window.koko.completeCaptureSession(sessionId, 'review');
      sessionFinished = true;
      // Spare shots: the guest chooses which photos go into the frame; the others stay in the library and the QR gallery.
      const composeRecords = guestMode && guestTemplate && roundRecords.length > guestTemplate.count ? await askGuestPick(roundRecords, guestTemplate.count, controller.signal) : roundRecords;
      if (guestMode && guestTemplate && composeRecords.length === guestTemplate.count) {
        try {
          const canvas = document.createElement('canvas');
          // Photos from the camera folder or USB arrive untouched, so only live-camera photos already carry the look.
          await drawComposition(canvas, composeRecords, guestTemplate, th, { lookApplied: !externalMode });
          // The guest's signature in the bottom-right corner, when the owner asked for it.
          const signature = answersRef.current?.signature;
          if (signature && loadGuestForm().signatureOnPhoto) await stampSignature(canvas, signature, guestTemplate.background);
          const [blob, jpegBlob] = await Promise.all([
            new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not create the composed image')), 'image/png')),
            new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode the composed image')), 'image/jpeg', 0.94))
          ]);
          setGuestCompositionUrl(URL.createObjectURL(blob));
          compositionPhotoIdRef.current = null;
          try { compositionPhotoIdRef.current = (await window.koko.saveComposition(new Uint8Array(await jpegBlob.arrayBuffer()), sessionId)).id; }
          catch { setCaptureNotice(th ? 'สร้างภาพประกอบแล้ว แต่บันทึกสำเนาเข้าคลังไม่สำเร็จ' : 'Composed image rendered, but its library copy could not be saved.'); }
          // Auto mode: get the print sheet ready now; it is sent when the round is finished, so a retake wastes no paper.
          const auto = loadAutoMode();
          if (shouldAutoPrint(auto, true)) {
            try {
              const sheet = printableSheet(canvas, guestTemplate, auto.stripTwoUp);
              const png = await new Promise<Blob>((resolve, reject) => sheet.toBlob(value => value ? resolve(value) : reject(new Error('Could not create print image')), 'image/png'));
              pendingPrintRef.current = new Uint8Array(await png.arrayBuffer());
              setGuestCopies(Math.max(1, allowedCopies(loadPrintLimits(), auto.copies, 0, eventPrinted(activeEventId)))); setPrintReady(true);
            } catch { setCaptureNotice(th ? 'เตรียมภาพสำหรับพิมพ์ไม่สำเร็จ กรุณาแจ้งเจ้าหน้าที่' : 'Could not prepare the print. Please ask the staff.'); }
          }
        } catch { setCaptureNotice(th ? 'บันทึกภาพต้นฉบับแล้ว แต่สร้างภาพจากเทมเพลตไม่สำเร็จ' : 'Original photos were saved, but the template image could not be rendered.'); }
      }
      setReviewCount(savedPhotoIds.length + (savedVideoId ? 1 : 0));
      setReviewing(true);
      void window.koko.syncPhotoCloudSession(sessionId).then(result => {
        if (roundSessionIdRef.current !== sessionId) return;
        setRoundShareUrl(result.shareUrl ?? '');
        setRoundCloudUploaded(result.mediaCount > 0 && result.uploadedCount === result.mediaCount);
        setCloudUnavailable(result.cloudAvailable === false);
        setBoothHosted(result.boothHosted === true);
        if (result.shareUrl) void window.koko.getReceiptSettings().then(value => { if (value.autoPrint) void printReceipt(sessionId, false); }).catch(() => undefined);
      }).catch(() => undefined);
    } catch (error) {
      const reason = controller.signal.aborted
        ? (th ? 'ยกเลิกรอบถ่ายแล้ว' : 'Capture session canceled')
        : (error instanceof Error ? friendlyErrorText(error.message, th) : (th ? 'ถ่ายไม่สำเร็จ' : 'Capture could not be completed'));
      if ((savedPhotoIds.length || savedVideoId) && sessionId) {
        try { await window.koko.completeCaptureSession(sessionId, 'review'); sessionFinished = true; } catch { /* Keep the saved photos accessible even if session bookkeeping fails. */ }
        setReviewCount(savedPhotoIds.length + (savedVideoId ? 1 : 0));
        setRoundIncomplete(!controller.signal.aborted);
        setReviewing(true);
        void window.koko.syncPhotoCloudSession(sessionId).then(result => {
          if (roundSessionIdRef.current !== sessionId) return;
          setRoundShareUrl(result.shareUrl ?? '');
          setRoundCloudUploaded(result.mediaCount > 0 && result.uploadedCount === result.mediaCount);
          setCloudUnavailable(result.cloudAvailable === false);
        setBoothHosted(result.boothHosted === true);
          if (result.shareUrl) void window.koko.getReceiptSettings().then(value => { if (value.autoPrint) void printReceipt(sessionId, false); }).catch(() => undefined);
        }).catch(() => undefined);
        setCaptureNotice(th ? `${reason} · บันทึกสื่อแล้ว ${savedPhotoIds.length + (savedVideoId ? 1 : 0)} รายการ` : `${reason} · ${savedPhotoIds.length + (savedVideoId ? 1 : 0)} item(s) saved.`);
      } else {
        setCaptureError(reason);
      }
    } finally {
      if (sessionId && !sessionFinished && !savedPhotoIds.length && !savedVideoId) {
        try { await window.koko.completeCaptureSession(sessionId, 'cancelled'); } catch { /* Session recovery handles an interrupted record. */ }
      }
      if (externalMode) void window.koko.externalRoundStop().catch(() => undefined);
      if (authorizationRef.current) void window.koko.cancelCapture(authorizationRef.current).catch(() => undefined);
      authorizationRef.current = '';
      abortRef.current = null;
      capturingRef.current = false;
      recorderRef.current = null;
      setRecordingVideo(false);
      setCountdownValue(null); setCaptureProgress(0); setCapturing(false);
    }
  }
  async function copyShareLink() {
    if (!roundShareUrl || !roundCloudUploaded) return;
    try {
      await navigator.clipboard.writeText(roundShareUrl);
      setCaptureNotice(th ? 'คัดลอกลิงก์โฟลเดอร์ภาพส่วนตัวแล้ว' : 'Private photo folder link copied');
    } catch {
      setCaptureNotice(th ? 'คัดลอกลิงก์ไม่ได้ ลองเริ่มแอปใหม่แล้วทำซ้ำ' : 'Could not copy the folder link. Restart the app and try again.');
    }
  }
  async function retryCloudUpload() {
    if (!roundSessionId || cloudSyncing) return;
    setCloudSyncing(true);
    try {
      const result = await window.koko.syncPhotoCloudSession(roundSessionId);
      setRoundShareUrl(result.shareUrl ?? '');
      const complete = result.mediaCount > 0 && result.uploadedCount === result.mediaCount;
      setRoundCloudUploaded(complete);
      setCloudUnavailable(result.cloudAvailable === false);
        setBoothHosted(result.boothHosted === true);
      setCaptureNotice(complete
        ? (th ? 'อัปโหลดภาพและวิดีโอทั้งหมดแล้ว' : 'All photos and videos uploaded')
        : (th ? `อัปโหลดแล้ว ${result.uploadedCount}/${result.mediaCount} ไฟล์` : `Uploaded ${result.uploadedCount}/${result.mediaCount} media files`));
    } catch (error) {
      setCaptureNotice(error instanceof Error ? friendlyErrorText(error.message, th) : (th ? 'อัปโหลดภาพไม่สำเร็จ' : 'Photo upload failed'));
    } finally { setCloudSyncing(false); }
  }
  async function retakeRound() {
    pendingPrintRef.current = null; setAutoFinishLeft(null);
    const sessionId = roundSessionIdRef.current;
    if (sessionId) await window.koko.completeCaptureSession(sessionId, 'retaken').catch(() => undefined);
    setReviewing(false);
    setReviewCount(0);
    setRoundPhotoIds([]);
    setRoundVideoId('');
    setRoundVideoUrl('');
    setGuestCompositionUrl('');
    void capture();
  }
  /** The guest decorated their picture: show it, print it instead of the plain one, and add it to the round (library, cloud, QR). */
  async function saveDecorated(canvas: HTMLCanvasElement) {
    const toBlob = (type: string, quality?: number) => new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode the picture')), type, quality));
    try {
      const [png, jpeg] = await Promise.all([toBlob('image/png'), toBlob('image/jpeg', 0.94)]);
      setGuestCompositionUrl(URL.createObjectURL(png));
      if (pendingPrintRef.current && guestTemplate) {
        const sheet = printableSheet(canvas, guestTemplate, loadAutoMode().stripTwoUp);
        pendingPrintRef.current = new Uint8Array(await (await new Promise<Blob>((resolve, reject) => sheet.toBlob(value => value ? resolve(value) : reject(new Error('Could not create print image')), 'image/png'))).arrayBuffer());
      }
      if (compositionPhotoIdRef.current) {
        await window.koko.saveEditedPhoto(compositionPhotoIdRef.current, new Uint8Array(await jpeg.arrayBuffer()));
        const sessionId = roundSessionIdRef.current;
        if (sessionId) void window.koko.syncPhotoCloudSession(sessionId).catch(() => undefined);
      }
      setDecorating(false);
    } catch { setCaptureNotice(th ? 'บันทึกรูปที่ตกแต่งไม่สำเร็จ ลองอีกครั้งหรือแจ้งเจ้าหน้าที่' : 'Could not save the decorated picture. Try again or ask the staff.'); setDecorating(false); }
  }
  async function confirmRound() {
    setAutoFinishLeft(null);
    const sessionId = roundSessionIdRef.current;
    if (sessionId) await window.koko.completeCaptureSession(sessionId, 'confirmed').catch(() => undefined);
    const print = pendingPrintRef.current;
    pendingPrintRef.current = null; setPrintReady(false); answersRef.current = null;
    if (print) {
      const auto = loadAutoMode();
      if (shouldAutoPrint(auto, true)) {
        const limits = loadPrintLimits();
        const copies = allowedCopies(limits, limits.guestChoose ? guestCopies : auto.copies, 0, eventPrinted(activeEventId));
        if (copies < 1) setCaptureNotice(th ? 'พิมพ์ครบตามจำนวนที่งานนี้กำหนดแล้ว รับรูปทาง QR ได้เลย' : 'This event has used all its prints. Get your photos with the QR code.');
        else try { await submitAutoPrint(print, auto, copies); recordEventPrints(activeEventId, copies); if (sessionId) void window.koko.reportPrints(sessionId, copies).catch(() => undefined); setCaptureNotice(th ? 'กำลังพิมพ์รูปของคุณ รับได้ที่เครื่องพิมพ์' : 'Printing your photo. Pick it up at the printer.'); }
        catch { setCaptureNotice(th ? 'พิมพ์รูปอัตโนมัติไม่สำเร็จ กรุณาแจ้งเจ้าหน้าที่' : 'Automatic printing failed. Please ask the staff.'); }
      }
    }
    setReviewing(false);
    setReviewCount(0);
    if (guestMode) {
      // Hand the booth to the next guest with a clean screen instead of the previous guest's photos.
      setRoundPhotoIds([]);
      setRoundVideoId('');
      setRoundVideoUrl('');
      setGuestCompositionUrl('');
    }
  }
  // Auto mode: the result stays on screen for a while, then the round finishes by itself (and prints) for the next guest.
  const confirmRef = useRef(confirmRound);
  confirmRef.current = confirmRound;
  useEffect(() => {
    // A round that could not take every photo waits for staff instead.
    if (!reviewing || roundIncomplete || emailTyping || decorating) { setAutoFinishLeft(null); return; }
    const delay = autoFinishDelay(loadAutoMode(), guestMode);
    if (delay === null) return;
    let left = delay;
    setAutoFinishLeft(left);
    const timer = window.setInterval(() => {
      left -= 1;
      setAutoFinishLeft(left);
      if (left <= 0) { window.clearInterval(timer); void confirmRef.current(); }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [reviewing, guestMode, roundIncomplete, emailTyping, decorating]);
  useEffect(() => { if (!reviewing) { setEmailTyping(false); setDecorating(false); } }, [reviewing]);
  useVoiceGuide({ active: guestMode, countdown: countdownValue, countdownFrom: countdown, shot: Math.max(1, captureProgress), reviewing, recordingVideo });
  function cancelSession() { abortRef.current?.abort(); }
  const labels: Record<CameraStatus, string> = {
    searching: th ? 'กำลังค้นหากล้อง' : 'Searching for cameras',
    detected: th ? 'พบกล้องแล้ว กด “เริ่มภาพตัวอย่าง”' : 'Camera found: press “Start preview”',
    'not-found': th ? 'ไม่พบกล้อง' : 'No camera found',
    connecting: th ? 'กำลังเชื่อมต่อกล้อง' : 'Connecting to camera',
    ready: th ? 'พร้อมใช้งาน' : 'Ready',
        'permission-denied': th ? 'ไม่ได้รับอนุญาตให้ใช้กล้อง' : 'Camera permission denied',
    busy: th ? 'กล้องกำลังถูกใช้งาน' : 'Camera is in use',
    disconnected: th ? 'กล้องถูกถอดออก' : 'Camera disconnected',
    error: th ? 'เกิดข้อผิดพลาดกับกล้อง' : 'Camera error'
  };

  const storageSpaceLow = hasLowPhotoStorage(storageAvailableBytes);
  const autoShutterOn = externalMode && loadRemoteShutter().enabled;
  const captureDisabled = capturing || !storageReady || storageSpaceLow || cameraState !== 'ready' || noSignal || (externalMode && (captureMode !== 'photo' || !(externalSources.usbReady || externalSources.folder || externalSources.phone)));
  const roundPhotos = roundPhotoIds.map(id => photos.find(photo => photo.id === id)).filter((photo): photo is PhotoRecord => Boolean(photo));
  async function runSamplePhotoSession() {
    if (capturingRef.current || captureMode !== 'photo') return;
    if (!storageReady) { setCaptureError(th ? 'เลือกโฟลเดอร์เก็บภาพก่อนเริ่มโหมดทดลอง' : 'Choose a photo storage folder before starting the sample session.'); return; }
    if (storageSpaceLow) { setCaptureError(th ? `พื้นที่ว่างน้อยกว่า ${formatStorageSpace(MIN_FREE_PHOTO_STORAGE_BYTES)} กรุณาเพิ่มพื้นที่ก่อนเริ่มถ่าย` : `Free space is below ${formatStorageSpace(MIN_FREE_PHOTO_STORAGE_BYTES)}. Make more room before capturing.`); return; }
    capturingRef.current = true;
    setCapturing(true); setCaptureError(''); setCaptureNotice(''); setRoundIncomplete(false); setRoundShareUrl(''); setCloudUnavailable(false); setRoundCloudUploaded(false);
    setRoundPhotoIds([]); setRoundVideoId(''); setRoundVideoUrl(''); setGuestCompositionUrl('');
    const template = guestMode ? guestTemplate : null;
    const requestedCount = template?.count ?? photoCount;
    const records: PhotoRecord[] = [];
    const savedIds: string[] = [];
    let sessionId = '';
    let finished = false;
    let authorizationId = '';
    try {
      const grant = await window.koko.beginCapture(requestedCount, template, 'photo');
      sessionId = grant.sessionId; authorizationId = grant.authorizationId;
      authorizationRef.current = authorizationId; roundSessionIdRef.current = sessionId;
      setRoundSessionId(sessionId); setRoundShareUrl(grant.cloudShareUrl ?? '');
      for (let index = 0; index < requestedCount; index++) {
        setCaptureProgress(index + 1);
        const response = await fetch(new URL(`./demo/portrait-${['one', 'two', 'three', 'four'][index]}.svg`, window.location.href));
        if (!response.ok) throw new Error('A built-in sample photo could not be loaded.');
        const bitmap = await decodeSampleImage(await response.blob());
        const scale = Math.min(1, 2400 / Math.max(bitmap.naturalWidth, bitmap.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(2, Math.round(bitmap.naturalWidth * scale)); canvas.height = Math.max(2, Math.round(bitmap.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Sample photo canvas is unavailable.');
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const jpeg = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode the sample photo.')), 'image/jpeg', .94));
        const saved = await window.koko.savePhoto(new Uint8Array(await jpeg.arrayBuffer()), authorizationId);
        savedIds.push(saved.id); setRoundPhotoIds(current => [...current, saved.id]);
        try { records.push((await window.koko.readPhoto(saved.id)).photo); } catch { /* Saved sample remains available in the library. */ }
        await onCapture?.(saved);
      }
      await window.koko.completeCaptureSession(sessionId, 'review'); finished = true;
      if (template && records.length === template.count) {
        const canvas = document.createElement('canvas');
        await drawComposition(canvas, records, template, th);
        const [png, jpeg] = await Promise.all([
          new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not render the sample composition.')), 'image/png')),
          new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode the sample composition.')), 'image/jpeg', .94))
        ]);
        setGuestCompositionUrl(URL.createObjectURL(png));
        await window.koko.saveComposition(new Uint8Array(await jpeg.arrayBuffer()), sessionId);
      }
      setReviewCount(savedIds.length); setReviewing(true);
      void window.koko.syncPhotoCloudSession(sessionId).then(result => {
        if (roundSessionIdRef.current !== sessionId) return;
        setRoundShareUrl(result.shareUrl ?? ''); setRoundCloudUploaded(result.mediaCount > 0 && result.uploadedCount === result.mediaCount); setCloudUnavailable(result.cloudAvailable === false);
        setBoothHosted(result.boothHosted === true);
      }).catch(() => undefined);
      setCaptureNotice(th ? 'โหมดทดลองใช้ภาพตัวอย่าง ระบบบันทึกภาพลงคลังแล้ว' : 'Sample session complete. The images were saved to your library.');
    } catch (error) {
      const message = error instanceof Error ? friendlyErrorText(error.message, th) : (th ? 'โหมดทดลองทำงานไม่สำเร็จ' : 'Sample session could not be completed.');
      if (sessionId && savedIds.length && !finished) {
        try { await window.koko.completeCaptureSession(sessionId, 'review'); finished = true; } catch { /* Keep saved sample files available. */ }
        setReviewCount(savedIds.length); setReviewing(true);
        void window.koko.syncPhotoCloudSession(sessionId).catch(() => undefined);
        setCaptureNotice(`${message} · ${savedIds.length} ${th ? 'ภาพถูกบันทึกแล้ว' : 'sample photo(s) saved.'}`);
      } else setCaptureError(message);
    } finally {
      if (authorizationId) void window.koko.cancelCapture(authorizationId).catch(() => undefined);
      authorizationRef.current = ''; setCaptureProgress(0); setCapturing(false); capturingRef.current = false;
    }
  }
  function activateCapture() {
    if (recordingVideo && recorderRef.current?.state === 'recording') recorderRef.current.stop();
    else if (guestMode && !capturingRef.current && !reviewing && loadGuestForm().enabled) setFormOpen(true);
    else void capture();
  }
  // Guest mode words and share buttons come from the event's guest-screen settings (edited in Event > Guest screen).
  const guestWords = screenText(guestScreen, th, { eventName: activeEventName ?? null, photoCount: guestTemplate?.count ?? photoCount });
  const guestButton = (id: ShareButtonId) => guestScreen.share.buttons.find(button => button.id === id);
  const guestButtonShown = (id: ShareButtonId) => !guestMode || Boolean(guestButton(id)?.visible);
  // Order, colour and picture of each share button come from the settings (the buttons share one flex row).
  const guestButtonLook = (id: ShareButtonId): React.CSSProperties | undefined => guestMode ? { order: guestScreen.share.buttons.findIndex(button => button.id === id), ...shareButtonStyle(guestButton(id)) } : undefined;
  return <section className={`camera-panel ${onCapture ? 'studio-layout' : 'diagnostics-layout'} ${guestMode ? 'guest-camera-panel' : ''} ${guestMode && reviewing ? 'guest-reviewing' : ''} ${guestMode ? `share-${guestScreen.share.layout}` : ''}`} aria-label={th ? 'กล้อง' : 'Camera'}>
    <div className="studio-left">
      <div className="camera-selector-row">
        <span className={`camera-status-pill ${noSignal ? 'is-error' : cameraState === 'ready' ? 'is-ready' : cameraState === 'permission-denied' || cameraState === 'error' || cameraState === 'disconnected' ? 'is-error' : ''}`} role="status"><i />{noSignal ? (th ? 'ไม่ได้รับภาพจากกล้อง' : 'No picture from camera') : cameraState === 'ready' ? (th ? 'เชื่อมต่อแล้ว' : 'Connected') : labels[cameraState]}</span>
        <label className="camera-select-label"><span>{th ? 'กล้อง' : 'Camera'}</span><select value={selectedId} onChange={event => { const id = event.target.value; setSelectedId(id); selectedIdRef.current = id; void connect(id || undefined); }} disabled={cameraState === 'connecting' || capturing} aria-label={th ? 'เลือกกล้อง' : 'Select camera'}>
          <option value="">{th ? 'กล้องเริ่มต้น' : 'Default camera'}</option>
          <option value={EXTERNAL_CAMERA_ID}>{th ? 'ถ่ายที่ตัวกล้อง / มือถือ (USB / โฟลเดอร์ / Wi‑Fi)' : 'Shoot on camera or phone (USB / folder / Wi‑Fi)'}</option>
          {devices.map((device, index) => <option value={device.deviceId} key={device.deviceId || index}>{device.label || `${th ? 'กล้อง' : 'Camera'} ${index + 1}`}</option>)}
        </select></label>
        <button className="icon-button camera-settings-button" onClick={onOpenSettings} title={th ? 'ตั้งค่ากล้อง' : 'Camera settings'} aria-label={th ? 'ตั้งค่ากล้อง' : 'Camera settings'}><Icon name="settings" /></button>
      </div>
      <p className="camera-capability-note">{th ? 'กล้องเว็บแคมถ่ายภาพจากเฟรมสดและอัดคลิปสั้นลงเครื่องได้ ส่วนกล้อง DSLR / มิเรอร์เลส ให้เลือก "ถ่ายที่ตัวกล้อง" (เปิดกดชัตเตอร์อัตโนมัติผ่าน digiCamControl ได้ในตั้งค่า)' : 'Webcams can save a still frame or record a short local clip. For a DSLR or mirrorless camera choose "Shoot on camera" (automatic shutter through digiCamControl is in Settings).'}</p>
      <div className={`camera-preview ${stream ? 'has-stream' : ''}`}>
        {externalMode ? <div className="camera-placeholder">{countdownValue === null && <><span className="placeholder-icon"><Icon name="camera" size={32} /></span><strong>{capturing ? autoShutterOn ? (th ? `กำลังถ่ายภาพที่ ${captureProgress || 1}/${photoCount} — รอรูปจากกล้อง` : `Taking photo ${captureProgress || 1}/${photoCount} — waiting for the camera`) : (th ? `รอรูปจากกล้อง ${captureProgress || 1}/${photoCount} — กดชัตเตอร์ที่กล้อง` : `Waiting for camera photo ${captureProgress || 1}/${photoCount} — press the shutter`) : (th ? 'โหมดถ่ายที่ตัวกล้อง' : 'Shoot-on-camera mode')}</strong><small>{externalSources.usbReady || externalSources.folder || externalSources.phone ? autoShutterOn ? (th ? `กดปุ่มถ่ายเพื่อเริ่มรอบ โปรแกรมจะนับถอยหลังแล้วกดชัตเตอร์กล้องให้เอง${window.koko.isMacOS ? '' : ' (digiCamControl)'}` : `Press capture to start a round; Keepsake counts down and presses the camera shutter itself${window.koko.isMacOS ? '' : ' (digiCamControl)'}.`) : (th ? 'กดปุ่มถ่ายเพื่อเริ่มรอบ แล้วกดชัตเตอร์ที่กล้องหรือถ่ายจากมือถือ ภาพจะเข้ามาเอง' : 'Press capture to start a round, then shoot on the camera or phone. Photos arrive on their own.') : externalSources.usbBusy ? (th ? 'พบกล้องแต่เข้าถึงรูปไม่ได้ ปิดโปรแกรมอื่นที่ใช้กล้อง (เช่น EOS Webcam Utility) แล้วลองใหม่' : 'Camera found but its photos are not reachable. Close other programs using it (e.g. EOS Webcam Utility).') : (th ? 'ยังไม่ได้เปิดรับรูปจากกล้อง ไปที่ตั้งค่า แล้วเปิด "ใช้มือถือเป็นกล้อง" "ดึงภาพจากกล้องผ่าน USB" หรือเลือกโฟลเดอร์กล้อง' : 'No camera import is on. Open Settings and turn on phone camera, USB import or choose a camera folder.')}</small></>}</div> : stream ? <div className="video-composition-preview" style={{ '--preview-aspect': previewVideoAspect } as React.CSSProperties}><video ref={videoRef} autoPlay muted playsInline aria-label={th ? 'ภาพสดจากกล้อง' : 'Live camera preview'} onLoadedMetadata={event => { const item = event.currentTarget; if (item.videoWidth && item.videoHeight) setCameraAspect(item.videoWidth / item.videoHeight); }} onResize={event => { const item = event.currentTarget; if (item.videoWidth && item.videoHeight) setCameraAspect(item.videoWidth / item.videoHeight); }} />{livePropKey && <canvas ref={facePropsCanvasRef} className="face-props-live" aria-hidden="true" />}{guestMode && captureMode === 'video' && guestTemplate?.videoOverlay && <img className="video-frame-preview" src={guestTemplate.videoOverlay} alt={th ? 'ตัวอย่างกรอบวิดีโอ' : 'Video frame preview'} style={guestTemplate.videoFrame ? { inset: 'auto', left: `${guestTemplate.videoFrame.x}%`, top: `${guestTemplate.videoFrame.y}%`, width: `${guestTemplate.videoFrame.width}%`, height: `${guestTemplate.videoFrame.height}%` } : undefined} />}{guestMode && captureMode === 'video' && guestTemplate?.videoImageLayers?.map(layer => <img key={layer.id} className="video-sticker-live" src={layer.src} alt="" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.width}%`, height: `${layer.height}%` }} />)}{guestMode && captureMode === 'video' && guestTemplate?.videoTextLayers?.map(layer => <span key={layer.id} className="video-text-live" style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.width}%`, color: layer.color, fontSize: `${layer.fontSize}cqh`, textAlign: layer.align }}>{layer.text}</span>)}</div> : <div className="camera-placeholder"><span className="placeholder-icon"><Icon name="camera" size={32} /></span><strong>{labels[cameraState]}</strong><small>{cameraState === 'permission-denied' ? (th ? 'อนุญาตการเข้าถึงกล้องในการตั้งค่าระบบ' : 'Allow camera access in system settings') : cameraState === 'not-found' ? (th ? 'เชื่อมต่อกล้องแล้วกดเริ่มภาพตัวอย่าง' : 'Connect a camera, then start the live preview') : (th ? 'เริ่มภาพตัวอย่างเพื่อจัดเฟรมภาพถ่าย' : 'Start the live preview to frame your photograph')}</small>{cameraState !== 'connecting' && <button className="preview-start" onClick={() => cameraState === 'permission-denied' && onOpenSettings ? onOpenSettings() : void connect(selectedId || undefined)}><Icon name={cameraState === 'permission-denied' && onOpenSettings ? 'settings' : 'camera'} size={16} />{cameraState === 'permission-denied' && onOpenSettings ? (th ? 'เปิดการตั้งค่าอุปกรณ์' : 'Device settings') : (th ? 'เริ่มภาพตัวอย่าง' : 'Start live preview')}</button>}</div>}
        <div className="preview-corners" aria-hidden="true"><i /><i /><i /><i /></div>
        <div className="preview-tools" aria-label={th ? 'เครื่องมือแสดงภาพ' : 'Preview tools'}>
          <button className={showGrid ? 'selected' : ''} onClick={() => setShowGrid(value => !value)} title={th ? 'เส้นช่วยจัดองค์ประกอบ' : 'Composition grid'} aria-label={th ? 'สลับเส้นช่วยจัดองค์ประกอบ' : 'Toggle composition grid'} aria-pressed={showGrid}><Icon name="grid" /></button>
        </div>
        {showGrid && stream && <div className="composition-grid" aria-hidden="true"><i /><i /><i /><i /></div>}
        {stream && <span className="live-badge"><i /> LIVE</span>}
        {!stream && cameraState === 'connecting' && <div className="preview-loading" role="status"><span className="loading-mark">◌</span>{th ? 'กำลังเชื่อมต่อกล้อง…' : 'Connecting camera…'}</div>}
        {countdownValue !== null && <div className="countdown-overlay" role="status">{countdownValue}{guestMode && guestWords.hint && <small className="countdown-hint">{guestWords.hint}</small>}{captureMode === 'photo' && shotCount > 1 && <small className="countdown-shot">{th ? `ภาพที่ ${Math.max(captureProgress, 1)}/${shotCount}` : `Photo ${Math.max(captureProgress, 1)}/${shotCount}`}</small>}</div>}{pick && <GuestPhotoPicker th={th} shots={pick.shots} need={pick.need} onDone={ids => pickDoneRef.current?.(ids)} />}
      </div>
      {onCapture && !stream && captureMode === 'photo' && <section className="sample-session-card"><div><strong>{th ? 'ทดลองโดยไม่ใช้กล้อง' : 'Try a sample session'}</strong><small>{th ? 'ใช้ภาพตัวอย่างในแอป เพื่อทดสอบการบันทึก เทมเพลต คลังภาพ และอัลบั้ม' : 'Use built-in sample portraits to try saving, templates, the library, and private albums.'}</small></div><button className="camera-secondary" type="button" onClick={() => void runSamplePhotoSession()} disabled={!storageReady || storageSpaceLow || capturing || reviewing}>{capturing ? (th ? 'กำลังบันทึกตัวอย่าง…' : 'Saving samples…') : (th ? `เริ่มตัวอย่าง ${guestMode && guestTemplate ? guestTemplate.count : photoCount} ภาพ` : `Preview ${guestMode && guestTemplate ? guestTemplate.count : photoCount} sample photo(s)`)}</button></section>}
      {onCapture && <>
        {guestMode && reviewing && guestCompositionUrl && <section className="guest-composition"><img src={guestCompositionUrl} alt={th ? 'ภาพของคุณ' : 'Your photo'} /></section>}{decorating && guestCompositionUrl && <GuestDecorator th={th} imageUrl={guestCompositionUrl} onCancel={() => setDecorating(false)} onDone={saveDecorated} />}
        <div className="capture-strip">
          <div className="strip-main"><div className="strip-heading"><span className="panel-kicker">{guestMode ? (th ? 'ภาพในรอบนี้' : 'THIS ROUND') : (th ? 'ภาพล่าสุด' : 'CAPTURE STRIP')}</span><small>{guestMode ? `${roundPhotos.length} ${th ? 'ภาพ' : roundPhotos.length === 1 ? 'photo' : 'photos'}` : photos.length ? `${photos.length} ${th ? 'ภาพล่าสุด' : 'recent photos'}` : (th ? 'ยังไม่มีภาพที่บันทึก' : 'No saved photos yet')}</small></div>
            {guestMode ? roundPhotos.length ? <div className="guest-round-grid">{roundPhotos.map(photo => <button className="guest-round-photo" key={photo.id} onClick={() => onOpenPhoto?.(photo)} aria-label={th ? 'ดูภาพที่ถ่ายในรอบนี้' : 'View a photo from this round'}><PhotoThumb photo={photo} /></button>)}</div> : <div className="strip-empty">{th ? 'ภาพที่ถ่ายในรอบนี้จะแสดงที่นี่' : 'Photos from this round will appear here.'}</div> : photos.length ? <div className="strip-photos">{photos.slice(0, 4).map(photo => <div className="strip-photo" key={photo.id}><button className="strip-thumb" onClick={() => onOpenPhoto?.(photo)} aria-label={th ? 'เปิดดูภาพ' : 'Preview photo'}><PhotoThumb photo={photo} /></button><div className="strip-photo-actions"><button onClick={() => onExportPhoto?.(photo)} title={th ? 'ส่งออกภาพ' : 'Export photo'} aria-label={th ? 'ส่งออกภาพ' : 'Export photo'}><Icon name="download" size={14} /></button><button onClick={() => onDeletePhoto?.(photo)} title={th ? 'ลบภาพ' : 'Delete photo'} aria-label={th ? 'ลบภาพ' : 'Delete photo'}><Icon name="close" size={14} /></button></div></div>)}</div> : <div className="strip-empty">{th ? 'ภาพที่ถ่ายสำเร็จจะแสดงที่นี่' : 'Photos from this session will appear here.'}</div>}
          </div>
          <div className="capture-actions"><button className={`capture-disc ${recordingVideo ? 'is-recording' : ''}`} onClick={activateCapture} disabled={(captureDisabled && !recordingVideo) || reviewing} aria-label={recordingVideo ? (th ? 'หยุดอัดวิดีโอ' : 'Stop video') : (captureMode === 'video' ? (th ? 'เริ่มอัดวิดีโอ' : 'Record video') : (th ? 'ถ่ายภาพ' : 'Capture'))}><span>{recordingVideo ? <i className="recording-mark" /> : capturing ? <span className="loading-mark">◌</span> : <Icon name="camera" size={27} />}</span></button><span className="capture-caption">{recordingVideo ? (th ? 'กำลังอัด · แตะเพื่อหยุด' : 'RECORDING · TAP TO STOP') : capturing ? (captureMode === 'photo' ? (th ? `${captureProgress || 1}/${photoCount} กำลังบันทึก` : `${captureProgress || 1}/${photoCount} SAVING`) : (th ? 'กำลังเตรียมวิดีโอ…' : 'PREPARING VIDEO…')) : captureMode === 'video' ? (th ? 'อัดวิดีโอ' : 'RECORD VIDEO') : guestMode ? guestWords.captureLabel : (th ? 'ถ่ายภาพ' : 'CAPTURE')}</span>{!guestMode && <button className="export-latest" onClick={() => photos[0] && onExportPhoto?.(photos[0])} disabled={!photos.length}>{th ? 'ส่งออกล่าสุด' : 'Export latest'}</button>}</div>
        </div>
        {guestMode && reviewing && roundVideoUrl && <section className="guest-composition">{roundVideoIsGif /* eslint-disable-line @next/next/no-img-element */ ? <img src={roundVideoUrl} alt={th ? 'GIF ของคุณ' : 'Your GIF'} /> : <video controls playsInline src={roundVideoUrl} aria-label={th ? 'คลิปวิดีโอของคุณ' : 'Your recorded clip'} />}<button type="button" className="camera-secondary" onClick={() => roundVideoId && void window.koko.exportVideo(roundVideoId)}>{th ? 'ส่งออกคลิปวิดีโอ' : 'Export video clip'} ↓</button></section>}
        {reviewing ? <div className="capture-feedback review-feedback" role="status"><div><strong>{guestMode ? guestWords.heading : (th ? 'ตรวจสอบผลงานของคุณ' : 'Review your capture')}</strong><span>{guestMode ? guestWords.shareMessage : (th ? `บันทึกแล้ว ${reviewCount} รายการ · ไฟล์ต้นฉบับยังอยู่ในคลัง` : `${reviewCount} item(s) saved · original files stay in the library`)}</span></div>{autoFinishLeft !== null && autoFinishLeft > 0 && <span className="auto-finish">{th ? `จบรอบอัตโนมัติใน ${autoFinishLeft} วินาที` : `Finishing automatically in ${autoFinishLeft}s`}</span>}{guestMode && printReady && (() => { const limits = loadPrintLimits(); if (!limits.guestChoose) return null; const most = printsLeft(limits, 0, eventPrinted(activeEventId)); if (most < 1) return <span className="guest-copies-note">{th ? 'งานนี้พิมพ์ครบแล้ว รับรูปทาง QR ได้เลย' : 'Prints are used up for this event; use the QR code.'}</span>; return <div className="guest-copies" role="group" aria-label={th ? 'จำนวนรูปที่จะพิมพ์' : 'Copies to print'}><span>{th ? 'พิมพ์กี่ใบ?' : 'How many prints?'}</span><button type="button" onClick={() => setGuestCopies(c => Math.max(1, c - 1))} disabled={guestCopies <= 1} aria-label={th ? 'ลดจำนวน' : 'Fewer'}>−</button><output aria-live="polite">{Math.min(guestCopies, most)}</output><button type="button" onClick={() => setGuestCopies(c => Math.min(most, c + 1))} disabled={guestCopies >= most} aria-label={th ? 'เพิ่มจำนวน' : 'More'}>+</button></div>; })()}{guestMode && roundIncomplete && <span className="guest-review-warning" role="alert">{th ? 'ถ่ายได้ไม่ครบตามที่ตั้งไว้ กรุณาเลือก “ถ่ายใหม่” หรือแจ้งเจ้าหน้าที่' : 'Not every photo could be taken. Tap Retake to try again, or ask the staff.'}</span>}<div className="review-actions">{roundPhotos[0] && guestButtonShown('view') && <button type="button" style={guestButtonLook('view')} onClick={() => onOpenPhoto?.(roundPhotos[0])}>{guestMode ? <ShareButtonContent button={guestButton('view')} label={guestWords.label('view')} /> : (th ? 'ดูภาพ' : 'View photo')}</button>}{guestMode && captureMode === 'photo' && guestCompositionUrl && loadDecorate().enabled && guestButtonShown('decorate') && <button type="button" className="guest-decorate-open" style={guestButtonLook('decorate')} onClick={() => setDecorating(true)}><ShareButtonContent button={guestButton('decorate')} label={guestWords.label('decorate')} /></button>}{roundVideoId && <button type="button" onClick={() => void window.koko.exportVideo(roundVideoId)}>{th ? 'บันทึกคลิป' : 'Save clip'}</button>}{guestButtonShown('retake') && <button type="button" className="review-retake" style={guestButtonLook('retake')} onClick={() => void retakeRound()}>{captureMode === 'video' ? (th ? 'อัดใหม่' : 'Record again') : guestMode ? <ShareButtonContent button={guestButton('retake')} label={guestWords.label('retake')} /> : (th ? 'ถ่ายใหม่' : 'Retake')}</button>}<button type="button" className="review-confirm" style={guestButtonLook('done')} onClick={() => void confirmRound()}>{guestMode ? <ShareButtonContent button={guestButton('done')} label={guestWords.label('done')} /> : (th ? 'ยืนยันจบรอบ' : 'Finish round')}</button></div></div> : (captureError || captureNotice || !storageReady) && <div className={`capture-feedback ${captureError ? 'has-error' : ''}`} role={captureError ? 'alert' : 'status'}>{captureError || captureNotice || (th ? 'เลือกโฟลเดอร์จัดเก็บใน "ตั้งค่าเครื่อง" ก่อนเริ่ม' : 'Choose a storage folder in Settings before capturing.')}</div>}
        {reviewing && (roundPhotoIds.length > 0 || roundVideoId) && (!guestMode || roundShareUrl) && <div className="photo-cloud-share" role="status">{roundShareUrl ? <><span>{roundCloudUploaded ? (boothHosted ? (th ? 'ผลงานรอบนี้พร้อมให้แขกสแกน QR เพื่อโหลดแล้ว (ส่งจากเครื่องนี้)' : 'This round is ready for guests to scan and download (served from this computer).') : (th ? 'อัปโหลดผลงานรอบนี้ไปยังอัลบั้มส่วนตัวแล้ว' : 'This session is uploaded to its private album.')) : (th ? 'สแกนได้เลย — รูปกำลังอัปโหลดและจะขึ้นในหน้าเองเมื่อเน็ตพร้อม' : 'Scan now: photos are uploading and appear on the page by themselves.')}</span>{!roundCloudUploaded && !guestMode && <button type="button" onClick={() => void retryCloudUpload()} disabled={cloudSyncing}>{cloudSyncing ? (th ? 'กำลังอัปโหลด…' : 'Uploading…') : (th ? 'ลองอัปโหลดอีกครั้ง' : 'Retry upload')}</button>}<button type="button" onClick={() => void copyShareLink()}>{th ? 'คัดลอกลิงก์อัลบั้ม' : 'Copy private album link'} ↗</button>{receiptSettings.ready && !guestMode && <span className="receipt-print-controls"><button type="button" onClick={() => void printReceipt(roundSessionId, true)} disabled={receiptBusy}>{receiptBusy ? (th ? 'กำลังพิมพ์…' : 'Printing…') : (th ? `พิมพ์ใบเสร็จ QR × ${receiptCopies}` : `Print QR receipt × ${receiptCopies}`)}</button><button type="button" aria-label={th ? 'ลดจำนวนใบ' : 'Fewer slips'} onClick={() => setReceiptCopies(count => Math.max(1, count - 1))}>−</button><button type="button" aria-label={th ? 'เพิ่มจำนวนใบ' : 'More slips'} onClick={() => setReceiptCopies(count => Math.min(10, count + 1))}>+</button></span>}{guestMode && !boothHosted && roundSessionId && loadGuestEmail().enabled && <GuestEmailShare key={roundSessionId} th={th} sessionId={roundSessionId} onTyping={setEmailTyping} />}{shareQrDataUrl && <div className="private-album-qr"><img src={shareQrDataUrl} alt={th ? 'QR สำหรับเปิดอัลบั้มส่วนตัว' : 'QR code for this private album'} /><small>{guestMode ? guestWords.qrCaption : (th ? 'สแกนเพื่อดูและดาวน์โหลดภาพ/วิดีโอ' : 'Scan to view and download this session')}</small></div>}</> : cloudUnavailable ? <span>{th ? 'บันทึกในเครื่องแล้ว — แผนของคุณไม่รวมอัลบั้มออนไลน์' : 'Saved on this computer. Your plan does not include online albums.'}</span> : <><span>{th ? 'ผลงานอยู่ในเครื่องแล้ว — ยังอัปโหลดไม่ครบ' : 'Media is saved locally; cloud upload is incomplete.'}</span><button type="button" onClick={() => void retryCloudUpload()} disabled={cloudSyncing}>{cloudSyncing ? (th ? 'กำลังอัปโหลด…' : 'Uploading…') : (th ? 'ลองอัปโหลดอีกครั้ง' : 'Retry upload')}</button></>}{captureNotice && <span>{captureNotice}</span>}</div>}
          <div className="event-session-panel"><span className="event-icon"><Icon name="calendar" /></span><div className="event-copy"><span className="panel-kicker">EVENT SESSION</span><strong>{activeEventName || (th ? 'เซสชันในเครื่อง' : 'Local photo session')}</strong><small>{storageReady ? (th ? `โฟลเดอร์: ${storageName}` : `Folder: ${storageName}`) : (th ? 'ยังไม่ได้เลือกโฟลเดอร์จัดเก็บ' : 'No photo folder selected')}</small></div><button className="icon-button folder-action" onClick={storageReady ? onOpenStorage : onOpenSettings} title={storageReady ? (th ? 'เปิดโฟลเดอร์ภาพ' : 'Open photo folder') : (th ? 'เลือกโฟลเดอร์ภาพ' : 'Choose a photo folder')} aria-label={storageReady ? (th ? 'เปิดโฟลเดอร์ภาพ' : 'Open photo folder') : (th ? 'เลือกโฟลเดอร์ภาพ' : 'Choose a photo folder')}><Icon name={storageReady ? 'folder' : 'settings'} /></button><span className={`storage-ready ${storageReady ? 'is-ready' : ''}`}><i />{storageReady ? (th ? 'บันทึกพร้อม' : 'READY TO SAVE') : (th ? 'ตั้งค่าพื้นที่' : 'SET STORAGE')}</span></div>
      </>}
    </div>
    {onCapture && <aside className="studio-right">
      <section className="control-section capture-settings"><div className="section-heading"><span className="panel-kicker">{th ? 'ตั้งค่าการถ่าย' : 'CAPTURE SETTINGS'}</span><span className="control-mark"><Icon name="settings" size={15} /></span></div>
        <div className="setting-row"><span>{th ? 'ชนิดสื่อ' : 'Capture mode'}</span><div className="segmented-control" role="group" aria-label={th ? 'เลือกถ่ายภาพหรือวิดีโอ' : 'Choose photo or video'}>{(['photo', 'video'] as const).map(value => <button key={value} type="button" className={captureMode === value ? 'selected' : ''} aria-pressed={captureMode === value} disabled={capturing || reviewing} onClick={() => setCaptureMode(value)}>{value === 'photo' ? (th ? 'ภาพถ่าย' : 'Photo') : (th ? 'วิดีโอ' : 'Video')}</button>)}</div></div>
        {captureMode === 'photo' && <div className="setting-row"><span>{th ? 'จำนวนภาพ' : 'Photo count'}</span><div className="segmented-control" role="group" aria-label={th ? 'จำนวนภาพต่อชุด' : 'Photos per session'}>{[1, 2, 3, 4].map(count => <button key={count} type="button" className={photoCount === count ? 'selected' : ''} aria-pressed={photoCount === count} disabled={capturing} onClick={() => setPhotoCount(count)}>{count}<small>{th ? 'ภาพ' : count === 1 ? 'photo' : 'photos'}</small></button>)}</div></div>}
        {captureMode === 'video' && <div className="setting-row"><span>{th ? 'ความยาวคลิป' : 'Clip length'}</span><div className="segmented-control countdown-options" role="group" aria-label={th ? 'เลือกความยาววิดีโอ' : 'Choose video length'}>{[5, 10, 15].map(value => <button key={value} type="button" className={videoDuration === value ? 'selected' : ''} aria-pressed={videoDuration === value} disabled={capturing} onClick={() => setVideoDuration(value)}>{value}s</button>)}</div></div>}
        {captureMode === 'video' && <div className="setting-row"><span>{th ? 'เสียงไมโครโฟน' : 'Microphone audio'}</span><label className="audio-toggle"><input type="checkbox" checked={recordVideoAudio} disabled={capturing} onChange={event => setRecordVideoAudio(event.target.checked)} /><small>{recordVideoAudio ? (th ? 'บันทึกเสียงขณะอัดคลิป' : 'Include audio in recorded clips') : (th ? 'ปิดเสียงไมโครโฟน' : 'Record video without microphone audio')}</small></label></div>}
        <div className="setting-row"><span>{th ? 'นับถอยหลัง' : 'Countdown'}</span><div className="segmented-control countdown-options" role="group" aria-label={th ? 'ตั้งเวลานับถอยหลัง' : 'Countdown timer'}>{[0, 3, 5, 10].map(value => <button key={value} type="button" className={countdown === value ? 'selected' : ''} aria-pressed={countdown === value} disabled={capturing} onClick={() => setCountdown(value)}>{value ? (th ? `${value} วิ` : `${value}s`) : (th ? 'ไม่นับ' : 'Off')}</button>)}</div></div>
        {capturing && <button className="cancel-session" onClick={cancelSession}>{th ? 'ยกเลิกชุดถ่าย' : 'Cancel session'} <Icon name="close" size={14} /></button>}
      </section>
      <section className="control-section quick-actions"><div className="section-heading"><span className="panel-kicker">{th ? 'ทางลัด' : 'QUICK ACTIONS'}</span></div><div className="quick-action-grid">
        <button onClick={onOpenGallery}><Icon name="image" /><span>{th ? 'เปิดคลังภาพ' : 'Open gallery'}</span><Icon name="chevron" size={14} /></button>
        <button onClick={onOpenSettings}><Icon name="settings" /><span>{th ? 'ตั้งค่ากล้อง' : 'Camera settings'}</span><Icon name="chevron" size={14} /></button>
        <button onClick={onOpenPrint}><Icon name="printer" /><span>{th ? 'ตั้งค่าการพิมพ์' : 'Print setup'}</span><Icon name="chevron" size={14} /></button>
        <button onClick={onOpenGuestDisplay} disabled={!availableGuestDisplays.length}><Icon name="grid" /><span>{guestDisplayActive ? (th ? 'เปิดจอแขกอีกครั้ง' : 'Focus guest display') : (th ? 'เปิดจอแขก' : 'Open guest display')}</span><Icon name="chevron" size={14} /></button>
      </div></section>
      <label className="guest-display-target"><span>{th ? 'จอแสดงผลให้แขก' : 'Guest display'}</span>{availableGuestDisplays.length ? <select value={selectedGuestDisplayId ?? ''} onChange={event => onSelectGuestDisplay?.(Number(event.target.value))}>{availableGuestDisplays.map(display => <option key={display.id} value={display.id}>{display.label} · {display.width}×{display.height}</option>)}</select> : <small>{th ? 'เชื่อมต่อจอที่สองเพื่อเปิดหน้าจอแขก' : 'Connect a second display to enable the guest screen.'}</small>}</label>
      <section className="output-note"><span className="panel-kicker">{th ? 'ที่เก็บภาพ' : 'LOCAL OUTPUT'}</span><p>{storageReady ? (th ? `ภาพจะถูกบันทึกไปยัง ${storageName}` : `Captures save to ${storageName}`) : (th ? 'เลือกโฟลเดอร์ปลายทางเพื่อเริ่มถ่ายภาพ' : 'Choose an output folder to enable capture.')}</p><button className="text-link" onClick={storageReady ? onOpenStorage : onOpenSettings}>{storageReady ? (th ? 'เปิดโฟลเดอร์' : 'Open folder') : (th ? 'เลือกโฟลเดอร์' : 'Choose folder')} <Icon name="arrow" size={14} /></button></section>
    </aside>}
    {!onCapture && <div className="diagnostics-actions">{stream ? <button className="camera-secondary" onClick={stop} disabled={capturing}>{th ? 'หยุดภาพตัวอย่าง' : 'Stop preview'}</button> : <button className="primary" onClick={() => void connect(selectedId || undefined)} disabled={cameraState === 'connecting'}>{cameraState === 'connecting' ? (th ? 'กำลังเชื่อมต่อ…' : 'Connecting…') : (th ? 'เปิดภาพตัวอย่าง' : 'Start preview')}</button>}</div>}
  {formOpen && <GuestFormDialog th={th} form={loadGuestForm()} onCancel={() => setFormOpen(false)} onDone={answers => { answersRef.current = answers; setFormOpen(false); void capture(); }} />}</section>;
}
