import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, protocol, screen, session, shell, safeStorage } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, renameSync, unlinkSync, rmdirSync, lstatSync, realpathSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Settings, AppStatus, GuestDisplayPayload } from '../shared/contract';
import { PhotoStore, validateStorageRoot, type PhotoRecord } from './services/photo-store';
import { VideoStore } from './services/video-store';
import { FontStore, MAX_FONT_BYTES } from './services/font-store';
import { normalizeSlideshowSettings, pickSlideshowPhotoIds } from '../shared/slideshow';
import { MOSAIC_GRIDS, normalizeMosaicSettings, pickMosaicPhotoIds } from '../shared/mosaic';
import { AiStyleError, isAiStyle, styleWithGemini, validGeminiKey } from '../shared/ai-style';
import { clampReceiptCopies, normalizeReceiptSettings } from '../shared/receipt-settings';
import { buildReceipt, rasterFromRgba, RASTER_MAX_HEIGHT, RASTER_MAX_WIDTH, type ReceiptRaster } from './services/escpos-receipt';
import { darkRatio, LOGO_INVERT_ABOVE, rgbaFromPremultipliedBgra } from '../shared/receipt-raster';
import { getReceiptPrinterStatus, listSerialPorts, listWindowsPrinters, sendReceipt } from './services/receipt-printers';
import { EventStore } from './services/event-store';
import { jpegDimensions } from './services/jpeg-image';
import { LicenseRuntime } from './services/license-runtime';
import { UpdateChecker } from './services/update-checker';
import { CaptureAuthorizationRegistry } from './services/capture-authorization';
import { CaptureSessionStore, validateCaptureTemplate } from './services/capture-session-store';
import { LICENSE_API_BASE_URL, LICENSE_PRODUCT_ID, LICENSE_TRUSTED_KEYS, PHOTO_CLOUD_PUBLIC_BASE_URL } from './license-config';
import { PhotoCloudClient } from './services/photo-cloud-client';
import { StudioCloudClient, StudioCloudError } from './services/studio-cloud-client';
import { AccountSettingsSync } from './services/account-settings-sync';
import { retryPendingPhotoCloudUploads, shouldAutomaticallyUploadSession } from './services/photo-cloud-recovery';
import { RetryBackoff } from './services/retry-backoff';
import { deleteCaptureRound } from './services/capture-round-delete';
import { recoverStudioCloudSessions } from './services/studio-cloud-recovery';
import { VoiceClipStore } from './services/voice-clip-store';
import { GuestbookStore } from './services/guestbook-store';
import { BoothRemote, parseRendererStatus, roundsToday, type RendererRemoteStatus } from './services/booth-remote';
import { PhotoFolderWatcher } from './services/photo-folder-watcher';
import { CameraUsbImport } from './services/camera-usb-import';
import { GphotoCamera, CaptureError } from './services/camera-gphoto';
import { PhoneCameraServer, lanAddress } from './services/phone-camera-server';
import { FtpReceiver, newFtpPassword } from './services/ftp-receiver';
import { isGif } from '../shared/gif-encoder';
import { TabletFrameServer, validPreview, type FrameChoice } from './services/tablet-frame-server';
import { GalleryTokenStore } from './services/gallery-token-store';
import { GuestGalleryServer } from './services/guest-gallery-server';
import { KokoMemoryConnectionStore } from './services/koko-memory-connection-store';
import { KokoMemorySyncStore } from './services/koko-memory-sync-store';
import { KokoMemoryApiClient, KokoMemoryApiError } from './services/koko-memory-client';
import { PrintQueueStore, type PrintJob, type PrintOptionsSnapshot } from './services/print-queue';
import { GuestExitPinStore } from './services/guest-exit-pin';
import { MAX_STORED_LUTS, parseLutFile, validateStoredLut, type StoredLut } from '../shared/lut-file';
import { buildProblemReport } from '../shared/problem-report';
import os from 'node:os';
import { triggerShutter, ShutterError } from './services/remote-shutter';

const stagingBuild = process.env.KOKO_BUILD_CHANNEL === 'staging';
// The program is called Keepsake Studio, but settings, licence and the photo index stay in the folder the first versions
// made ("KOKO Studio" / "KOKO Studio Staging"): the rename must not move or lose them. A test profile (--user-data-dir) still wins outside staging.
app.setName(stagingBuild ? 'Keepsake Studio Staging' : 'Keepsake Studio');
if (stagingBuild || !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), stagingBuild ? 'KOKO Studio Staging' : 'KOKO Studio'));
/** Shortcuts made by earlier versions: "KOKO Studio…" (and "Keepsake Studio…" from 0.1.40 test builds) in a Start-menu folder "KOKO". */
function removeOldShortcuts() {
  const oldFolder = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'KOKO');
  const oldName = `${stagingBuild ? 'KOKO Studio Staging' : 'KOKO Studio'}.lnk`;
  for (const file of [path.join(oldFolder, oldName), path.join(oldFolder, `${app.getName()}.lnk`), path.join(app.getPath('desktop'), oldName)]) {
    try { unlinkSync(file); } catch { /* not there: nothing to tidy */ }
  }
  try { rmdirSync(oldFolder); } catch { /* other programs' shortcuts still in it, or already gone */ }
}

function handleSquirrelEvent(): boolean {
  if (process.platform !== 'win32') return false;
  const command = process.argv[1];
  const executableName = path.basename(process.execPath);
  const updateExe = path.resolve(path.dirname(process.execPath), '..', 'Update.exe');
  const run = (args: string[]) => spawn(updateExe, args, { detached: true }).on('close', () => app.quit());
  if (command === '--squirrel-install' || command === '--squirrel-updated') {
    // New shortcuts are "Keepsake Studio…" in a "KOKO MEMORY" folder (from package.json author); drop the old ones.
    removeOldShortcuts();
    run([`--createShortcut=${executableName}`]);
    return true;
  }
  if (command === '--squirrel-uninstall') {
    run([`--removeShortcut=${executableName}`]);
    return true;
  }
  if (command === '--squirrel-obsolete') {
    app.quit();
    return true;
  }
  return false;
}

if (handleSquirrelEvent()) app.quit();
if (process.platform === 'win32') app.setAppUserModelId(stagingBuild ? 'com.squirrel.KOKOPhotoboothStaging.KOKOStudioStaging' : 'com.squirrel.KOKOPhotobooth.KOKOPhotobooth');
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
const defaults: Settings = { language: 'th', highContrast: false, fullscreen: false };
// On-device AI (background removal): the model and runtime are files shipped with the app. A packaged window is a file:// page, which cannot
// fetch() local files, so they are served through this internal scheme instead (no network port is opened; only the files listed below).
protocol.registerSchemesAsPrivileged([{ scheme: 'koko-ai', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const AI_FILES: Record<string, string> = { 'vision_wasm_internal.js': 'text/javascript', 'vision_wasm_internal.wasm': 'application/wasm', 'selfie_multiclass_256x256.tflite': 'application/octet-stream', 'selfie_segmenter.tflite': 'application/octet-stream', 'face_landmarker.task': 'application/octet-stream' };
const aiDirectory = () => app.isPackaged ? path.join(process.resourcesPath, 'ai') : path.join(app.getAppPath(), 'assets', 'ai');
function registerAiProtocol() {
  protocol.handle('koko-ai', request => {
    const name = decodeURIComponent(new URL(request.url).pathname.slice(1));
    const type = Object.prototype.hasOwnProperty.call(AI_FILES, name) ? AI_FILES[name] : null;
    if (!type) return new Response('Not found', { status: 404 });
    try { return new Response(readFileSync(path.join(aiDirectory(), name)), { headers: { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } }); }
    catch { return new Response('Not found', { status: 404 }); }
  });
}
let mainWindow: BrowserWindow | null = null;
let guestDisplayWindow: BrowserWindow | null = null;
let guestModeActive = false;
let lastError: string | null = null;
if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    mainWindow?.show(); mainWindow?.focus();
    if (guestModeActive) mainWindow?.webContents.send('koko:operator-access-request');
  });
}
const dataDir = () => app.getPath('userData');
const settingsFile = () => path.join(dataDir(), 'settings.json');
const guestModeFile = () => path.join(dataDir(), 'guest-mode.json');
const slideshowFile = () => path.join(dataDir(), 'slideshow.json');
const receiptFile = () => path.join(dataDir(), 'receipt-printer.json');
const receiptLogoFile = () => path.join(dataDir(), 'receipt-logo.json');
/** The logo is printed above the QR, so it is kept small: at most 384 dots wide (the narrow paper) and 160 dots tall. */
const LOGO_MAX_WIDTH = 384;
const LOGO_MAX_HEIGHT = 160;
const photoStorageConfigFile = () => path.join(dataDir(), 'photo-storage.json');
const cameraFolderConfigFile = () => path.join(dataDir(), 'camera-folder.json');
const photoStores = new Map<string, PhotoStore>();
const videoStores = new Map<string, VideoStore>();
const captureAuthorizations = new CaptureAuthorizationRegistry();
let cameraFolderWatcher: PhotoFolderWatcher | null = null;
const cameraUsbConfigFile = () => path.join(dataDir(), 'camera-usb.json');
const cameraUsbInbox = () => path.join(dataDir(), 'camera-usb-inbox');
let cameraUsbWatcher: PhotoFolderWatcher | null = null;
let cameraUsbImport: CameraUsbImport | GphotoCamera | null = null;
// Guest gallery: the booth PC serves each round's photos behind a secret link (optionally published through a tunnel on the owner's domain).
type GalleryConfig = { enabled: boolean; port: number; publicBaseUrl: string | null; ttlDays: number };
const GALLERY_DEFAULTS: GalleryConfig = { enabled: false, port: 47831, publicBaseUrl: null, ttlDays: 30 };
const galleryConfigFile = () => path.join(dataDir(), 'local-gallery.json');
let galleryTokenStore: GalleryTokenStore | null = null;
function galleryTokens() { if (!galleryTokenStore) galleryTokenStore = new GalleryTokenStore(dataDir()); return galleryTokenStore; }
function validPublicBase(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 200) throw new Error('Public address is not valid.');
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Public address must look like https://photos.yourdomain.com'); }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) throw new Error('Public address must be an http(s) address without a password.');
  return url.origin;
}
function readGalleryConfig(): GalleryConfig {
  try {
    const value = JSON.parse(readFileSync(galleryConfigFile(), 'utf8')) as Partial<GalleryConfig>;
    const port = Number.isInteger(value.port) && (value.port as number) >= 1024 && (value.port as number) <= 65535 ? (value.port as number) : GALLERY_DEFAULTS.port;
    const ttlDays = Number.isInteger(value.ttlDays) && (value.ttlDays as number) >= 1 && (value.ttlDays as number) <= 365 ? (value.ttlDays as number) : GALLERY_DEFAULTS.ttlDays;
    return { enabled: value.enabled === true, port, publicBaseUrl: validPublicBase(value.publicBaseUrl), ttlDays };
  } catch { return { ...GALLERY_DEFAULTS }; }
}
function writeGalleryConfig(config: GalleryConfig) {
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(galleryConfigFile(), JSON.stringify({ version: 1, ...config }), { encoding: 'utf8', mode: 0o600 });
}
function galleryPhotoIds(session: { photoIds: string[]; compositionPhotoId?: string | null; editedPhotoIds?: string[] }) {
  // Framed picture first, then the edited copies (newest first), then the originals.
  return [...(session.compositionPhotoId ? [session.compositionPhotoId] : []), ...[...(session.editedPhotoIds ?? [])].reverse(), ...session.photoIds];
}
/** Animated GIF / Boomerang clips of a round: they are shown in the guest gallery next to the photos (WebM clips are not). */
function galleryGifIds(session: { videoIds?: string[] }): string[] {
  const root = configuredPhotoRoot();
  if (!root || !session.videoIds?.length) return [];
  const store = getVideoStore(root);
  return session.videoIds.filter(id => { try { return store.getRecord(id)?.mimeType === 'image/gif'; } catch { return false; } });
}
/** Everything the gallery shows for a round, in order: photos first, then GIFs. */
const galleryItemIds = (session: { photoIds: string[]; compositionPhotoId?: string | null; editedPhotoIds?: string[]; videoIds?: string[] }) => [...galleryPhotoIds(session), ...galleryGifIds(session)];
const guestGallery = new GuestGalleryServer({
  resolve: token => {
    const hit = galleryTokens().resolve(token);
    if (!hit) return null;
    const session = captureSessions().get(hit.sessionId);
    if (!session || (session.status !== 'review' && session.status !== 'confirmed')) return null;
    const ids = galleryItemIds(session);
    if (!ids.length) return null;
    const photosOnly = galleryPhotoIds(session).length;
    return { title: (session.eventId ? events().get(session.eventId)?.name : null) ?? 'Keepsake Studio', photoCount: ids.length, ...(ids.length > photosOnly ? { gifFrom: photosOnly } : {}), expiresAt: hit.expiresAt };
  },
  readPhoto: (token, index) => {
    const hit = galleryTokens().resolve(token);
    const root = configuredPhotoRoot();
    const session = hit ? captureSessions().get(hit.sessionId) : null;
    const photoIds = session ? galleryPhotoIds(session) : [];
    const id = session ? galleryItemIds(session)[index] : undefined;
    if (!root || !id) return null;
    try {
      if (photoIds.includes(id)) return { bytes: getPhotoStore(root).readPhoto(id).bytes };
      return { bytes: getVideoStore(root).read(id).bytes, animated: true };
    } catch { return null; }
  },
  render: (bytes, maxSide) => {
    const image = nativeImage.createFromBuffer(Buffer.from(bytes));
    const { width, height } = image.getSize();
    const scale = Math.min(1, maxSide / Math.max(width, height));
    return (scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' }) : image).toJPEG(90);
  }
});
function galleryBaseUrl(config = readGalleryConfig()) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const address = lanAddress();
  return address ? `http://${address}:${config.port}` : null;
}
/** Guest link for a finished round when the booth PC is the gallery server; null when the gallery is off. */
function localGalleryShare(sessionId: string): string | null {
  const config = readGalleryConfig();
  if (!config.enabled || !guestGallery.status().enabled) return null;
  const base = galleryBaseUrl(config);
  if (!base) return null;
  return `${base}/s/${galleryTokens().forSession(sessionId, config.ttlDays * 86_400_000)}?openExternalBrowser=1`;
}
async function startGuestGallery(config = readGalleryConfig()) {
  return guestGallery.start(config.port);
}
function galleryInfo() {
  const config = readGalleryConfig();
  return { config, server: guestGallery.status(), lanUrl: lanAddress() ? `http://${lanAddress()}:${config.port}` : null };
}
// While a guest round waits for the photographer, imported camera photos are claimed into that round.
let externalRoundAuthorization: string | null = null;
const phoneCamera = new PhoneCameraServer(async bytes => {
  const storageRoot = configuredPhotoRoot();
  if (!storageRoot) throw new Error('Choose the local photo storage folder first.');
  const photo = await cameraJpegImporter(storageRoot)(bytes, createHash('sha256').update(bytes).digest('hex'));
  onCameraPhotoImported('phone.jpg', photo);
});
// FTP receiver: a camera or Lightroom FTP tool on the venue network sends JPEGs straight in. The password is created once and kept in the app data folder.
const ftpConfigFile = () => path.join(dataDir(), 'ftp-receiver.json');
function ftpPassword() {
  try { const saved = (JSON.parse(readFileSync(ftpConfigFile(), 'utf8')) as { password?: unknown }).password; if (typeof saved === 'string' && /^[0-9a-f]{12}$/.test(saved)) return saved; } catch { /* first use */ }
  const password = newFtpPassword();
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(ftpConfigFile(), JSON.stringify({ version: 1, password }), { encoding: 'utf8', mode: 0o600 });
  return password;
}
// Tablet frame chooser: the window publishes its saved templates here; a guest's tap on the iPad is forwarded back to the window.
let tabletFrames: FrameChoice[] = [];
let tabletActiveId: string | null = null;
const tabletFrameServer = new TabletFrameServer({
  list: () => tabletFrames,
  activeId: () => tabletActiveId,
  choose: id => {
    if (!tabletFrames.some(frame => frame.id === id)) return false;
    tabletActiveId = id;
    mainWindow?.webContents.send('koko:tablet-frame-chosen', id);
    return true;
  }
});
const ftpReceiver = new FtpReceiver(async bytes => {
  const storageRoot = configuredPhotoRoot();
  if (!storageRoot) throw new Error('Choose the local photo storage folder first.');
  const photo = await cameraJpegImporter(storageRoot)(bytes, createHash('sha256').update(bytes).digest('hex'));
  onCameraPhotoImported('ftp.jpg', photo);
}, '');
let cameraFolderConfig: { folderPath: string | null; enabled: boolean } = { folderPath: null, enabled: false };
let cameraFolderRestoreError: string | null = null;
let eventStore: EventStore | null = null;
function events() { if (!eventStore) eventStore = new EventStore(dataDir()); return eventStore; }
let captureSessionStore: CaptureSessionStore | null = null;
function captureSessions() { if (!captureSessionStore) captureSessionStore = new CaptureSessionStore(dataDir()); return captureSessionStore; }
let licenseRuntime: LicenseRuntime | null = null;
function licenses() {
  if (!licenseRuntime) licenseRuntime = new LicenseRuntime({
    userDataPath: dataDir(), apiBaseUrl: LICENSE_API_BASE_URL, productId: LICENSE_PRODUCT_ID, trustedKeys: LICENSE_TRUSTED_KEYS
  });
  return licenseRuntime;
}
let photoCloudClient: PhotoCloudClient | null = null;
let studioCloudClient: StudioCloudClient | null = null;
let updateChecker: UpdateChecker | null = null;
function updates() {
  if (!updateChecker) updateChecker = new UpdateChecker({ apiBaseUrl: LICENSE_API_BASE_URL, currentVersion: app.getVersion(), channel: process.env.KOKO_UPDATE_CHANNEL === 'beta' ? 'beta' : 'stable', getDeviceId: () => licenses().getDeviceId() });
  return updateChecker;
}
let kokoMemoryConnections: KokoMemoryConnectionStore | null = null;
let kokoMemoryQueue: KokoMemorySyncStore | null = null;
let kokoMemoryClient: KokoMemoryApiClient | null = null;
let kokoMemoryDrainRunning = false;
let printQueueStore: PrintQueueStore | null = null;
let guestExitPinStore: GuestExitPinStore | null = null;
function guestExitPins() { if (!guestExitPinStore) guestExitPinStore = new GuestExitPinStore(dataDir()); return guestExitPinStore; }
const activePrintWindows = new Map<string, BrowserWindow>();
let printQueueRunning = false;
function memoryConnections() {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure credential storage is unavailable on this device.');
  if (!kokoMemoryConnections) kokoMemoryConnections = new KokoMemoryConnectionStore(dataDir(), {
    encrypt: value => safeStorage.encryptString(value).toString('base64'),
    decrypt: value => safeStorage.decryptString(Buffer.from(value, 'base64'))
  });
  return kokoMemoryConnections;
}
function memoryQueue() { if (!kokoMemoryQueue) kokoMemoryQueue = new KokoMemorySyncStore(dataDir()); return kokoMemoryQueue; }
function printQueue() { if (!printQueueStore) printQueueStore = new PrintQueueStore(dataDir()); return printQueueStore; }
function submitPrintJob(job: PrintJob) {
  if (job.status !== 'pending' || printQueueRunning || activePrintWindows.has(job.id)) return;
  printQueueRunning = true;
  let hidden: BrowserWindow | null = null;
  try {
    const queue = printQueue();
    const pngPath = queue.imagePath(job);
    const directory = path.dirname(pngPath);
    const htmlPath = path.join(directory, `${job.id}.html`);
    const pageSize = job.options.paper === '4x6' ? (job.options.landscape ? '6in 4in' : '4in 6in') : job.options.paper;
    const markup = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file:"><style>@page{size:${pageSize};margin:0}html,body{width:100%;height:100%;margin:0;overflow:hidden}body{display:flex;align-items:center;justify-content:center}img{display:block;max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain}</style></head><body><img src="${job.fileName}" alt="Keepsake Studio print"></body></html>`;
    writeFileSync(htmlPath, markup, { encoding: 'utf8', mode: 0o600 });
    const printWindow = new BrowserWindow({ parent: mainWindow ?? undefined, show: false, width: 800, height: 1000, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
    hidden = printWindow;
    activePrintWindows.set(job.id, printWindow);
    const current = queue.update(job.id, 'printing');
    void printWindow.loadFile(htmlPath).then(async () => {
      if (printWindow.isDestroyed()) return;
      const ready = await printWindow.webContents.executeJavaScript('document.images[0].decode().then(() => true).catch(() => false)');
      if (!ready) throw new Error('Print preview image could not be loaded.');
      const size = current.options.paper === '4x6' ? (current.options.landscape ? { width: 152400, height: 101600 } : { width: 101600, height: 152400 }) : current.options.paper;
      printWindow.webContents.print({
        silent: Boolean(current.options.printerName), printBackground: true, deviceName: current.options.printerName || undefined,
        landscape: current.options.landscape, copies: current.options.copies, pageSize: size, margins: { marginType: 'none' }
      }, (success, failureReason) => {
        try { queue.update(current.id, success ? 'submitted' : 'failed', success ? null : `Print request failed or was cancelled${failureReason ? `: ${failureReason}` : ''}.`); }
        catch (error) { log('print-job-status-failed', error, { jobId: current.id }); }
        if (hidden && !hidden.isDestroyed()) hidden.close();
        printQueueRunning = false;
        drainPrintQueue();
      });
    }).catch(error => {
      try { queue.update(job.id, 'failed', error instanceof Error ? error.message : 'Could not start print job.'); } catch { /* Preserve the original print failure. */ }
      log('print-job-failed', error, { jobId: job.id });
      if (hidden && !hidden.isDestroyed()) hidden.close();
      printQueueRunning = false;
      drainPrintQueue();
    }).finally(() => { activePrintWindows.delete(job.id); });
    hidden.on('closed', () => { activePrintWindows.delete(job.id); });
  } catch (error) {
    try { printQueue().update(job.id, 'failed', error instanceof Error ? error.message : 'Could not start print job.'); } catch { /* Preserve queue failure. */ }
    log('print-job-failed', error, { jobId: job.id });
    if (hidden && !hidden.isDestroyed()) hidden.close();
    printQueueRunning = false;
    setTimeout(drainPrintQueue, 100);
  }
}
function drainPrintQueue() {
  if (printQueueRunning) return;
  try {
    const next = printQueue().list().reverse().find(job => job.status === 'pending');
    if (next) submitPrintJob(next);
  } catch (error) { log('print-queue-drain-failed', error); }
}
async function drainKokoMemoryQueue(sessionId?: string) {
  if (kokoMemoryDrainRunning || !safeStorage.isEncryptionAvailable()) return;
  const root = configuredPhotoRoot();
  if (!root) return;
  kokoMemoryDrainRunning = true;
  try {
    const queue = memoryQueue();
    if (!kokoMemoryClient) kokoMemoryClient = new KokoMemoryApiClient();
    for (const job of queue.dueJobs()) {
      if (sessionId && job.sessionId !== sessionId) continue;
      const sessionRecord = captureSessions().get(job.sessionId);
      if (!sessionRecord || sessionRecord.status !== 'confirmed' || !sessionRecord.photoIds.includes(job.photoId) && sessionRecord.compositionPhotoId !== job.photoId && !(sessionRecord.editedPhotoIds ?? []).includes(job.photoId)) {
        queue.markFailed(job.id, 'Capture session is no longer confirmed; upload was stopped.', false);
        continue;
      }
      const connection = memoryConnections().getById(job.connectionId);
      if (!connection || connection.bookingId !== job.bookingId || connection.shareId !== job.shareId) {
        queue.markFailed(job.id, 'The original KOKOMEMORY destination is unavailable; import its uploader configuration again.', false);
        continue;
      }
      queue.markUploading(job.id);
      try {
        const stored = getPhotoStore(root).readPhoto(job.photoId);
        await kokoMemoryClient.uploadPhoto(connection, { sessionId: job.sessionId, photoId: job.photoId, fileName: stored.photo.fileName, mimeType: 'image/jpeg', bytes: stored.bytes });
        queue.markUploaded(job.id);
        log('kokomemory-photo-uploaded', undefined, { sessionId: job.sessionId, bookingId: job.bookingId, photoId: job.photoId });
      } catch (error) {
        const retryable = error instanceof KokoMemoryApiError ? error.retryable : false;
        const safeMessage = error instanceof KokoMemoryApiError ? error.message : 'Could not read or upload the local photo.';
        queue.markFailed(job.id, safeMessage, retryable);
        log('kokomemory-photo-upload-failed', error, { sessionId: job.sessionId, bookingId: job.bookingId, photoId: job.photoId });
      }
    }
  } finally { kokoMemoryDrainRunning = false; }
}
function photoCloud() {
  if (!photoCloudClient) photoCloudClient = new PhotoCloudClient(dataDir(), licenses(), PHOTO_CLOUD_PUBLIC_BASE_URL);
  return photoCloudClient;
}
let accountSettingsSync: AccountSettingsSync | null = null;
function accountSettings() { return accountSettingsSync ??= new AccountSettingsSync(dataDir(), () => licenses().studioCloudCall('/v1/desktop/cloud/settings', {})); }
function studioCloud() {
  if (!studioCloudClient) {
    studioCloudClient = new StudioCloudClient(dataDir(), { call: (route, payload) => licenses().studioCloudCall(route, payload) }, async (url, bytes, contentType) => {
      const response = await fetch(url, { method: 'PUT', headers: { 'content-type': contentType }, body: Buffer.from(bytes), signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error('upload_failed');
    }, Date.now, LICENSE_API_BASE_URL || null);
  }
  return studioCloudClient;
}
/** Backs up a confirmed session to the customer's account. Photos stay on this PC first; failures are retried at the next trigger or app start. */
async function uploadCaptureSessionToStudioCloud(sessionId: string, manual = false) {
  const session = captureSessions().get(sessionId);
  if (!session || (!manual && !shouldAutomaticallyUploadSession(session))) return;
  const root = configuredPhotoRoot();
  if (!root) return;
  const event = session.eventId ? events().get(session.eventId) : null;
  const photoIds = [...session.photoIds, ...(session.compositionPhotoId ? [session.compositionPhotoId] : []), ...(session.editedPhotoIds ?? [])];
  const photos: { id: string; bytes: Uint8Array; kind?: 'gif' }[] = photoIds.filter(id => !studioCloud().isUploaded(id)).map(id => ({ id, bytes: getPhotoStore(root).readPhoto(id).bytes }));
  // Animated GIF / Boomerang clips go to the same album as the photos (WebM clips are not stored in the account yet).
  for (const id of galleryGifIds(session)) if (!studioCloud().isUploaded(id)) photos.push({ id, bytes: getVideoStore(root).read(id).bytes, kind: 'gif' });
  // With every photo already up this still runs: it tells the server about a link made on this PC after the upload.
  const result = await studioCloud().uploadSession({ sessionId: session.id, eventId: session.eventId, eventName: event?.name || `Photo session ${new Date(session.createdAt).toLocaleString('en-GB')}`, date: event?.date ?? null, photos });
  if (result.uploaded) { lastCloudUploadAt = new Date().toISOString(); lastCloudError = null; log('studio-cloud-uploaded', undefined, { sessionId, uploaded: result.uploaded }); }
  // The guest QR link is created right after the photos are safe in the account; a failure here never undoes the upload.
  await studioCloud().ensureShare(session.id).catch(error => log('studio-cloud-share-failed', error, { sessionId }));
  // The guest form is answered before the first photo, when the round has no link yet: those answers go with the link now.
  const answers = session.guestAnswers;
  if (answers && studioCloud().adoptAnswers(session.id, { accepted: answers.accepted, agreement: answers.agreement ?? '', fields: answers.fields, signed: Boolean(answers.signature), at: answers.at })) {
    void studioCloud().flushAnswers().catch(() => undefined);
  }
  // A guest who typed their address before the upload finished gets the email now.
  void flushGuestEmails();
}
/** Phone remote: the screen tells us what it shows; every 20 s that goes to the owner's account with the counts kept here. */
let rendererRemoteStatus: RendererRemoteStatus = parseRendererStatus(null);
const boothRemote = new BoothRemote({
  call: status => licenses().studioCloudCall('/v1/desktop/cloud/booth/heartbeat', { boothName: os.hostname().slice(0, 60), status }),
  onCommand: kind => { log('booth-remote-command', undefined, { kind }); mainWindow?.webContents.send('koko:remote-command', kind); }
});
let lastBoothBeat = '';
async function sendBoothHeartbeat() {
  if (!net.isOnline()) return;
  try {
    // Newest first, 200 a page (the store's limit): read on until a page reaches yesterday.
    const now = Date.now();
    let today = 0;
    for (let offset = 0; ; offset += 200) {
      const page = captureSessions().list(200, offset);
      const count = roundsToday(page, now);
      today += count;
      if (page.length < 200 || count < page.length) break;
    }
    const waiting = configuredPhotoRoot() ? studioCloud().pendingSummary(captureSessions().listForCloudRecovery()) : null;
    const result = await boothRemote.beat({ ...rendererRemoteStatus, roundsToday: today, uploadsWaiting: waiting?.photos ?? 0, emailsWaiting: studioCloud().pendingEmailCount(), version: app.getVersion(), platform: process.platform === 'darwin' ? 'mac' : 'windows' });
    // Logged only when it changes, so a booth left on all day does not fill the log.
    if (result !== 'skipped' && result !== lastBoothBeat) { lastBoothBeat = result; log('booth-remote', undefined, { result }); }
  } catch (error) { log('booth-remote-failed', error); }
}
/** Emails guests their round's link once the round's photos are all in the cloud. Never throws; what is left waits for the next pass. */
let guestEmailsRunning = false;
async function flushGuestEmails() {
  if (guestEmailsRunning || !studioCloud().pendingEmailCount()) return;
  guestEmailsRunning = true;
  try {
    const ready = (sessionId: string) => {
      const item = captureSessions().get(sessionId);
      if (!item) return false;
      const photoIds = [...item.photoIds, ...(item.compositionPhotoId ? [item.compositionPhotoId] : [])];
      return studioCloud().pendingSessionIds([{ id: item.id, photoIds, gifIds: galleryGifIds(item) }]).length === 0;
    };
    const sent = await studioCloud().flushEmails(ready);
    if (sent) log('guest-email-sent', undefined, { sent });
  } catch (error) { log('guest-email-failed', error); }
  finally { guestEmailsRunning = false; }
}
/** Plan or account problems that mean "this booth has no account cloud": the older folder-based album can still be tried. */
const NO_ACCOUNT_CLOUD = ['cloud_unavailable', 'cloud_not_configured', 'license_inactive', 'account_link_required'];
const retryable = (error: unknown) => error instanceof StudioCloudError && !error.permanent && !NO_ACCOUNT_CLOUD.includes(error.code);
async function syncSessionToStudioCloud(sessionId: string) {
  try {
    // The link first: once this booth has used the cloud it is made on this PC, so the QR shows even with no internet.
    const early = await studioCloud().ensureShare(sessionId).catch(error => { if (retryable(error)) return null; throw error; });
    try { await uploadCaptureSessionToStudioCloud(sessionId, true); }
    catch (error) {
      // Offline: keep the printed link; photos and registration resume with the background recovery.
      if (early && retryable(error)) { log('studio-cloud-upload-deferred', error, { sessionId }); return early; }
      throw error;
    }
    return early ?? await studioCloud().ensureShare(sessionId);
  } catch (error) {
    if (error instanceof StudioCloudError && NO_ACCOUNT_CLOUD.includes(error.code)) { studioCloud().forgetUnregisteredShare(sessionId); return undefined; }
    throw error;
  }
}
async function uploadCaptureSessionToCloud(sessionId: string) {
  const session = captureSessions().get(sessionId);
  if (!session || !shouldAutomaticallyUploadSession(session)) return;
  const root = configuredPhotoRoot();
  if (!root) return;
  let shareUrl = photoCloud().getShareUrl(session.id);
  if (!shareUrl) {
    const eventName = session.eventId ? events().get(session.eventId)?.name : null;
    shareUrl = await photoCloud().createForSession(session.id, eventName || `Photo session ${new Date(session.createdAt).toLocaleString('en-GB')}`);
  }
  const photoIds = [...session.photoIds, ...(session.compositionPhotoId ? [session.compositionPhotoId] : []), ...(session.editedPhotoIds ?? [])];
  for (const photoId of photoIds) {
    if (!shouldAutomaticallyUploadSession(captureSessions().get(sessionId))) return;
    const photo = getPhotoStore(root).readPhoto(photoId);
    await photoCloud().uploadForSession(session.id, photoId, photo.bytes);
  }
  for (const videoId of session.videoIds ?? []) {
    if (!shouldAutomaticallyUploadSession(captureSessions().get(sessionId))) return;
    const video = getVideoStore(root).read(videoId);
    if (video.video.mimeType !== 'video/webm') continue; // the older album service takes WebM only
    await photoCloud().uploadVideoForSession(session.id, videoId, video.bytes);
  }
}
function getPhotoStore(root: string) {
  const key = path.resolve(root);
  let store = photoStores.get(key);
  if (!store) { store = new PhotoStore(key); photoStores.set(key, store); }
  return store;
}
let voiceClipStore: VoiceClipStore | null = null;
function voiceClips() { return voiceClipStore ??= new VoiceClipStore(path.join(dataDir(), 'voice-clips')); }
let fontStoreInstance: FontStore | null = null;
function fonts() { return fontStoreInstance ??= new FontStore(path.join(dataDir(), 'fonts')); }
function getVideoStore(root: string) {
  const key = path.resolve(root);
  let store = videoStores.get(key);
  if (!store) { store = new VideoStore(key); videoStores.set(key, store); }
  return store;
}
function configuredPhotoRoot(): string | null {
  try {
    const value: unknown = JSON.parse(readFileSync(photoStorageConfigFile(), 'utf8'));
    if (!value || typeof value !== 'object') return null;
    const config = value as Record<string, unknown>;
    if (config.version !== 1 || typeof config.root !== 'string' || !path.isAbsolute(config.root)) return null;
    return path.resolve(config.root);
  } catch { return null; }
}
/**
 * Offline-first: photos and guest links stay on this PC while the internet is down. When it comes back in the middle of an event,
 * finish the waiting sessions without anyone restarting the app. One pass at a time; sessions that keep failing are retried less often.
 */
const studioRecoveryBackoff = new RetryBackoff();
/** For the status card only; kept in memory because it describes this run of the app. */
let lastCloudUploadAt: string | null = null;
let lastCloudError: string | null = null;
let studioRecoveryRunning = false;
async function recoverStudioCloudPending() {
  if (studioRecoveryRunning || !net.isOnline() || !configuredPhotoRoot()) return;
  studioRecoveryRunning = true;
  try {
    // Print totals that could not be sent earlier (offline) go with the regular recovery pass.
    void studioCloud().flushPrints().catch(() => undefined);
    void studioCloud().flushAnswers().catch(() => undefined);
    void flushGuestEmails();
    await recoverStudioCloudSessions({
      sessions: captureSessions().listForCloudRecovery().map(item => ({ ...item, gifIds: galleryGifIds(item) })),
      pendingIds: sessions => studioCloud().pendingSessionIds(sessions),
      upload: id => uploadCaptureSessionToStudioCloud(id),
      backoff: studioRecoveryBackoff,
      now: Date.now,
      isPermanent: error => error instanceof StudioCloudError && error.permanent,
      isNoCloud: error => error instanceof StudioCloudError && NO_ACCOUNT_CLOUD.includes(error.code),
      onResult: (sessionId, error) => {
        if (error) { lastCloudError = error instanceof StudioCloudError ? error.code : 'upload_failed'; log('studio-cloud-recovery-failed', error, { sessionId }); }
        else { lastCloudUploadAt = new Date().toISOString(); lastCloudError = null; log('studio-cloud-recovered', undefined, { sessionId }); }
      }
    });
  } catch (error) { log('studio-cloud-recovery-failed', error); }
  finally { studioRecoveryRunning = false; }
}
function recoverPendingPhotoCloudUploads() {
  const root = configuredPhotoRoot();
  if (!root) return;
  try {
    const sessions = captureSessions().listForCloudRecovery();
    if (!sessions.length) return;
    // Account backup resumes interrupted sessions one by one; permanent refusals (quota, plan) are logged and not looped.
    void (async () => { for (const item of sessions) { try { await uploadCaptureSessionToStudioCloud(item.id); } catch (error) { log('studio-cloud-recovery-failed', error, { sessionId: item.id }); if ((error as { permanent?: boolean }).permanent) break; } } })();
    void retryPendingPhotoCloudUploads(
      sessions,
      photoCloud(),
      photoId => getPhotoStore(root).readPhoto(photoId).bytes,
      item => {
        const eventName = item.eventId ? events().get(item.eventId)?.name : null;
        return eventName || `Photo session ${new Date(item.createdAt).toLocaleString('en-GB')}`;
      },
      (sessionId, mediaId, error) => log('photo-cloud-recovery-failed', error, { sessionId, ...(mediaId ? { mediaId } : {}) }),
      videoId => getVideoStore(root).read(videoId).bytes,
      session => shouldAutomaticallyUploadSession(captureSessions().get(session.id))
    ).then(result => {
      if (result.uploadedCount || result.uploadedVideoCount) log('photo-cloud-recovery-succeeded', undefined, result);
    }).catch(error => log('photo-cloud-recovery-failed', error));
  } catch (error) { log('photo-cloud-recovery-failed', error); }
}
function photoStorageStatus() {
  const root = configuredPhotoRoot();
  return getPhotoStore(root ?? dataDir()).getStatus(root !== null);
}
function readCameraFolderConfig() {
  try {
    const value: unknown = JSON.parse(readFileSync(cameraFolderConfigFile(), 'utf8'));
    if (!value || typeof value !== 'object') return { folderPath: null, enabled: false };
    const config = value as Record<string, unknown>;
    if (config.version !== 1 || (config.folderPath !== null && (typeof config.folderPath !== 'string' || !path.isAbsolute(config.folderPath))) || typeof config.enabled !== 'boolean') return { folderPath: null, enabled: false };
    return { folderPath: config.folderPath as string | null, enabled: config.enabled };
  } catch { return { folderPath: null, enabled: false }; }
}
function writeCameraFolderConfig(folderPath: string | null, enabled: boolean) {
  mkdirSync(dataDir(), { recursive: true });
  const temporary = `${cameraFolderConfigFile()}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify({ version: 1, folderPath, enabled }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  renameSync(temporary, cameraFolderConfigFile());
  cameraFolderConfig = { folderPath, enabled };
}
function cameraFolderStatus() {
  cameraFolderConfig = readCameraFolderConfig();
  return cameraFolderWatcher?.status() ?? { enabled: false, folderPath: cameraFolderConfig.folderPath, importedCount: 0, lastError: cameraFolderRestoreError };
}
function pathsOverlap(left: string, right: string) {
  const a = path.resolve(left); const b = path.resolve(right);
  const normalize = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
  const relative = (base: string, target: string) => normalize(path.relative(base, target));
  const within = (base: string, target: string) => { const value = relative(base, target); return value === '' || (value !== '..' && !value.startsWith(`..${path.sep}`) && !path.isAbsolute(value)); };
  return within(a, b) || within(b, a);
}
function cameraJpegImporter(storageRoot: string) {
  return async (bytes: Uint8Array, sourceKey: string) => {
    if (bytes.byteLength < 4 || bytes.byteLength > 100 * 1024 * 1024 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) throw new Error('Only complete JPEG photos up to 100 MB can be imported.');
    const dimensions = jpegDimensions(Buffer.from(bytes));
    const decoded = nativeImage.createFromBuffer(Buffer.from(bytes));
    const size = decoded.getSize();
    if (decoded.isEmpty() || size.width !== dimensions.width || size.height !== dimensions.height) throw new Error('Camera file is not a valid JPEG image.');
    const authorizationId = externalRoundAuthorization;
    let grant: { eventId: string | null; sessionId: string } | null = null;
    if (authorizationId) { try { grant = captureAuthorizations.claim(authorizationId); } catch { grant = null; } }
    try {
      const eventId = grant ? grant.eventId : (events().active()?.id ?? null);
      const photo = await getPhotoStore(storageRoot).saveJpegFromSource(bytes, dimensions.width, dimensions.height, eventId, sourceKey);
      if (grant && authorizationId) {
        captureSessions().addPhoto(grant.sessionId, photo.id);
        const cloudUploaded = photoCloud().getUploadedPhotoIds(grant.sessionId).includes(photo.id);
        void uploadCaptureSessionToCloud(grant.sessionId).catch(error => log('photo-cloud-upload-failed', error, { photoId: photo.id, sessionId: grant.sessionId }));
        void uploadCaptureSessionToStudioCloud(grant.sessionId).catch(error => log('studio-cloud-upload-failed', error, { sessionId: grant.sessionId }));
        captureAuthorizations.complete(authorizationId);
        mainWindow?.webContents.send('koko:external-round-photo', { id: photo.id, width: photo.width, height: photo.height, byteLength: photo.byteLength, sha256: photo.sha256, savedAt: photo.savedAt, cloudUploaded, ...(photo.eventId ? { eventId: photo.eventId } : {}) });
        log('external-round-photo-claimed', undefined, { byteLength: photo.byteLength });
      }
      return photo;
    } finally {
      if (grant && authorizationId) captureAuthorizations.release(authorizationId);
    }
  };
}
function onCameraPhotoImported(fileName: string, photo: PhotoRecord) {
  mainWindow?.webContents.send('koko:camera-folder-photo-import', { fileName, photo });
  log('camera-folder-photo-imported', undefined, { byteLength: photo.byteLength, width: photo.width, height: photo.height });
}
function writeCameraUsbEnabled(enabled: boolean) {
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(cameraUsbConfigFile(), JSON.stringify({ version: 1, enabled }), { encoding: 'utf8', mode: 0o600 });
}
function readCameraUsbEnabled() {
  try { return (JSON.parse(readFileSync(cameraUsbConfigFile(), 'utf8')) as { enabled?: unknown }).enabled === true; } catch { return false; }
}
function cameraUsbStatus() {
  const usb = cameraUsbImport?.status() ?? { enabled: false, camera: null, state: 'off' as const, importedCount: 0, lastError: null };
  const watch = cameraUsbWatcher?.status();
  return { ...usb, importedCount: watch?.importedCount ?? 0, lastError: usb.lastError ?? watch?.lastError ?? null };
}
function stopCameraUsb() {
  cameraUsbImport?.stop();
  cameraUsbWatcher?.stop();
  cameraUsbImport = null;
  cameraUsbWatcher = null;
}
function startCameraUsb() {
  const storageRoot = configuredPhotoRoot();
  if (!storageRoot) throw new Error('Choose the local photo storage folder first.');
  stopCameraUsb();
  const inbox = cameraUsbInbox();
  mkdirSync(inbox, { recursive: true });
  const watcher = new PhotoFolderWatcher(dataDir(), cameraJpegImporter(storageRoot), onCameraPhotoImported, 'camera-usb-imports.json');
  watcher.start(inbox);
  cameraUsbWatcher = watcher;
  const onUsbChange = (status: { lastError: string | null }) => { if (status.lastError) log('camera-usb-error', new Error(status.lastError)); };
  // Windows reads the camera through the Shell; a Mac drives it with gphoto2, which can also press the shutter.
  cameraUsbImport = process.platform === 'darwin'
    ? new GphotoCamera({ onChange: onUsbChange, releaseCamera: () => { spawn('/usr/bin/killall', ['-9', 'PTPCamera', 'ptpcamerad'], { stdio: 'ignore' }).on('error', () => undefined); } })
    : new CameraUsbImport(onUsbChange);
  cameraUsbImport.start(inbox);
  writeCameraUsbEnabled(true);
  return cameraUsbStatus();
}
function startCameraFolderWatcher(folderPath: string) {
  const storageRoot = configuredPhotoRoot();
  if (!storageRoot) throw new Error('Choose the local photo storage folder first.');
  const source = realpathSync(folderPath);
  const storage = realpathSync(storageRoot);
  if (pathsOverlap(source, storage)) throw new Error('Camera folder and photo storage must be separate folders.');
  const previousWatcher = cameraFolderWatcher;
  const nextWatcher = new PhotoFolderWatcher(dataDir(), cameraJpegImporter(storageRoot), onCameraPhotoImported);
  try {
    const status = nextWatcher.start(source);
    writeCameraFolderConfig(source, true);
    previousWatcher?.stop();
    cameraFolderWatcher = nextWatcher;
    cameraFolderRestoreError = null;
    return status;
  } catch (error) { nextWatcher.stop(); throw error; }
}
function log(event: string, error?: unknown, details: Record<string, string | number | boolean> = {}) {
  try {
    mkdirSync(dataDir(), { recursive: true });
    const category = error instanceof Error ? error.name : undefined;
    const errorMessage = error instanceof Error ? error.message.slice(0, 500) : undefined;
    appendFileSync(path.join(dataDir(), 'app.log'), JSON.stringify({ at: new Date().toISOString(), event, category, errorMessage, ...details }) + '\n');
  } catch { /* Diagnostics must never prevent app use. */ }
}
function readSettings(): Settings {
  try {
    const value: unknown = JSON.parse(readFileSync(settingsFile(), 'utf8'));
    if (validSettings(value)) return value;
  } catch { /* Missing or invalid file uses safe defaults. */ }
  return defaults;
}
function readGuestModeActive() {
  if (!existsSync(guestModeFile())) return false;
  try {
    const value: unknown = JSON.parse(readFileSync(guestModeFile(), 'utf8'));
    return Boolean(value && typeof value === 'object' && (value as Record<string, unknown>).active === true);
  } catch (error) {
    log('guest-mode-state-read-failed', error);
    return true;
  }
}
function validSettings(value: unknown): value is Settings {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (v.language === 'th' || v.language === 'en') && typeof v.highContrast === 'boolean' && typeof v.fullscreen === 'boolean' && Object.keys(v).length === 3;
}
function trusted(event: Electron.IpcMainInvokeEvent) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('Untrusted frame');
  const url = event.senderFrame.url;
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    if (new URL(url).origin !== new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL).origin) throw new Error('Untrusted origin');
  } else {
    const expectedPath = path.resolve(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`);
    let actualPath: string;
    try { actualPath = path.resolve(fileURLToPath(url)); } catch { throw new Error('Untrusted origin'); }
    if (actualPath !== expectedPath) throw new Error('Untrusted origin');
  }
}
function trustedMediaRequest(webContents: Electron.WebContents | null, requestingUrl: string, isMainFrame: boolean) {
  if (!mainWindow || webContents !== mainWindow.webContents || !isMainFrame) return false;
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    try { return new URL(requestingUrl).origin === new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL).origin; } catch { return false; }
  }
  try {
    const expectedPath = path.resolve(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`);
    return path.resolve(fileURLToPath(requestingUrl)) === expectedPath;
  } catch { return false; }
}
function status(): AppStatus {
  let guestExitPinConfigured = true;
  try { guestExitPinConfigured = guestExitPins().isConfigured(); }
  catch (error) { log('guest-exit-pin-read-failed', error); }
  return { version: app.getVersion(), settings: readSettings(), lastError, guestExitPinConfigured, guestModeActive };
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280, height: 800, minWidth: 800, minHeight: 600,
    backgroundColor: '#080808', title: 'Keepsake Studio', show: false,
    icon: path.join(__dirname, '../../assets/koko-studio.png'),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#080808', symbolColor: '#c9aa68', height: 40 } } : {}),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false }
  });
  mainWindow.setMenuBarVisibility(false);
  // Touch screens: a pinch must never zoom the booth screen.
  void mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  mainWindow.setFullScreen(readSettings().fullscreen || guestModeActive);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow?.webContents.getURL();
    if (url !== current) event.preventDefault();
  });
  mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    lastError = `Renderer failed to load (${errorCode})`;
    log('renderer-load-failed', undefined, { errorCode, errorDescription: errorDescription.slice(0, 240), isMainFrame });
  });
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    log('preload-error', error, { preloadFile: path.basename(preloadPath) });
  });
  mainWindow.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) log('renderer-console', undefined, { level, message: message.slice(0, 240) });
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    lastError = 'Renderer stopped: ' + details.reason;
    log('renderer-gone', undefined, { reason: details.reason, exitCode: details.exitCode });
  });
  mainWindow.on('close', event => {
    if (!guestModeActive) return;
    event.preventDefault();
    mainWindow?.webContents.send('koko:operator-access-request');
  });
  // Guest mode resumes without a PIN prompt: the operator leaves it with "Back to controls" or by launching the app again.
  mainWindow.on('closed', () => { mainWindow = null; });
  const load = MAIN_WINDOW_VITE_DEV_SERVER_URL
    ? mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL)
    : mainWindow.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    lastError = null;
    log('window-shown');
  });
  mainWindow.webContents.on('did-finish-load', () => {
    lastError = null;
    log('renderer-load-succeeded');
  });
  void load.catch(error => {
    lastError = 'Renderer failed to load';
    log('renderer-load-rejected', error);
  });
}
function listGuestDisplays() {
  const primaryId = screen.getPrimaryDisplay().id;
  const currentId = mainWindow ? screen.getDisplayMatching(mainWindow.getBounds()).id : primaryId;
  return screen.getAllDisplays().map((display, index) => ({
    id: display.id, label: display.id === primaryId ? `Display ${index + 1} (Primary)` : `Display ${index + 1}`,
    width: display.bounds.width, height: display.bounds.height, primary: display.id === primaryId, current: display.id === currentId
  }));
}
function createGuestDisplayWindow(displayId: number) {
  const display = screen.getAllDisplays().find(item => item.id === displayId);
  if (!display) throw new Error('That display is no longer connected');
  if (guestDisplayWindow && !guestDisplayWindow.isDestroyed()) {
    if (screen.getDisplayMatching(guestDisplayWindow.getBounds()).id !== display.id) {
      guestDisplayWindow.setFullScreen(false);
      guestDisplayWindow.setBounds(display.bounds);
      guestDisplayWindow.setFullScreen(true);
    }
    guestDisplayWindow.focus();
    return;
  }
  guestDisplayWindow = new BrowserWindow({
    x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height,
    backgroundColor: '#080808', title: 'Keepsake Studio · Guest Display', show: false,
    icon: path.join(__dirname, '../../assets/koko-studio.png'),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#080808', symbolColor: '#c9aa68', height: 40 } } : {}),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false }
  });
  const window = guestDisplayWindow;
  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    const current = window.webContents.getURL();
    if (current && url !== current) event.preventDefault();
  });
  window.on('closed', () => { if (guestDisplayWindow === window) guestDisplayWindow = null; });
  window.once('ready-to-show', () => { if (!window.isDestroyed()) { window.show(); window.setFullScreen(true); } });
  const load = MAIN_WINDOW_VITE_DEV_SERVER_URL
    ? window.loadURL(`${MAIN_WINDOW_VITE_DEV_SERVER_URL}?guestDisplay=1`)
    : window.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`), { query: { guestDisplay: '1' } });
  void load.catch(error => { log('guest-display-load-failed', error); window.close(); });
}
function validGuestDisplayPayload(value: unknown): value is GuestDisplayPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return (payload.language === 'th' || payload.language === 'en')
    && typeof payload.eventName === 'string' && payload.eventName.length <= 120
    && ['ready', 'connecting', 'disconnected', 'countdown', 'capturing', 'review'].includes(String(payload.status))
    && (payload.mediaMode === 'photo' || payload.mediaMode === 'video')
    && (payload.countdown === null || (Number.isSafeInteger(payload.countdown) && (payload.countdown as number) >= 0 && (payload.countdown as number) <= 30))
    && Number.isSafeInteger(payload.resultCount) && (payload.resultCount as number) >= 0 && (payload.resultCount as number) <= 100
    && typeof payload.previewDataUrl === 'string' && payload.previewDataUrl.length <= 500_000
    && (!payload.previewDataUrl || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(payload.previewDataUrl))
    && typeof payload.qrDataUrl === 'string' && payload.qrDataUrl.length <= 500_000
    && (!payload.qrDataUrl || /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(payload.qrDataUrl))
    && typeof payload.message === 'string' && payload.message.length <= 240;
}
// Date fields show day/month/year (Chromium takes the format from this locale, not from the page language).
app.commandLine.appendSwitch('lang', 'en-GB');
app.on('ready', () => {
  if (!hasSingleInstanceLock) return;
  registerAiProtocol();
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const media = details as Electron.MediaAccessPermissionRequest;
    // Camera, and the microphone for video guestbook messages and recorded voice-guide lines; only for the app's own pages.
    const cameraOrMic = (media.mediaTypes?.length ?? 0) > 0 && media.mediaTypes!.every(type => type === 'video' || type === 'audio');
    callback(permission === 'media' && cameraOrMic && trustedMediaRequest(webContents, details.requestingUrl, details.isMainFrame));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const cameraOrMic = details.mediaType === 'video' || details.mediaType === 'audio';
    return permission === 'media' && cameraOrMic && trustedMediaRequest(webContents, details.requestingUrl ?? requestingOrigin, details.isMainFrame);
  });
  ipcMain.handle('koko:status', event => { trusted(event); return status(); });
  ipcMain.handle('koko:print-printers', async event => {
    trusted(event);
    if (!mainWindow) return [];
    const printers = await mainWindow.webContents.getPrintersAsync();
    return printers.map(printer => ({ name: printer.name, displayName: printer.displayName, description: printer.description }));
  });
  ipcMain.handle('koko:print-jobs', event => { trusted(event); drainPrintQueue(); return printQueue().list(); });
  ipcMain.handle('koko:print-submit', async (event, value: unknown, options: unknown) => {
    trusted(event);
    await licenses().assertFeature('printing');
    if (!(value instanceof Uint8Array) || value.byteLength > 30 * 1024 * 1024 || !options || typeof options !== 'object') throw new Error('Invalid print request.');
    const image = nativeImage.createFromBuffer(Buffer.from(value));
    const size = image.getSize();
    if (image.isEmpty() || size.width < 1 || size.height < 1 || size.width > 12_000 || size.height > 12_000 || size.width * size.height > 100_000_000) throw new Error('Print image could not be decoded or is too large.');
    const input = options as Record<string, unknown>;
    const printerName = typeof input.printerName === 'string' ? input.printerName : '';
    const snapshot: PrintOptionsSnapshot = {
      printerName, paper: input.paper as PrintOptionsSnapshot['paper'], landscape: input.landscape as boolean, copies: input.copies as number
    };
    if (printerName === '__koko_simulated_printer__') {
      const job = printQueue().enqueue(value, snapshot);
      const simulated = printQueue().update(job.id, 'simulated');
      log('print-job-simulated', undefined, { jobId: job.id, copies: snapshot.copies, paper: snapshot.paper });
      return simulated;
    }
    if (printerName) {
      if (!mainWindow) throw new Error('Printer list is unavailable.');
      return mainWindow.webContents.getPrintersAsync().then(printers => {
        if (!printers.some(printer => printer.name === printerName)) throw new Error('Selected printer is not currently available.');
        const job = printQueue().enqueue(value, snapshot);
        setTimeout(drainPrintQueue, 150);
        log('print-job-queued', undefined, { jobId: job.id, printerName, copies: snapshot.copies, paper: snapshot.paper });
        return job;
      });
    }
    const job = printQueue().enqueue(value, snapshot);
    setTimeout(drainPrintQueue, 150);
    log('print-job-queued', undefined, { jobId: job.id, printerName: '', copies: snapshot.copies, paper: snapshot.paper });
    return job;
  });
  ipcMain.handle('koko:print-cancel', (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string') throw new Error('Invalid print job ID.');
    const job = printQueue().get(id);
    if (!job || job.status !== 'pending') return job;
    const updated = printQueue().update(id, 'cancelled');
    log('print-job-cancelled', undefined, { jobId: id });
    return updated;
  });
  ipcMain.handle('koko:print-retry', (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string') throw new Error('Invalid print job ID.');
    const job = printQueue().get(id);
    if (!job || job.status !== 'failed') return job;
    const updated = printQueue().update(id, 'pending');
    setTimeout(drainPrintQueue, 150);
    return updated;
  });
  ipcMain.handle('koko:settings', (event, value: unknown) => {
    trusted(event);
    if (!validSettings(value)) throw new Error('Invalid settings');
    try {
      mkdirSync(dataDir(), { recursive: true });
      const temporaryFile = `${settingsFile()}.tmp`;
      writeFileSync(temporaryFile, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 });
      renameSync(temporaryFile, settingsFile());
      log('settings-saved');
      return value;
    }
    catch (error) { lastError = 'Could not save settings'; log('settings-error', error); throw new Error(lastError); }
  });
  ipcMain.handle('koko:guest-exit-pin-verify', (event, pin: unknown) => {
    trusted(event);
    return guestExitPins().verify(pin);
  });
  ipcMain.handle('koko:guest-exit-pin-set', (event, currentPin: unknown, nextPin: unknown) => {
    trusted(event);
    return guestExitPins().set(currentPin, nextPin);
  });
  ipcMain.handle('koko:guest-mode-active', (event, active: unknown) => {
    trusted(event);
    if (typeof active !== 'boolean') throw new Error('Invalid Guest mode state.');
    const temporaryFile = `${guestModeFile()}.tmp`;
    try {
      mkdirSync(dataDir(), { recursive: true });
      writeFileSync(temporaryFile, JSON.stringify({ active }), { encoding: 'utf8', mode: 0o600 });
      renameSync(temporaryFile, guestModeFile());
      guestModeActive = active;
    } catch (error) {
      try { unlinkSync(temporaryFile); } catch { /* Preserve the state-write error. */ }
      log('guest-mode-state-write-failed', error);
      throw new Error('Could not update Guest mode state.');
    }
    return guestModeActive;
  });
  ipcMain.handle('koko:fullscreen-toggle', event => {
    trusted(event);
    if (!mainWindow) return false;
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
    return mainWindow.isFullScreen();
  });
  ipcMain.handle('koko:fullscreen', (event, value: unknown) => {
    trusted(event);
    if (typeof value !== 'boolean') throw new Error('Invalid fullscreen value');
    mainWindow?.setFullScreen(value);
    return mainWindow?.isFullScreen() ?? false;
  });
  ipcMain.handle('koko:display-list', event => { trusted(event); return listGuestDisplays(); });
  ipcMain.handle('koko:display-open', (event, displayId: unknown) => {
    trusted(event);
    if (!Number.isSafeInteger(displayId)) throw new Error('Choose a valid display');
    if (mainWindow && screen.getDisplayMatching(mainWindow.getBounds()).id === displayId) throw new Error('Choose a display other than the operator screen');
    createGuestDisplayWindow(displayId as number);
    return true;
  });
  ipcMain.handle('koko:display-close', event => {
    if (event.sender === mainWindow?.webContents) trusted(event);
    else if (event.sender !== guestDisplayWindow?.webContents || event.senderFrame !== guestDisplayWindow.webContents.mainFrame) throw new Error('Untrusted frame');
    guestDisplayWindow?.close();
    return true;
  });
  // Live slideshow: the settings belong to the operator window; the list and the pictures are read only by the guest display window.
  const slideshowSettings = () => { try { return normalizeSlideshowSettings(JSON.parse(readFileSync(slideshowFile(), 'utf8'))); } catch { return normalizeSlideshowSettings(undefined); } };
  const guestDisplayOnly = (event: Electron.IpcMainInvokeEvent) => {
    if (!guestDisplayWindow || guestDisplayWindow.isDestroyed() || event.sender !== guestDisplayWindow.webContents || event.senderFrame !== guestDisplayWindow.webContents.mainFrame) throw new Error('Untrusted frame');
  };
  let slideshowCache: { at: number; ids: string[] } = { at: 0, ids: [] };
  const slideshowIds = (limit: number) => {
    if (Date.now() - slideshowCache.at < 1500 && slideshowCache.ids.length <= limit) return slideshowCache.ids;
    const root = configuredPhotoRoot();
    if (!root) return [];
    const all: ReturnType<ReturnType<typeof captureSessions>['list']> = [];
    for (let offset = 0; offset < 20_000; offset += 200) { const page = captureSessions().list(200, offset); all.push(...page); if (page.length < 200) break; }
    const store = getPhotoStore(root);
    const ids = pickSlideshowPhotoIds(all, events().active()?.id ?? null, limit * 2).filter(id => { try { store.readPhoto(id); return true; } catch { return false; } }).slice(0, limit);
    slideshowCache = { at: Date.now(), ids };
    return ids;
  };
  // Guest receipt: settings are stored like the slideshow ones; the receipt itself is built here from the session's saved link.
  const receiptSettings = () => { try { return normalizeReceiptSettings(JSON.parse(readFileSync(receiptFile(), 'utf8'))); } catch { return normalizeReceiptSettings(undefined); } };
  const validCaption = (value: unknown): ReceiptRaster | null => {
    if (value === null || value === undefined) return null;
    const item = value as { width?: unknown; height?: unknown; data?: unknown };
    if (!item || typeof item.width !== 'number' || typeof item.height !== 'number' || !(item.data instanceof Uint8Array)) throw new Error('Invalid receipt image');
    if (item.width > RASTER_MAX_WIDTH || item.height > RASTER_MAX_HEIGHT) throw new Error('Invalid receipt image');
    return { width: item.width, height: item.height, data: item.data };
  };
  ipcMain.handle('koko:booth-status', event => {
    trusted(event);
    let cloud = { used: false, waitingSessions: 0, waitingPhotos: 0, unregisteredLinks: 0 };
    try {
      const summary = studioCloud().pendingSummary(captureSessions().listForCloudRecovery());
      cloud = { used: summary.cloudUsed, waitingSessions: summary.sessions, waitingPhotos: summary.photos, unregisteredLinks: summary.unregisteredLinks };
    } catch (error) { log('booth-status-cloud-failed', error); }
    const folder = cameraFolderWatcher?.status();
    return {
      online: net.isOnline(),
      cloud: { ...cloud, lastUploadAt: lastCloudUploadAt, lastError: lastCloudError },
      cameraFolder: { enabled: folder?.enabled ?? false, importedCount: folder?.importedCount ?? 0, lastError: folder?.lastError ?? null },
      receiptPrinter: { configured: receiptSettings().printer !== null }
    };
  });
  const readReceiptLogo = (): ReceiptRaster | null => {
    try {
      const value = JSON.parse(readFileSync(receiptLogoFile(), 'utf8')) as { width?: unknown; height?: unknown; data?: unknown };
      if (typeof value.width !== 'number' || typeof value.height !== 'number' || typeof value.data !== 'string') return null;
      const data = Uint8Array.from(Buffer.from(value.data, 'base64'));
      if (value.width % 8 !== 0 || value.width < 8 || value.width > LOGO_MAX_WIDTH || value.height < 1 || value.height > LOGO_MAX_HEIGHT || data.length !== (value.width / 8) * value.height) return null;
      return { width: value.width, height: value.height, data };
    } catch { return null; }
  };
  ipcMain.handle('koko:receipt-logo-get', event => { trusted(event); return readReceiptLogo(); });
  ipcMain.handle('koko:receipt-logo-clear', event => {
    trusted(event);
    try { unlinkSync(receiptLogoFile()); } catch { /* Already gone. */ }
    return true;
  });
  ipcMain.handle('koko:receipt-logo-import', async event => {
    trusted(event);
    if (!mainWindow) throw new Error('Application window is unavailable.');
    const choice = await dialog.showOpenDialog(mainWindow, { title: 'Choose the logo for the receipt', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif'] }] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    const selected = choice.filePaths[0];
    const metadata = lstatSync(selected);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 8 * 1024 * 1024) throw new Error('Choose a regular image file smaller than 8 MB.');
    let image = nativeImage.createFromPath(selected);
    if (image.isEmpty()) throw new Error('That file could not be read as an image.');
    const size = image.getSize();
    // Never enlarge: a small logo stays sharp. Shrink to fit the width, then the height, keeping the proportions.
    if (size.width > LOGO_MAX_WIDTH) image = image.resize({ width: LOGO_MAX_WIDTH, quality: 'best' });
    if (image.getSize().height > LOGO_MAX_HEIGHT) image = image.resize({ height: LOGO_MAX_HEIGHT, quality: 'best' });
    const { width, height } = image.getSize();
    const rgba = rgbaFromPremultipliedBgra(image.toBitmap());
    // A mostly dark logo would print as a heavy black block: flip it to dark marks on white paper.
    const inverted = darkRatio(rgba, 160) > LOGO_INVERT_ABOVE;
    const raster = rasterFromRgba(rgba, width, height, 160, inverted);
    const temporaryFile = `${receiptLogoFile()}.tmp`;
    try { mkdirSync(dataDir(), { recursive: true }); writeFileSync(temporaryFile, JSON.stringify({ width: raster.width, height: raster.height, data: Buffer.from(raster.data).toString('base64') }), { encoding: 'utf8', mode: 0o600 }); renameSync(temporaryFile, receiptLogoFile()); }
    catch (error) { try { unlinkSync(temporaryFile); } catch { /* Keep the original error. */ } throw error; }
    return { image: raster, inverted };
  });
  ipcMain.handle('koko:receipt-settings-get', event => { trusted(event); return receiptSettings(); });
  ipcMain.handle('koko:receipt-settings-save', (event, value: unknown) => {
    trusted(event);
    const next = normalizeReceiptSettings(value);
    const temporaryFile = `${receiptFile()}.tmp`;
    try { mkdirSync(dataDir(), { recursive: true }); writeFileSync(temporaryFile, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 }); renameSync(temporaryFile, receiptFile()); }
    catch (error) { try { unlinkSync(temporaryFile); } catch { /* Keep the original error. */ } throw error; }
    return next;
  });
  ipcMain.handle('koko:receipt-printers', async event => {
    trusted(event);
    const [windows, serial] = await Promise.all([listWindowsPrinters().catch(() => [] as string[]), listSerialPorts().catch(() => [] as string[])]);
    return { windows, serial };
  });
  ipcMain.handle('koko:receipt-status', async event => {
    trusted(event);
    const settings = receiptSettings();
    if (!settings.printer) throw new Error('Choose a receipt printer first');
    return getReceiptPrinterStatus(settings.printer);
  });
  ipcMain.handle('koko:receipt-print', async (event, sessionId: unknown, captionValue: unknown, copiesValue: unknown, footerValue: unknown) => {
    trusted(event);
    const settings = receiptSettings();
    if (!settings.printer) throw new Error('Choose a receipt printer first');
    const captionRaster = validCaption(captionValue);
    const footerRaster = validCaption(footerValue);
    const copies = copiesValue === undefined || copiesValue === null ? settings.copies : clampReceiptCopies(copiesValue);
    /** One job with the slip repeated: each copy ends with its own cut. */
    const repeat = (bytes: Uint8Array) => copies === 1 ? bytes : Buffer.concat(Array.from({ length: copies }, () => Buffer.from(bytes)));
    if (sessionId === null || sessionId === undefined) {
      await sendReceipt(settings.printer, buildReceipt({ shareUrl: 'https://kokomemory.com/s/TEST', shortCode: 'ABCD2345', paper: settings.paper, captionRaster, footerRaster, logoRaster: readReceiptLogo() }));
      return;
    }
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) throw new Error('Invalid capture session ID');
    if (!captureSessions().get(sessionId)) throw new Error('Capture session not found');
    const accountShare = studioCloud().getShare(sessionId);
    const share = accountShare
      ? { shareUrl: accountShare.revoked ? null : accountShare.url, expiresAt: accountShare.expiresAt ?? null, shortCode: accountShare.revoked ? null : accountShare.shortCode ?? null, eventUrl: accountShare.revoked ? null : accountShare.eventUrl ?? null }
      : { ...photoCloud().getShareStatus(sessionId), shortCode: null, eventUrl: null };
    if (!share.shareUrl) { const local = localGalleryShare(sessionId); if (local) share.shareUrl = local; }
    if (!share.shareUrl) throw new Error('This round has no guest link yet. Upload it first.');
    await sendReceipt(settings.printer, repeat(buildReceipt({ shareUrl: share.shareUrl, shortCode: share.shortCode, eventUrl: share.eventUrl, expiresAt: share.expiresAt, paper: settings.paper, captionRaster, footerRaster, logoRaster: readReceiptLogo() })));
  });
  // Templates live in the window's localStorage; a copy in templates.json lets the booth backup script cover them and restores them if the browser profile is lost.
  const templatesMirrorFile = () => path.join(dataDir(), 'templates.json');
  ipcMain.handle('koko:templates-mirror-get', event => { trusted(event); try { const text = readFileSync(templatesMirrorFile(), 'utf8'); return text.length <= 8_000_000 ? text : ''; } catch { return ''; } });
  ipcMain.handle('koko:templates-mirror-save', (event, value: unknown) => {
    trusted(event);
    if (typeof value !== 'string' || value.length > 8_000_000) throw new Error('Invalid templates data');
    JSON.parse(value);
    const temporaryFile = `${templatesMirrorFile()}.tmp`;
    try { mkdirSync(dataDir(), { recursive: true }); writeFileSync(temporaryFile, value, { encoding: 'utf8', mode: 0o600 }); renameSync(temporaryFile, templatesMirrorFile()); }
    catch (error) { try { unlinkSync(temporaryFile); } catch { /* Keep the original error. */ } throw error; }
  });
  ipcMain.handle('koko:slideshow-settings-get', event => { trusted(event); return slideshowSettings(); });
  ipcMain.handle('koko:slideshow-settings-save', (event, value: unknown) => {
    trusted(event);
    const next = normalizeSlideshowSettings(value);
    const temporaryFile = `${slideshowFile()}.tmp`;
    try { mkdirSync(dataDir(), { recursive: true }); writeFileSync(temporaryFile, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 }); renameSync(temporaryFile, slideshowFile()); }
    catch (error) { try { unlinkSync(temporaryFile); } catch { /* Keep the original error. */ } throw error; }
    slideshowCache = { at: 0, ids: [] };
    return next;
  });
  ipcMain.handle('koko:slideshow-list', event => {
    guestDisplayOnly(event);
    const settings = slideshowSettings();
    return { settings, ids: settings.enabled ? slideshowIds(settings.limit) : [] };
  });
  ipcMain.handle('koko:slideshow-photo', (event, id: unknown) => {
    guestDisplayOnly(event);
    const settings = slideshowSettings();
    if (!settings.enabled || typeof id !== 'string' || !slideshowIds(settings.limit).includes(id)) throw new Error('Photo is not part of the slideshow');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const image = nativeImage.createFromBuffer(Buffer.from(getPhotoStore(root).readPhoto(id).bytes));
    if (image.isEmpty()) throw new Error('Photo could not be decoded');
    const size = image.getSize();
    const scale = Math.min(1, 1600 / Math.max(size.width, size.height));
    const shown = scale < 1 ? image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'good' }) : image;
    return `data:image/jpeg;base64,${shown.toJPEG(85).toString('base64')}`;
  });
  // Photo mosaic wall (shared/mosaic.ts): settings per event in userData/mosaic/<event>.json. The guest display shows it; the
  // operator window previews and exports it. Both may read the list and small copies of the photos on it, nothing else.
  const mosaicFile = (eventId: string) => path.join(dataDir(), 'mosaic', `${eventId.replace(/[^A-Za-z0-9-]/g, '')}.json`);
  const mosaicEventId = () => { const id = events().active()?.id; return id && /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null; };
  const readMosaic = (eventId: string | null) => {
    if (!eventId) return { settings: normalizeMosaicSettings(undefined), updatedAt: '' };
    try { const stored = JSON.parse(readFileSync(mosaicFile(eventId), 'utf8')); return { settings: normalizeMosaicSettings(stored), updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : '' }; }
    catch { return { settings: normalizeMosaicSettings(undefined), updatedAt: '' }; }
  };
  const mosaicCaller = (event: Electron.IpcMainInvokeEvent) => { try { guestDisplayOnly(event); } catch { trusted(event); } };
  let mosaicCache: { at: number; eventId: string | null; ids: string[] } = { at: 0, eventId: null, ids: [] };
  const mosaicIds = () => {
    const eventId = mosaicEventId();
    if (Date.now() - mosaicCache.at < 1500 && mosaicCache.eventId === eventId) return mosaicCache.ids;
    const root = configuredPhotoRoot();
    if (!root || !eventId) return [];
    const all: ReturnType<ReturnType<typeof captureSessions>['list']> = [];
    for (let offset = 0; offset < 20_000; offset += 200) { const page = captureSessions().list(200, offset); all.push(...page); if (page.length < 200) break; }
    const store = getPhotoStore(root), cells = MOSAIC_GRIDS.XL.cols * MOSAIC_GRIDS.XL.rows;
    const ids = pickMosaicPhotoIds(all, eventId, cells * 2).filter(id => { try { store.readPhoto(id); return true; } catch { return false; } }).slice(0, cells);
    mosaicCache = { at: Date.now(), eventId, ids };
    return ids;
  };
  ipcMain.handle('koko:mosaic-settings-get', event => { trusted(event); const eventId = mosaicEventId(); return { eventId, ...readMosaic(eventId).settings }; });
  ipcMain.handle('koko:mosaic-settings-save', (event, value: unknown) => {
    trusted(event);
    const eventId = mosaicEventId();
    if (!eventId) throw new Error('Open an event first');
    const next = normalizeMosaicSettings(value), file = mosaicFile(eventId), temporaryFile = `${file}.tmp`;
    try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(temporaryFile, JSON.stringify({ ...next, updatedAt: new Date().toISOString() }), { encoding: 'utf8', mode: 0o600 }); renameSync(temporaryFile, file); }
    catch (error) { try { unlinkSync(temporaryFile); } catch { /* Keep the original error. */ } throw error; }
    return { eventId, ...next };
  });
  /** Settings without the big picture (it is fetched once per change with koko:mosaic-target) and the photos on the wall, oldest first. */
  ipcMain.handle('koko:mosaic-list', event => {
    mosaicCaller(event);
    const { settings, updatedAt } = readMosaic(mosaicEventId());
    return { enabled: settings.enabled, size: settings.size, blend: settings.blend, hasTarget: settings.target !== null, updatedAt, ids: settings.target ? mosaicIds() : [] };
  });
  ipcMain.handle('koko:mosaic-target', event => { mosaicCaller(event); return readMosaic(mosaicEventId()).settings.target; });
  ipcMain.handle('koko:mosaic-photo', (event, id: unknown, large: unknown) => {
    mosaicCaller(event);
    if (typeof id !== 'string' || !mosaicIds().includes(id)) throw new Error('Photo is not on the mosaic');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const image = nativeImage.createFromBuffer(Buffer.from(getPhotoStore(root).readPhoto(id).bytes));
    if (image.isEmpty()) throw new Error('Photo could not be decoded');
    const size = image.getSize(), longest = large === true ? 480 : 240;
    const scale = Math.min(1, longest / Math.max(size.width, size.height));
    const shown = scale < 1 ? image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'good' }) : image;
    return `data:image/jpeg;base64,${shown.toJPEG(82).toString('base64')}`;
  });
  // AI photo styles (shared/ai-style.ts): the owner's Google Gemini key, encrypted with the system key store, is only ever
  // read here; the window can save, remove or ask "is there a key", and send a photo to restyle.
  const aiKeyFile = () => path.join(dataDir(), 'ai-key.json');
  const readAiKey = () => {
    try { if (!safeStorage.isEncryptionAvailable()) return null; const stored = JSON.parse(readFileSync(aiKeyFile(), 'utf8')); return typeof stored.gemini === 'string' ? safeStorage.decryptString(Buffer.from(stored.gemini, 'base64')) : null; }
    catch { return null; }
  };
  ipcMain.handle('koko:ai-key-status', event => { trusted(event); return { configured: readAiKey() !== null, encryption: safeStorage.isEncryptionAvailable() }; });
  ipcMain.handle('koko:ai-key-save', (event, value: unknown) => {
    trusted(event);
    if (value === null) { try { unlinkSync(aiKeyFile()); } catch { /* already gone */ } return { configured: false, encryption: safeStorage.isEncryptionAvailable() }; }
    const key = typeof value === 'string' ? value.trim() : '';
    if (!validGeminiKey(key)) throw new Error('ai_style:bad_key');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure credential storage is unavailable on this device.');
    const temporaryFile = `${aiKeyFile()}.tmp`;
    try { mkdirSync(dataDir(), { recursive: true }); writeFileSync(temporaryFile, JSON.stringify({ gemini: safeStorage.encryptString(key).toString('base64') }), { encoding: 'utf8', mode: 0o600 }); renameSync(temporaryFile, aiKeyFile()); }
    catch (error) { try { unlinkSync(temporaryFile); } catch { /* Keep the original error. */ } throw error; }
    log('ai-key-saved');
    return { configured: true, encryption: true };
  });
  ipcMain.handle('koko:ai-style-photo', async (event, value: unknown, style: unknown) => {
    trusted(event);
    if (!(value instanceof Uint8Array) || !isAiStyle(style)) throw new Error('ai_style:failed');
    const key = readAiKey();
    if (!key) throw new Error('ai_style:no_key');
    const png = value[0] === 0x89 && value[1] === 0x50, jpeg = value[0] === 0xff && value[1] === 0xd8;
    if (!png && !jpeg) throw new Error('ai_style:failed');
    const size = nativeImage.createFromBuffer(Buffer.from(value)).getSize();
    if (!size.width || !size.height) throw new Error('ai_style:failed');
    try { return await styleWithGemini(net.fetch as unknown as typeof fetch, key, value, png ? 'image/png' : 'image/jpeg', style, size); }
    catch (error) { const code = error instanceof AiStyleError ? error.code : 'failed'; log(`ai-style-failed ${code}`); throw new Error(`ai_style:${code}`); }
  });
  ipcMain.handle('koko:display-open-state', event => { trusted(event); return Boolean(guestDisplayWindow && !guestDisplayWindow.isDestroyed()); });
  ipcMain.handle('koko:display-publish', (event, value: unknown) => {
    trusted(event);
    if (!validGuestDisplayPayload(value)) throw new Error('Invalid guest display update');
    if (!guestDisplayWindow || guestDisplayWindow.isDestroyed()) return false;
    guestDisplayWindow.webContents.send('koko:guest-display-update', value);
    return true;
  });
  screen.on('display-removed', (_event, display) => {
    if (!guestDisplayWindow || guestDisplayWindow.isDestroyed()) return;
    const bounds = guestDisplayWindow.getBounds();
    if (bounds.x === display.bounds.x && bounds.y === display.bounds.y) guestDisplayWindow.close();
  });
  ipcMain.handle('koko:photo-storage-status', event => { trusted(event); return photoStorageStatus(); });
  ipcMain.handle('koko:gallery-status', event => { trusted(event); return galleryInfo(); });
  ipcMain.handle('koko:gallery-configure', async (event, value: unknown) => {
    trusted(event);
    if (!value || typeof value !== 'object') throw new Error('Invalid gallery settings');
    const input = value as Record<string, unknown>;
    const current = readGalleryConfig();
    const ttlDays = input.ttlDays === undefined ? current.ttlDays : input.ttlDays;
    if (!Number.isInteger(ttlDays) || (ttlDays as number) < 1 || (ttlDays as number) > 365) throw new Error('Keep links for 1 to 365 days.');
    const next: GalleryConfig = { enabled: input.enabled === true, port: current.port, publicBaseUrl: input.publicBaseUrl === undefined ? current.publicBaseUrl : validPublicBase(input.publicBaseUrl), ttlDays: ttlDays as number };
    if (next.enabled && !configuredPhotoRoot()) throw new Error('Choose the local photo storage folder first.');
    if (next.enabled) await startGuestGallery(next); else await guestGallery.stop();
    writeGalleryConfig(next);
    return galleryInfo();
  });
  ipcMain.handle('koko:gallery-check', async event => {
    trusted(event);
    const config = readGalleryConfig();
    const base = config.publicBaseUrl;
    if (!base) return { ok: false, reason: 'no-public-address' };
    if (!guestGallery.status().enabled) return { ok: false, reason: 'gallery-off' };
    try {
      const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
      return { ok: response.ok && (await response.text()).trim() === 'ok', status: response.status };
    } catch (error) { const code = error instanceof Error ? (error.cause as { code?: unknown } | undefined)?.code : undefined; return { ok: false, reason: typeof code === 'string' ? code : error instanceof Error ? error.message.slice(0, 160) : 'unreachable' }; }
  });
  ipcMain.handle('koko:tablet-frames-publish', (event, frames: unknown, activeId: unknown) => {
    trusted(event);
    if (!Array.isArray(frames) || frames.length > 100) throw new Error('Invalid frame list');
    tabletFrames = frames.filter((item): item is FrameChoice => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string' && Number.isInteger(item.count) && typeof item.title === 'string' && typeof item.background === 'string' && typeof item.frame === 'string' && typeof item.video === 'boolean'))
      .map(item => ({ id: item.id, name: item.name, count: item.count, title: item.title, background: item.background, frame: item.frame, video: item.video, ...(validPreview(item.preview) ? { preview: item.preview } : {}) }));
    tabletActiveId = typeof activeId === 'string' ? activeId : null;
  });
  ipcMain.handle('koko:tablet-frame-status', event => { trusted(event); return tabletFrameServer.status(); });
  ipcMain.handle('koko:tablet-frame-start', async event => { trusted(event); return tabletFrameServer.start(); });
  ipcMain.handle('koko:tablet-frame-stop', async event => { trusted(event); return tabletFrameServer.stop(); });
  ipcMain.handle('koko:ftp-receiver-status', event => { trusted(event); return ftpReceiver.status(lanAddress()); });
  ipcMain.handle('koko:ftp-receiver-start', async event => {
    trusted(event);
    if (!configuredPhotoRoot()) throw new Error('Choose the local photo storage folder first.');
    ftpReceiver.setPassword(ftpPassword());
    return ftpReceiver.start([21, 2121, 0], '0.0.0.0', lanAddress());
  });
  ipcMain.handle('koko:ftp-receiver-stop', async event => { trusted(event); return ftpReceiver.stop(); });
  ipcMain.handle('koko:phone-camera-status', event => { trusted(event); return phoneCamera.status(); });
  ipcMain.handle('koko:phone-camera-start', async event => {
    trusted(event);
    if (!configuredPhotoRoot()) throw new Error('Choose the local photo storage folder first.');
    return phoneCamera.start();
  });
  ipcMain.handle('koko:phone-camera-stop', async event => { trusted(event); return phoneCamera.stop(); });
  ipcMain.handle('koko:external-round-start', (event, authorizationId: unknown) => {
    trusted(event);
    if (typeof authorizationId !== 'string' || !captureAuthorizations.getSessionId(authorizationId)) throw new Error('Capture authorization required');
    externalRoundAuthorization = authorizationId;
    return true;
  });
  ipcMain.handle('koko:external-round-stop', event => { trusted(event); externalRoundAuthorization = null; return true; });
  // Real camera shutter: digiCamControl on Windows (this computer only), gphoto2 USB camera on a Mac. Returns an error code instead of throwing, so the page can show its own Thai text.
  ipcMain.handle('koko:remote-shutter', async (event, baseUrl: unknown) => {
    trusted(event);
    try {
      if (process.platform === 'darwin') {
        if (!(cameraUsbImport instanceof GphotoCamera)) return { ok: false as const, code: 'not_running' as const };
        await cameraUsbImport.capture();
      } else await triggerShutter(baseUrl);
      return { ok: true as const };
    }
    catch (error) { const code = error instanceof ShutterError || error instanceof CaptureError ? error.code : 'not_running'; log('remote-shutter-failed', undefined, { code }); return { ok: false as const, code }; }
  });
  ipcMain.handle('koko:camera-usb-status', event => { trusted(event); return cameraUsbStatus(); });
  ipcMain.handle('koko:camera-usb-start', event => { trusted(event); return startCameraUsb(); });
  ipcMain.handle('koko:camera-usb-stop', event => { trusted(event); stopCameraUsb(); writeCameraUsbEnabled(false); return cameraUsbStatus(); });
  ipcMain.handle('koko:camera-folder-status', event => { trusted(event); return cameraFolderStatus(); });
  ipcMain.handle('koko:camera-folder-start', async event => {
    trusted(event);
    if (!mainWindow) throw new Error('Window is unavailable');
    const choice = await dialog.showOpenDialog(mainWindow, { title: 'Choose camera export folder', properties: ['openDirectory'] });
    if (choice.canceled || !choice.filePaths[0]) return cameraFolderStatus();
    return startCameraFolderWatcher(choice.filePaths[0]);
  });
  ipcMain.handle('koko:camera-folder-stop', event => {
    trusted(event);
    const previous = cameraFolderWatcher?.status() ?? readCameraFolderConfig();
    const stopped = cameraFolderWatcher?.stop();
    cameraFolderWatcher = null;
    writeCameraFolderConfig(previous.folderPath, false);
    cameraFolderRestoreError = stopped?.lastError ?? null;
    return { enabled: false, folderPath: previous.folderPath, importedCount: stopped?.importedCount ?? 0, lastError: cameraFolderRestoreError };
  });
  ipcMain.handle('koko:photo-recovery-inspect', event => {
    trusted(event);
    const root = configuredPhotoRoot();
    return root ? getPhotoStore(root).inspectRecovery() : [];
  });
  ipcMain.handle('koko:photo-recovery-import', async (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) || !mainWindow) throw new Error('Invalid recovery photo');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const store = getPhotoStore(root);
    if (!store.inspectRecovery().some(item => item.kind === 'orphan-photo' && item.id === id)) throw new Error('This recovery item is no longer available');
    const photoPath = path.join(root, 'photos', id + '.jpg');
    const info = lstatSync(photoPath);
    if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 100 * 1024 * 1024) throw new Error('Recovery photo is unsafe or too large');
    const bytes = readFileSync(photoPath);
    const dimensions = jpegDimensions(bytes);
    const image = nativeImage.createFromBuffer(bytes);
    const decoded = image.getSize();
    if (image.isEmpty() || decoded.width !== dimensions.width || decoded.height !== dimensions.height) throw new Error('Recovery photo could not be decoded safely');
    const thai = readSettings().language === 'th';
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'question', title: thai ? 'นำภาพกู้คืนเข้าคลัง?' : 'Import recovered photo?',
      message: thai ? 'ภาพนี้เป็น JPEG ที่ตรวจพบแต่ยังไม่อยู่ในดัชนีคลัง' : 'This JPEG was found outside the library index.',
      detail: thai ? `${decoded.width} × ${decoded.height} · ${id}\nภาพจะไม่ถูกผูกกับ Event` : `${decoded.width} × ${decoded.height} · ${id}\nThe photo will remain unassigned to any event.`,
      buttons: thai ? ['ยกเลิก', 'นำเข้าคลัง'] : ['Cancel', 'Import to library'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (confirmation.response !== 1) return false;
    const imported = await store.importOrphan(id, decoded.width, decoded.height);
    log('photo-recovery-imported', undefined, { id, byteLength: imported.byteLength });
    return true;
  });
  ipcMain.handle('koko:photo-recovery-quarantine', async (event, kind: unknown, token: unknown) => {
    trusted(event);
    if ((kind !== 'incomplete-write' && kind !== 'index-temp') || typeof token !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token) || !mainWindow) throw new Error('Invalid recovery item');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const store = getPhotoStore(root);
    if (!store.inspectRecovery().some(item => item.kind === kind && item.token === token)) throw new Error('This recovery item is no longer available');
    const thai = readSettings().language === 'th';
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'warning', title: thai ? 'ย้ายไฟล์ไปพื้นที่กักกัน?' : 'Quarantine temporary file?',
      message: thai ? 'ไฟล์นี้ยังไม่ใช่ภาพที่บันทึกสมบูรณ์' : 'This file is not a completed, verified photo.',
      detail: thai ? 'ไฟล์จะถูกย้ายไป recovery-quarantine ในโฟลเดอร์เก็บภาพ และจะไม่ถูกลบ' : 'The file will be moved to recovery-quarantine inside the selected storage folder. It will not be deleted.',
      buttons: thai ? ['ยกเลิก', 'ย้ายไปกักกัน'] : ['Cancel', 'Quarantine file'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (confirmation.response !== 1) return false;
    const quarantined = await store.quarantineTemporary(kind, token);
    if (quarantined) log('photo-recovery-quarantined', undefined, { kind });
    return quarantined;
  });
  ipcMain.handle('koko:photo-recovery-rebuild', async event => {
    trusted(event);
    if (!mainWindow) throw new Error('Application window is unavailable');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const store = getPhotoStore(root);
    const candidates = store.previewIndexRecovery();
    const validIds = candidates.filter(candidate => {
      const image = nativeImage.createFromBuffer(Buffer.from(candidate.bytes));
      const size = image.getSize();
      return !image.isEmpty() && size.width === candidate.width && size.height === candidate.height;
    }).map(candidate => candidate.id);
    if (!validIds.length) throw new Error('No valid JPEGs were found to rebuild the photo index');
    const thai = readSettings().language === 'th';
    const discardedCount = candidates.length - validIds.length;
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'warning', title: thai ? 'สร้างดัชนีคลังภาพใหม่?' : 'Rebuild the photo library index?',
      message: thai ? `พบภาพที่ตรวจสอบได้ ${validIds.length} ภาพ` : `${validIds.length} verified photo(s) can be recovered.`,
      detail: thai ? `ดัชนีเดิมจะถูกเก็บใน recovery-quarantine ภาพที่สร้างดัชนีใหม่จะไม่ผูกกับ Event และเวลาเดิมจะอ้างอิงจากไฟล์${discardedCount ? ` ส่วน JPEG ที่อ่านไม่ได้ ${discardedCount} ไฟล์จะคงเดิม` : ''}` : `The damaged index will be preserved in recovery-quarantine. Recovered photos will be unassigned to events, and timestamps will use file modification times.${discardedCount ? ` ${discardedCount} unreadable JPEG(s) will be left untouched.` : ''}`,
      buttons: thai ? ['ยกเลิก', 'เก็บดัชนีใหม่'] : ['Cancel', 'Rebuild index'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (confirmation.response !== 1) return null;
    const count = await store.rebuildIndexFromPhotos(validIds);
    log('photo-index-rebuilt', undefined, { recoveredCount: count, rejectedCount: discardedCount });
    return count;
  });
  ipcMain.handle('koko:events-list', event => {
    trusted(event);
    const store = getPhotoStore(configuredPhotoRoot() ?? dataDir());
    return { activeEventId: events().active()?.id ?? null, events: events().list().map(item => ({ ...item, photoCount: store.countPhotosForEvent(item.id) })) };
  });
  ipcMain.handle('koko:events-create', (event, value: unknown) => { trusted(event); return events().create(value); });
  ipcMain.handle('koko:events-update', (event, id: unknown, value: unknown) => {
    trusted(event);
    if (typeof id !== 'string') throw new Error('Invalid event ID');
    return events().update(id, value);
  });
  ipcMain.handle('koko:fonts-list', event => { trusted(event); return fonts().list(); });
  ipcMain.handle('koko:fonts-import', async event => {
    trusted(event);
    if (!mainWindow) throw new Error('Application window is unavailable.');
    const choice = await dialog.showOpenDialog(mainWindow, { title: 'Choose font files', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }] });
    const added: ReturnType<FontStore['add']>[] = []; const failed: string[] = [];
    if (choice.canceled) return { added, failed };
    for (const selected of choice.filePaths.slice(0, 20)) {
      const name = path.basename(selected);
      try {
        const metadata = lstatSync(selected);
        if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error('Select a regular font file.');
        if (metadata.size > MAX_FONT_BYTES) throw new Error('Font file is larger than 3 MB.');
        added.push(fonts().add(new Uint8Array(readFileSync(selected)), name));
      } catch (error) { failed.push(`${name}: ${error instanceof Error ? error.message : 'could not be read'}`); }
    }
    log('fonts-imported', undefined, { added: added.length, failed: failed.length });
    return { added, failed };
  });
  ipcMain.handle('koko:fonts-add-bytes', (event, fileName: unknown, bytes: unknown) => {
    trusted(event);
    if (typeof fileName !== 'string' || fileName.length > 200 || !(bytes instanceof Uint8Array) || bytes.byteLength > MAX_FONT_BYTES) throw new Error('Invalid font data');
    return fonts().add(bytes, fileName);
  });
  ipcMain.handle('koko:fonts-read', (event, id: unknown) => { trusted(event); if (typeof id !== 'string') throw new Error('Invalid font ID'); return fonts().read(id); });
  ipcMain.handle('koko:fonts-delete', (event, id: unknown) => { trusted(event); if (typeof id !== 'string') throw new Error('Invalid font ID'); return fonts().remove(id); });
  ipcMain.handle('koko:account-settings-refresh', async event => { trusted(event); return accountSettings().refresh(); });
  ipcMain.handle('koko:cloud-albums-list', async event => { trusted(event); return studioCloud().listAlbums(); });
  ipcMain.handle('koko:cloud-album-use', async (event, clientEventId: unknown) => {
    trusted(event);
    if (typeof clientEventId !== 'string') throw new Error('Invalid album ID');
    // Re-read from the server so the name and date come from the account, not from the window.
    const album = (await studioCloud().listAlbums()).find(item => item.clientEventId === clientEventId.toLowerCase());
    if (!album) throw new Error('This album is no longer in your account');
    const local = events().adopt(album.clientEventId, { name: album.name, date: album.date });
    return events().setActive(local.id);
  });
  ipcMain.handle('koko:events-set-active', (event, id: unknown) => { trusted(event); return events().setActive(id); });
  ipcMain.handle('koko:events-delete', (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string') throw new Error('Invalid event ID');
    if (events().active()?.id === id) throw new Error('End this event session before deleting the event');
    const store = getPhotoStore(configuredPhotoRoot() ?? dataDir());
    if (store.countPhotosForEvent(id) > 0) throw new Error('This event still has photos. Keep it or remove the photos first.');
    return events().delete(id);
  });
  ipcMain.handle('koko:open-photo-storage', async event => {
    trusted(event);
    const root = configuredPhotoRoot();
    if (!root || !existsSync(root)) throw new Error('Photo storage folder is not configured');
    const safeRoot = validateStorageRoot(root);
    const error = await shell.openPath(safeRoot);
    if (error) throw new Error('Could not open the photo storage folder');
    return true;
  });
  ipcMain.handle('koko:license-status', async event => { trusted(event); return licenses().getStatus(); });
  ipcMain.handle('koko:license-plans', async event => { trusted(event); return licenses().getPlans(); });
  ipcMain.handle('koko:update-check', async event => { trusted(event); return updates().check(); });
  ipcMain.handle('koko:update-status', event => { trusted(event); return updates().getLast(); });
  ipcMain.handle('koko:update-open-download', async event => {
    trusted(event);
    // The URL comes from the verified server answer kept in Main, never from the renderer.
    const url = updates().getDownloadUrl();
    if (!url) return false;
    await shell.openExternal(url);
    return true;
  });
  ipcMain.handle('koko:report-problem', async (event, description: unknown) => {
    trusted(event);
    if (typeof description !== 'string') throw new Error('Invalid description');
    const license = await licenses().getStatus().catch(() => null);
    const report = buildProblemReport({ description, version: app.getVersion(), platform: process.platform, arch: process.arch, osRelease: os.release(), electron: process.versions.electron, licenseState: license?.state ?? 'unknown' });
    // Many Windows PCs have no mail app, so the text is also returned for the user to copy.
    const opened = await shell.openExternal(report.mailto).then(() => true, () => false);
    return { body: report.body, opened };
  });
  ipcMain.handle('koko:license-free-claim', async event => {
    trusted(event);
    const result = await licenses().claimFreeLicense();
    log('license-free-claimed', undefined, { state: result.state });
    return result;
  });
  ipcMain.handle('koko:license-activate', async (event, value: unknown) => {
    trusted(event);
    if (typeof value !== 'string') throw new Error('Invalid license key');
    try {
      const result = await licenses().activate(value);
      log('license-activated', undefined, { state: result.state });
      return result;
    } catch (error) {
      log('license-activation-failed', error);
      throw error instanceof Error ? error : new Error('Could not activate license');
    }
  });
  ipcMain.handle('koko:license-link-begin', async event => {
    trusted(event);
    const result = await licenses().beginAccountLink();
    const verificationUrl = new URL(result.verificationUrl);
    const configuredOrigin = new URL(LICENSE_API_BASE_URL);
    if (verificationUrl.origin !== configuredOrigin.origin || verificationUrl.pathname !== '/account/koko-studio/link') {
      licenses().cancelAccountLink();
      throw new Error('The account verification URL is not trusted');
    }
    try { await shell.openExternal(verificationUrl.toString()); }
    catch (error) { licenses().cancelAccountLink(); throw error; }
    return result.start;
  });
  ipcMain.handle('koko:license-link-poll', event => { trusted(event); return licenses().pollAccountLink(); });
  ipcMain.handle('koko:license-link-cancel', event => { trusted(event); return licenses().cancelAccountLink(); });
  ipcMain.handle('koko:license-deactivate', async event => { trusted(event); return licenses().deactivate(); });
  ipcMain.handle('koko:begin-capture', async (event, photoCount: unknown, templateValue: unknown, mediaModeValue: unknown) => {
    trusted(event);
    await licenses().assertFeature('capture');
    const template = validateCaptureTemplate(templateValue);
    const mediaMode = mediaModeValue === undefined ? 'photo' : mediaModeValue;
    if (mediaMode !== 'photo' && mediaMode !== 'video') throw new Error('Invalid capture mode');
    // Extra shots (guests choose which photos to keep) may exceed the template's boxes but never fall short of them.
    if (mediaMode === 'photo' && template && (typeof photoCount !== 'number' || photoCount < template.count)) throw new Error('Capture count does not match the selected template');
    const session = captureSessions().start(events().active()?.id ?? null, template);
    try {
      const authorizationId = captureAuthorizations.begin(photoCount, session.eventId, Date.now(), session.id);
      return { authorizationId, sessionId: session.id, cloudShareUrl: null };
    } catch (error) { captureSessions().finish(session.id, 'cancelled'); throw error; }
  });
  ipcMain.handle('koko:cancel-capture', (event, value: unknown) => {
    trusted(event);
    // Cancellation only stops the renderer session; an already in-flight save is allowed to finish.
    const sessionId = typeof value === 'string' ? captureAuthorizations.getSessionId(value) : null;
    const cancelled = captureAuthorizations.cancel(value);
    if (cancelled && sessionId) captureSessions().cancel(sessionId);
    return cancelled;
  });
  ipcMain.handle('koko:capture-sessions-list', (event, limit: unknown, offset: unknown) => {
    trusted(event);
    if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(offset)) throw new Error('Invalid capture session page');
    return captureSessions().list(limit as number, offset as number);
  });
  ipcMain.handle('koko:capture-session-finish', (event, sessionId: unknown, nextStatus: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string' || !['review', 'confirmed', 'cancelled', 'retaken'].includes(nextStatus as string)) throw new Error('Invalid capture session update');
    return captureSessions().finish(sessionId, nextStatus as 'review' | 'confirmed' | 'cancelled' | 'retaken');
  });
  ipcMain.handle('koko:capture-round-delete', async (event, sessionId: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId) || !mainWindow) throw new Error('Invalid capture session ID');
    const session = captureSessions().get(sessionId);
    if (!session) throw new Error('Capture session not found');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const mediaCount = new Set([...session.photoIds, ...(session.compositionPhotoId ? [session.compositionPhotoId] : []), ...(session.editedPhotoIds ?? [])]).size;
    const videoCount = new Set(session.videoIds ?? []).size;
    const thai = readSettings().language === 'th';
    // The question is asked by the main process, not the page, so a script in the window cannot delete without a person clicking.
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: thai ? 'ลบรอบถ่ายนี้?' : 'Delete this round?',
      message: thai ? 'ลบรอบถ่ายนี้และปิดลิงก์ของแขก' : 'Delete this round and cancel its guest link?',
      detail: thai
        ? `รูป ${mediaCount} รูป และวิดีโอ ${videoCount} ไฟล์ จะถูกย้ายไปถังขยะของ Windows (กู้คืนจากถังขยะได้) ลิงก์และ QR ที่แขกถืออยู่จะใช้ไม่ได้อีก\n\nสำเนาที่อัปโหลดไว้ในบัญชีคลาวด์ของคุณจะไม่ถูกลบจากที่นี่ แต่จะเปิดดูผ่านลิงก์ไม่ได้ ลบสำเนานั้นได้ที่หน้าเว็บบัญชีของคุณ`
        : `${mediaCount} photo(s) and ${videoCount} video(s) will be moved to the Windows Recycle Bin (recoverable from there). The link and QR the guest holds will stop working.\n\nCopies already uploaded to your cloud account are not deleted from here, but can no longer be opened through the link. Delete them from your account on the website.`,
      buttons: thai ? ['ยกเลิก', 'ลบรอบนี้'] : ['Cancel', 'Delete round'],
      defaultId: 0, cancelId: 0, noLink: true
    });
    if (confirmation.response !== 1) return { cancelled: true, photos: 0, videos: 0, failed: 0, done: false };
    // Look again after the window closes: the round may have changed while the question was open.
    const current = captureSessions().get(sessionId);
    if (!current) throw new Error('Capture session not found');
    const result = await deleteCaptureRound({
      session: current,
      revokeLinks: async () => {
        // Both link systems: the account cloud and the older folder-based album. A round without a link simply has nothing to cancel.
        if (studioCloud().getShare(sessionId)) await studioCloud().revokeShare(sessionId);
        if (photoCloud().getShareUrl(sessionId)) await photoCloud().revokeShareForSession(sessionId);
      },
      trashPhoto: id => getPhotoStore(root).movePhotoToTrash(id, photoPath => shell.trashItem(photoPath)),
      trashVideo: id => getVideoStore(root).moveVideoToTrash(id, videoPath => shell.trashItem(videoPath)),
      markDeleted: () => { captureSessions().markMediaDeleted(sessionId); }
    });
    galleryTokens().revokeSession(sessionId);
    log('capture-round-deleted', undefined, { sessionId, photos: result.photos, videos: result.videos, failed: result.failed.length });
    return { cancelled: false, photos: result.photos, videos: result.videos, failed: result.failed.length, done: result.done };
  });
  ipcMain.handle('koko:memory-status', event => { trusted(event); return memoryConnections().getStatus(); });
  ipcMain.handle('koko:memory-import-config', async event => {
    trusted(event);
    if (!mainWindow) throw new Error('Application window is unavailable.');
    const choice = await dialog.showOpenDialog(mainWindow, { title: 'Import KOKOMEMORY uploader configuration', properties: ['openFile'], filters: [{ name: 'Uploader configuration', extensions: ['json'] }] });
    if (choice.canceled || !choice.filePaths[0]) return memoryConnections().getStatus();
    const selected = choice.filePaths[0];
    const metadata = lstatSync(selected);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 16_000) throw new Error('Select a regular uploader JSON file smaller than 16 KB.');
    const result = memoryConnections().importUploaderConfig(readFileSync(selected, 'utf8'));
    log('kokomemory-config-imported', undefined, { bookingId: result.bookingId ?? '', shareId: result.shareId ?? '' });
    return result;
  });
  ipcMain.handle('koko:memory-gallery-url', (event, value: unknown) => {
    trusted(event);
    if (typeof value !== 'string' || value.length > 2_000) throw new Error('Invalid gallery URL.');
    return memoryConnections().setActiveGalleryUrl(value);
  });
  ipcMain.handle('koko:memory-clear', event => { trusted(event); return memoryConnections().clearActive(); });
  ipcMain.handle('koko:memory-session-status', (event, sessionId: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string') throw new Error('Invalid capture session ID.');
    const status = memoryConnections().getStatus();
    return memoryQueue().statusForSession(sessionId, status.connectionId);
  });
  ipcMain.handle('koko:memory-sync-session', async (event, sessionId: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string') throw new Error('Invalid capture session ID.');
    const sessionRecord = captureSessions().get(sessionId);
    if (!sessionRecord || sessionRecord.status !== 'confirmed') throw new Error('Confirm this capture session before uploading it to KOKOMEMORY.');
    const connection = memoryConnections().getActive();
    if (!connection) throw new Error('Import the uploader configuration for the intended booking first.');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Choose a photo storage folder before uploading.');
    const photoIds = sessionRecord.compositionPhotoId ? [sessionRecord.compositionPhotoId] : sessionRecord.photoIds;
    const jobs = memoryQueue();
    jobs.enqueueSession(sessionRecord, photoIds, { connectionId: connection.id, bookingId: connection.bookingId, shareId: connection.shareId });
    await drainKokoMemoryQueue(sessionId);
    return jobs.statusForSession(sessionId, connection.id);
  });
  ipcMain.handle('koko:photo-cloud-sync', async (event, sessionId: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) throw new Error('Invalid capture session ID');
    const session = captureSessions().get(sessionId);
    if (!session) throw new Error('Capture session not found');
    const accountRoot = configuredPhotoRoot();
    if (!accountRoot) throw new Error('Choose a photo storage folder before uploading photos');
    // Account cloud first: photos go to the customer's account and the guest gets a link to only this session.
    const accountShare = await syncSessionToStudioCloud(session.id);
    if (accountShare !== undefined) {
      const accountPhotoIds = [...session.photoIds, ...(session.compositionPhotoId ? [session.compositionPhotoId] : []), ...(session.editedPhotoIds ?? [])];
      const uploadedNow = accountPhotoIds.filter(id => studioCloud().isUploaded(id)).length;
      const videoCount = (session.videoIds ?? []).length;
      if (!event.sender.isDestroyed()) event.sender.send('koko:photo-cloud-progress', { sessionId: session.id, completed: accountPhotoIds.length + videoCount, total: accountPhotoIds.length + videoCount, uploadedCount: uploadedNow });
      // Videos are not stored in the account yet, so they count as not uploaded instead of pretending to be done.
      const fallbackShare = accountShare?.url ? null : localGalleryShare(session.id);
      return { shareUrl: accountShare?.url ?? fallbackShare, boothHosted: Boolean(fallbackShare) || undefined, uploadedCount: fallbackShare ? accountPhotoIds.length : uploadedNow, mediaCount: accountPhotoIds.length + videoCount, photoCount: accountPhotoIds.length, videoCount };
    }
    // The Free plan has no cloud albums. Say so instead of attempting an upload that is bound to be rejected.
    const cloudLicense = await licenses().getStatus().catch(() => null);
    if (cloudLicense && !cloudLicense.features.includes('cloud_sync')) {
      const localShare = localGalleryShare(session.id);
      if (localShare) {
        const localCount = galleryItemIds(session).length;
        return { shareUrl: localShare, boothHosted: true, uploadedCount: localCount, mediaCount: localCount + (session.videoIds ?? []).length - galleryGifIds(session).length, photoCount: session.photoIds.length, videoCount: (session.videoIds ?? []).length };
      }
      return { shareUrl: null, uploadedCount: 0, mediaCount: 0, photoCount: session.photoIds.length, videoCount: (session.videoIds ?? []).length, cloudAvailable: false };
    }
    let shareUrl = photoCloud().getShareUrl(session.id);
    if (!shareUrl) {
      const eventName = session.eventId ? events().get(session.eventId)?.name : null;
      shareUrl = await photoCloud().createForSession(session.id, eventName || `Photo session ${new Date(session.createdAt).toLocaleString('en-GB')}`);
    }
    const root = accountRoot;
    const videoIds = session.videoIds ?? [];
    const photoIds = [...session.photoIds, ...(session.compositionPhotoId ? [session.compositionPhotoId] : []), ...(session.editedPhotoIds ?? [])];
    const mediaCount = photoIds.length + videoIds.length;
    let completed = 0;
    const sendProgress = () => {
      if (!event.sender.isDestroyed()) event.sender.send('koko:photo-cloud-progress', {
        sessionId: session.id, completed, total: mediaCount,
        uploadedCount: photoCloud().getUploadedPhotoIds(session.id).filter(id => photoIds.includes(id)).length
          + photoCloud().getUploadedVideoIds(session.id).filter(id => videoIds.includes(id)).length
      });
    };
    sendProgress();
    for (const photoId of photoIds) {
      try {
        const photo = getPhotoStore(root).readPhoto(photoId);
        await photoCloud().uploadForSession(session.id, photoId, photo.bytes);
      } catch (error) { log('photo-cloud-retry-failed', error, { sessionId: session.id, photoId }); }
      completed++;
      sendProgress();
    }
    for (const videoId of videoIds) {
      try { const clip = getVideoStore(root).read(videoId); if (clip.video.mimeType === 'video/webm') await photoCloud().uploadVideoForSession(session.id, videoId, clip.bytes); }
      catch (error) { log('video-cloud-retry-failed', error, { sessionId: session.id, videoId }); }
      completed++;
      sendProgress();
    }
    const uploadedPhotos = photoCloud().getUploadedPhotoIds(session.id).filter(id => photoIds.includes(id));
    const uploadedVideos = photoCloud().getUploadedVideoIds(session.id).filter(id => videoIds.includes(id));
    return { shareUrl, uploadedCount: uploadedPhotos.length + uploadedVideos.length, mediaCount: photoIds.length + videoIds.length, photoCount: photoIds.length, videoCount: videoIds.length };
  });
  ipcMain.handle('koko:photo-cloud-link', (event, sessionId: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) throw new Error('Invalid capture session ID');
    if (!captureSessions().get(sessionId)) return null;
    const accountShare = studioCloud().getShare(sessionId);
    if (accountShare) return accountShare.revoked ? null : accountShare.url;
    return photoCloud().getShareUrl(sessionId);
  });
  ipcMain.handle('koko:photo-cloud-status', (event, sessionId: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) throw new Error('Invalid capture session ID');
    if (!captureSessions().get(sessionId)) return { shareUrl: null, revoked: false };
    const accountShare = studioCloud().getShare(sessionId);
    if (accountShare) return { shareUrl: accountShare.revoked ? null : accountShare.url, revoked: accountShare.revoked, expiresAt: accountShare.expiresAt, shortCode: accountShare.revoked ? null : accountShare.shortCode ?? null, eventUrl: accountShare.revoked ? null : accountShare.eventUrl ?? null };
    return photoCloud().getShareStatus(sessionId);
  });
  ipcMain.handle('koko:photo-cloud-revoke', async (event, sessionId: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) throw new Error('Invalid capture session ID');
    if (!captureSessions().get(sessionId)) throw new Error('Capture session not found');
    if (studioCloud().getShare(sessionId)) return studioCloud().revokeShare(sessionId);
    return photoCloud().revokeShareForSession(sessionId);
  });
  ipcMain.handle('koko:choose-photo-storage', async event => {
    trusted(event);
    if (!mainWindow) throw new Error('Window is unavailable');
    const choice = await dialog.showOpenDialog(mainWindow, { title: 'Choose photo storage folder', properties: ['openDirectory', 'createDirectory'] });
    if (choice.canceled || !choice.filePaths[0]) return photoStorageStatus();
    const root = validateStorageRoot(choice.filePaths[0]);
    const cameraConfig = readCameraFolderConfig();
    if (cameraConfig.enabled && cameraConfig.folderPath && existsSync(cameraConfig.folderPath)
      && pathsOverlap(realpathSync(cameraConfig.folderPath), realpathSync(root))) {
      throw new Error('Stop camera folder monitoring before selecting an overlapping photo storage folder.');
    }
    getPhotoStore(root).configure();
    mkdirSync(dataDir(), { recursive: true });
    const temporaryFile = photoStorageConfigFile() + '.' + randomUUID() + '.tmp';
    writeFileSync(temporaryFile, JSON.stringify({ version: 1, root }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    renameSync(temporaryFile, photoStorageConfigFile());
    log('photo-storage-selected');
    return photoStorageStatus();
  });
  ipcMain.handle('koko:save-photo', async (event, value: unknown, authorizationId: unknown) => {
    trusted(event);
    if (typeof authorizationId !== 'string') throw new Error('Capture authorization required');
    const grant = captureAuthorizations.claim(authorizationId);
    const { eventId, sessionId } = grant;
    try {
    if (eventId && !events().get(eventId)) throw new Error('The selected event no longer exists. Start a new session.');
    if (!(value instanceof Uint8Array) || value.byteLength < 4 || value.byteLength > 40 * 1024 * 1024) throw new Error('Invalid photo size');
    const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) throw new Error('Only complete JPEG photos can be saved');
    const { width, height } = jpegDimensions(bytes);
    const image = nativeImage.createFromBuffer(bytes);
    const decodedSize = image.getSize();
    if (image.isEmpty() || decodedSize.width !== width || decodedSize.height !== height) throw new Error('Invalid JPEG image');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Choose a photo storage folder first');
    let photo: ReturnType<PhotoStore['saveJpeg']> extends Promise<infer T> ? T : never;
    try { photo = await getPhotoStore(root).saveJpeg(bytes, width, height, eventId); }
    catch (error) {
      log('photo-save-failed', error);
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code) : '';
      if (code === 'ENOSPC' || code === 'EDQUOT') throw new Error('Not enough free space to save this photo. Free space or choose another folder.');
      if (code === 'EACCES' || code === 'EROFS') throw new Error('Photo storage is not writable. Check folder permissions or choose another folder.');
      throw error;
    }
    captureSessions().addPhoto(sessionId, photo.id);
    const cloudUploaded = photoCloud().getUploadedPhotoIds(sessionId).includes(photo.id);
    void uploadCaptureSessionToCloud(sessionId).catch(error => log('photo-cloud-upload-failed', error, { photoId: photo.id, sessionId }));
    void uploadCaptureSessionToStudioCloud(sessionId).catch(error => log('studio-cloud-upload-failed', error, { sessionId }));
    log('photo-saved', undefined, { byteLength: photo.byteLength, width, height });
    captureAuthorizations.complete(authorizationId);
    return { id: photo.id, width, height, byteLength: photo.byteLength, sha256: photo.sha256, savedAt: photo.savedAt, cloudUploaded, ...(photo.eventId ? { eventId: photo.eventId } : {}) };
    } finally {
      captureAuthorizations.release(authorizationId);
    }
  });
  ipcMain.handle('koko:save-composition', async (event, value: unknown, sessionIdValue: unknown) => {
    trusted(event);
    if (typeof sessionIdValue !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionIdValue)) throw new Error('Invalid capture session ID');
    if (!(value instanceof Uint8Array) || value.byteLength < 4 || value.byteLength > 40 * 1024 * 1024) throw new Error('Invalid composed photo size');
    const session = captureSessions().get(sessionIdValue);
    if (!session || session.status !== 'review' || !session.template || session.photoIds.length !== session.template.count) throw new Error('Capture session is not ready for a composed photo');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Choose a photo storage folder first');
    if (session.compositionPhotoId) return getPhotoStore(root).readPhoto(session.compositionPhotoId).photo;
    const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) throw new Error('Only complete JPEG compositions can be saved');
    const { width, height } = jpegDimensions(bytes);
    const image = nativeImage.createFromBuffer(bytes);
    const decodedSize = image.getSize();
    if (image.isEmpty() || decodedSize.width !== width || decodedSize.height !== height) throw new Error('Invalid composed JPEG image');
    const photo = await getPhotoStore(root).saveJpeg(bytes, width, height, session.eventId);
    captureSessions().attachComposition(session.id, photo.id);
    return { id: photo.id, width: photo.width, height: photo.height, byteLength: photo.byteLength, sha256: photo.sha256, savedAt: photo.savedAt,
      ...(photo.eventId ? { eventId: photo.eventId } : {}) };
  });
  // The owner's .cube looks: one JSON file in the app data folder (written atomically, included in booth backups).
  const lutFile = () => path.join(dataDir(), 'luts.json');
  const readLuts = () => (existsSync(lutFile()) ? parseLutFile(readFileSync(lutFile(), 'utf8')) : []);
  const writeLuts = (luts: StoredLut[]) => {
    mkdirSync(dataDir(), { recursive: true });
    const temporary = `${lutFile()}.tmp`;
    writeFileSync(temporary, JSON.stringify({ version: 1, luts }), { encoding: 'utf8', mode: 0o600 });
    renameSync(temporary, lutFile());
  };
  ipcMain.handle('koko:luts-list', event => { trusted(event); return readLuts(); });
  ipcMain.handle('koko:lut-save', (event, value: unknown) => {
    trusted(event);
    const lut = validateStoredLut(value);
    const luts = readLuts().filter(item => item.id !== lut.id);
    if (luts.length >= MAX_STORED_LUTS) throw new Error(`Up to ${MAX_STORED_LUTS} LUTs; remove one first.`);
    writeLuts([...luts, lut]);
  });
  ipcMain.handle('koko:lut-remove', (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string') throw new Error('Invalid LUT id');
    writeLuts(readLuts().filter(item => item.id !== id));
  });
  ipcMain.handle('koko:round-prints', (event, sessionId: unknown, copies: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId) || !Number.isSafeInteger(copies)) throw new Error('Invalid print report');
    const counted = studioCloud().addPrints(sessionId, copies as number);
    if (counted && net.isOnline()) void studioCloud().flushPrints().catch(() => undefined);
    return counted;
  });
  /** Video guestbook: messages go into the photo folder under Guestbook/<event>/. */
  const guestbook = () => { const root = configuredPhotoRoot(); if (!root) throw new Error('Photo storage folder is not configured'); return new GuestbookStore(validateStorageRoot(root)); };
  const guestbookEvent = (eventId: unknown) => { if (eventId === null) return null; if (typeof eventId !== 'string') throw new Error('Invalid event'); const item = events().get(eventId); return item ? { id: item.id, name: item.name, date: item.date } : null; };
  ipcMain.handle('koko:guestbook-save', (event, eventId: unknown, bytes: unknown) => {
    trusted(event);
    if (!(bytes instanceof Uint8Array)) throw new Error('Invalid video message');
    const saved = guestbook().save(guestbookEvent(eventId), bytes);
    log('guestbook-saved', undefined, { bytes: bytes.byteLength });
    return saved;
  });
  ipcMain.handle('koko:guestbook-count', (event, eventId: unknown) => { trusted(event); return configuredPhotoRoot() ? guestbook().count(guestbookEvent(eventId)) : 0; });
  ipcMain.handle('koko:guestbook-open', async (event, eventId: unknown) => {
    trusted(event);
    const folder = guestbook().folder(guestbookEvent(eventId));
    mkdirSync(folder, { recursive: true });
    if (await shell.openPath(folder)) throw new Error('Could not open the guestbook folder');
    return true;
  });
  ipcMain.handle('koko:voice-clip-save', (event, bytes: unknown) => {
    trusted(event);
    if (!(bytes instanceof Uint8Array)) throw new Error('Invalid voice clip');
    return voiceClips().save(bytes);
  });
  ipcMain.handle('koko:voice-clip-read', (event, id: unknown) => { trusted(event); if (typeof id !== 'string') throw new Error('Invalid voice clip'); return voiceClips().read(id); });
  ipcMain.handle('koko:remote-status', (event, status: unknown) => {
    trusted(event);
    const next = parseRendererStatus(status);
    const changed = next.guestMode !== rendererRemoteStatus.guestMode || next.paused !== rendererRemoteStatus.paused;
    rendererRemoteStatus = next;
    // Pause / resume show on the phone straight away instead of at the next 20 s report.
    if (changed) void sendBoothHeartbeat();
  });
  ipcMain.handle('koko:guest-email', (event, sessionId: unknown, email: unknown, lang: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) throw new Error('Invalid capture session ID');
    const result = studioCloud().queueEmail(sessionId, email, lang === 'en' ? 'en' : 'th');
    if (result === 'queued') { log('guest-email-queued', undefined, { sessionId }); if (net.isOnline()) void flushGuestEmails(); }
    return result;
  });
  ipcMain.handle('koko:session-guest-answers', (event, sessionId: unknown, answers: unknown) => {
    trusted(event);
    if (typeof sessionId !== 'string') throw new Error('Invalid capture session ID');
    const saved = captureSessions().setGuestAnswers(sessionId, answers as never).guestAnswers;
    // Rounds with a cloud link also send the answers to the account (event report); the signature picture stays here.
    if (saved && studioCloud().setAnswers(sessionId, { accepted: saved.accepted, agreement: saved.agreement ?? '', fields: saved.fields, signed: Boolean(saved.signature), at: saved.at }) && net.isOnline()) {
      void studioCloud().flushAnswers().catch(() => undefined);
    }
    return true;
  });
  // Edited copy of a library photo (after the event). The original is kept; the copy joins the photo's round, if any.
  ipcMain.handle('koko:save-edited-photo', async (event, sourceValue: unknown, value: unknown) => {
    trusted(event);
    if (typeof sourceValue !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sourceValue)) throw new Error('Invalid photo ID');
    if (!(value instanceof Uint8Array) || value.byteLength < 4 || value.byteLength > 40 * 1024 * 1024) throw new Error('Invalid edited photo size');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Choose a photo storage folder first');
    const source = getPhotoStore(root).readPhoto(sourceValue).photo;
    const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) throw new Error('Only complete JPEG photos can be saved');
    const { width, height } = jpegDimensions(bytes);
    const image = nativeImage.createFromBuffer(bytes);
    const decodedSize = image.getSize();
    if (image.isEmpty() || decodedSize.width !== width || decodedSize.height !== height) throw new Error('Invalid edited JPEG image');
    const photo = await getPhotoStore(root).saveJpeg(bytes, width, height, source.eventId ?? null);
    const session = captureSessions().findByPhoto(sourceValue);
    let sessionId: string | null = null;
    if (session && (session.status === 'review' || session.status === 'confirmed')) { captureSessions().addEditedPhoto(session.id, photo.id); sessionId = session.id; }
    log('photo-edited', undefined, { sourceId: sourceValue, id: photo.id, sessionId: sessionId ?? '' });
    return { photo: { id: photo.id, width: photo.width, height: photo.height, byteLength: photo.byteLength, sha256: photo.sha256, savedAt: photo.savedAt, ...(photo.eventId ? { eventId: photo.eventId } : {}) }, sessionId };
  });
  ipcMain.handle('koko:save-video', async (event, value: unknown, width: unknown, height: unknown, durationMs: unknown, authorizationId: unknown) => {
    trusted(event);
    await licenses().assertFeature('capture');
    if (typeof authorizationId !== 'string') throw new Error('Capture authorization required');
    const grant = captureAuthorizations.claim(authorizationId);
    const { eventId, sessionId } = grant;
    try {
      if (eventId && !events().get(eventId)) throw new Error('The selected event no longer exists. Start a new session.');
      const webm = value instanceof Uint8Array && value[0] === 0x1a && value[1] === 0x45 && value[2] === 0xdf && value[3] === 0xa3;
      if (!(value instanceof Uint8Array) || value.byteLength < 4 || value.byteLength > 100 * 1024 * 1024 || !(webm || isGif(value))) throw new Error('Invalid WebM or GIF clip');
      const root = configuredPhotoRoot();
      if (!root) throw new Error('Choose a photo storage folder first');
      const video = await getVideoStore(root).saveClip(value, width as number, height as number, durationMs as number, eventId);
      captureSessions().addVideo(sessionId, video.id);
      const cloudUploaded = photoCloud().getUploadedVideoIds(sessionId).includes(video.id);
      void uploadCaptureSessionToCloud(sessionId).catch(error => log('video-cloud-upload-failed', error, { videoId: video.id, sessionId }));
      void uploadCaptureSessionToStudioCloud(sessionId).catch(error => log('studio-cloud-upload-failed', error, { sessionId }));
      log('video-saved', undefined, { byteLength: video.byteLength, width: video.width, height: video.height, durationMs: video.durationMs });
      captureAuthorizations.complete(authorizationId);
      return { id: video.id, width: video.width, height: video.height, byteLength: video.byteLength, durationMs: video.durationMs,
        sha256: video.sha256, savedAt: video.savedAt, cloudUploaded, ...(video.eventId ? { eventId: video.eventId } : {}) };
    } catch (error) {
      log('video-save-failed', error);
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code) : '';
      if (code === 'ENOSPC' || code === 'EDQUOT') throw new Error('Not enough free space to save this video. Free space or choose another folder.');
      if (code === 'EACCES' || code === 'EROFS') throw new Error('Video storage is not writable. Check folder permissions or choose another folder.');
      throw error;
    } finally { captureAuthorizations.release(authorizationId); }
  });
  ipcMain.handle('koko:read-video', (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string') throw new Error('Invalid video ID');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Video storage is not configured');
    const result = getVideoStore(root).read(id);
    return { video: result.video, webmBytes: result.bytes };
  });
  ipcMain.handle('koko:export-video', async (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string' || !mainWindow) throw new Error('Invalid video request');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Video storage is not configured');
    const result = getVideoStore(root).read(id);
    const gif = result.video.mimeType === 'image/gif';
    const choice = await dialog.showSaveDialog(mainWindow, { title: gif ? 'Export GIF' : 'Export video', defaultPath: result.video.fileName,
      buttonLabel: gif ? 'Export GIF' : 'Export video', filters: [gif ? { name: 'Animated GIF', extensions: ['gif'] } : { name: 'WebM video', extensions: ['webm'] }] });
    if (choice.canceled || !choice.filePath) return false;
    const temporaryPath = `${choice.filePath}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporaryPath, result.bytes, { flag: 'wx', mode: 0o600 });
      renameSync(temporaryPath, choice.filePath);
      log('video-exported', undefined, { byteLength: result.video.byteLength, durationMs: result.video.durationMs });
      return true;
    } catch (error) {
      try { unlinkSync(temporaryPath); } catch { /* Preserve the original export error. */ }
      log('video-export-failed', error);
      throw new Error('Could not export this video');
    }
  });
  ipcMain.handle('koko:list-photos', (event, offset: unknown, limit: unknown, eventId: unknown) => {
    trusted(event);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(limit)) throw new Error('Invalid photo page');
    if (eventId !== undefined && eventId !== null && (typeof eventId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId))) throw new Error('Invalid event ID');
    const root = configuredPhotoRoot();
    if (!root) return [];
    return getPhotoStore(root).listPhotos(offset as number, limit as number, eventId as string | null | undefined);
  });
  ipcMain.handle('koko:read-photo', (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string') throw new Error('Invalid photo ID');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const result = getPhotoStore(root).readPhoto(id);
    const image = nativeImage.createFromBuffer(Buffer.from(result.bytes));
    const size = image.getSize();
    if (image.isEmpty() || size.width !== result.photo.width || size.height !== result.photo.height) throw new Error('Photo image is invalid');
    return { photo: result.photo, jpegBytes: result.bytes };
  });
  ipcMain.handle('koko:export-photo', async (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string' || !mainWindow) throw new Error('Invalid photo request');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const result = getPhotoStore(root).readPhoto(id);
    const choice = await dialog.showSaveDialog(mainWindow, {
      title: 'Export photo', defaultPath: result.photo.fileName,
      buttonLabel: 'Export photo', filters: [{ name: 'JPEG image', extensions: ['jpg', 'jpeg'] }]
    });
    if (choice.canceled || !choice.filePath) return false;
    const temporaryPath = `${choice.filePath}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporaryPath, result.bytes, { flag: 'wx', mode: 0o600 });
      renameSync(temporaryPath, choice.filePath);
      log('photo-exported', undefined, { byteLength: result.photo.byteLength });
      return true;
    } catch (error) {
      try { unlinkSync(temporaryPath); } catch { /* Preserve the original export error. */ }
      log('photo-export-failed', error);
      throw new Error('Could not export this photo');
    }
  });
  ipcMain.handle('koko:delete-photo', async (event, id: unknown) => {
    trusted(event);
    if (typeof id !== 'string' || !mainWindow) throw new Error('Invalid photo request');
    const root = configuredPhotoRoot();
    if (!root) throw new Error('Photo storage is not configured');
    const store = getPhotoStore(root);
    const { photo } = store.readPhoto(id);
    const thai = readSettings().language === 'th';
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: thai ? 'ย้ายภาพไปถังขยะ?' : 'Move photo to Trash?',
      message: thai ? 'ภาพนี้จะถูกย้ายไปยังถังขยะของระบบ' : 'This photo will be moved to the system Trash.',
      detail: thai ? `${photo.width} × ${photo.height} · ${new Date(photo.savedAt).toLocaleString('th-TH')}` : `${photo.width} × ${photo.height} · ${photo.savedAt}`,
      buttons: thai ? ['ยกเลิก', 'ย้ายไปถังขยะ'] : ['Cancel', 'Move to Trash'],
      defaultId: 0, cancelId: 0, noLink: true
    });
    if (confirmation.response !== 1) return false;
    // Revalidate the managed record and its path after the native dialog returns.
    const verified = store.readPhoto(id);
    if (verified.photo.fileName !== photo.fileName) throw new Error('Photo changed while waiting for confirmation');
    const removed = await store.movePhotoToTrash(id, photoPath => shell.trashItem(photoPath));
    if (removed) log('photo-moved-to-trash', undefined, { id });
    return removed;
  });
  guestModeActive = readGuestModeActive();
  createWindow();
  cameraFolderConfig = readCameraFolderConfig();
  if (cameraFolderConfig.enabled && cameraFolderConfig.folderPath) {
    try { startCameraFolderWatcher(cameraFolderConfig.folderPath); }
    catch (error) { cameraFolderRestoreError = error instanceof Error ? error.message : 'Could not restore the camera folder'; log('camera-folder-restore-failed', error); writeCameraFolderConfig(cameraFolderConfig.folderPath, false); }
  }
  if (readGalleryConfig().enabled && configuredPhotoRoot()) startGuestGallery().catch(error => log('guest-gallery-start-failed', error));
  if (readCameraUsbEnabled()) {
    try { startCameraUsb(); }
    catch (error) { log('camera-usb-restore-failed', error); writeCameraUsbEnabled(false); }
  }
  setTimeout(recoverPendingPhotoCloudUploads, 2000);
  setTimeout(() => { try { memoryQueue(); void drainKokoMemoryQueue(); } catch (error) { log('kokomemory-queue-restore-failed', error); } }, 2500);
  setInterval(() => { void recoverStudioCloudPending(); }, 60_000);
  // Every 20 s, or every 3 s while the owner watches from their phone (the server decides).
  const boothRemoteLoop = () => { void sendBoothHeartbeat().finally(() => setTimeout(boothRemoteLoop, boothRemote.nextInMs)); };
  setTimeout(boothRemoteLoop, 5000);
  setInterval(() => { void drainKokoMemoryQueue().catch(error => log('kokomemory-queue-drain-failed', error)); }, 15_000);
});
app.on('before-quit', () => { cameraFolderWatcher?.stop(); stopCameraUsb(); void phoneCamera.stop(); void ftpReceiver.stop(); void tabletFrameServer.stop(); void guestGallery.stop(); });
app.on('window-all-closed', () => app.quit());
process.on('uncaughtException', error => { lastError = 'An application error occurred'; log('uncaught-exception', error); });
process.on('unhandledRejection', reason => { log('unhandled-rejection', reason); });
