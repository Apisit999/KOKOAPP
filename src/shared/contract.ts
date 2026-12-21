import type { AccountLinkPollResult, AccountLinkStart, LicenseSnapshot, Plan } from './license-contract';
import type { UpdateStatus } from './update-contract';
import type { TemplateCount, TemplateSizeId } from './template-size';
import type { ReceiptSettings } from './receipt-settings';
export type { ReceiptSettings, ReceiptPrinterConfig, PrinterStatus } from './receipt-settings';
import type { PrinterStatus } from './receipt-settings';
/** A caption drawn by the app (so Thai prints on any model): 1 bit per dot, width a multiple of 8. */
export type ReceiptCaptionImage = { width: number; height: number; data: Uint8Array };

export type Language = 'th' | 'en';
export type Settings = { language: Language; highContrast: boolean; fullscreen: boolean };
export type AppStatus = { version: string; settings: Settings; lastError: string | null; guestExitPinConfigured: boolean; guestModeActive: boolean };
export type GuestDisplayPayload = { language: Language; eventName: string; status: 'ready' | 'connecting' | 'disconnected' | 'countdown' | 'capturing' | 'review'; mediaMode: 'photo' | 'video'; countdown: number | null; resultCount: number; previewDataUrl: string; qrDataUrl: string; message: string };
export type PhotoCloudProgress = { sessionId: string; completed: number; total: number; uploadedCount: number };
export type GalleryConfig = { enabled: boolean; port: number; publicBaseUrl: string | null; ttlDays: number };
export type GalleryInfo = { config: GalleryConfig; server: { enabled: boolean; port: number | null; lastError: string | null; servedPhotos: number; servedPages: number }; lanUrl: string | null };
export type GalleryCheck = { ok: boolean; status?: number; reason?: string };
export type TabletFrameChoice = { id: string; name: string; count: number; title: string; background: string; frame: string; video: boolean; preview?: string };
export type TabletFrameStatus = { enabled: boolean; url: string | null; chosenCount: number; lastError: string | null };
export type FtpReceiverStatus = { enabled: boolean; port: number | null; user: string; password: string; host: string | null; receivedCount: number; lastError: string | null };
export type PhoneCameraStatus = { enabled: boolean; url: string | null; receivedCount: number; lastError: string | null };
export type CameraUsbStatus = { enabled: boolean; camera: string | null; state: 'off' | 'searching' | 'ready' | 'busy' | 'error' | 'missing'; importedCount: number; lastError: string | null };
export type CameraFolderWatchStatus = { enabled: boolean; folderPath: string | null; importedCount: number; lastError: string | null };
export type CameraFolderPhotoImport = { fileName: string; photo: PhotoRecord };
export type KokoMemoryStatus = { configured: boolean; bookingId: string | null; shareId: string | null; apiOrigin: string | null; galleryUrl: string | null; connectionId: string | null };
export type KokoMemorySessionStatus = { state: 'idle' | 'pending' | 'uploading' | 'uploaded' | 'needs-attention'; total: number; uploadedCount: number; lastError: string | null };
export type PrintOptionsSnapshot = { printerName: string; paper: 'A4' | 'A5' | 'Letter' | '4x6'; landscape: boolean; copies: number };
export type PrintJobRecord = { id: string; fileName: string; status: 'pending' | 'printing' | 'submitted' | 'simulated' | 'failed' | 'cancelled'; options: PrintOptionsSnapshot; error: string | null; createdAt: string; updatedAt: string };
export type PrintPrinter = { name: string; displayName: string; description: string };
export const MIN_FREE_PHOTO_STORAGE_BYTES = 256 * 1024 * 1024;
export type PhotoStorageStatus = { configured: boolean; directoryName: string | null; photoCount: number; pendingRecovery: number; needsAttention: boolean; availableBytes: number | null };
export type PhotoRecoveryIssue = { kind: 'orphan-photo' | 'incomplete-write' | 'index-temp' | 'missing-photo' | 'invalid-index' | 'storage-unavailable'; id: string | null; token?: string };
export type SavedPhoto = { id: string; width: number; height: number; byteLength: number; sha256: string; savedAt: string; eventId?: string; cloudUploaded?: boolean };
export type PhotoRecord = SavedPhoto & { fileName: string; mimeType: 'image/jpeg' };
export type FontRecord = { id: string; name: string; fileName: string; format: 'ttf' | 'otf' | 'woff' | 'woff2'; byteLength: number; addedAt: string };
export type { MosaicSettings, MosaicSize } from './mosaic';
import type { MosaicSettings, MosaicSize } from './mosaic';
import type { AiStyleId } from './ai-style';
export type SlideshowSettings = { enabled: boolean; secondsPerSlide: 4 | 6 | 10; limit: 20 | 50 | 100 };
export type SavedVideo = { id: string; width: number; height: number; byteLength: number; durationMs: number; sha256: string; savedAt: string; eventId?: string; cloudUploaded?: boolean };
export type VideoRecord = SavedVideo & { fileName: string; mimeType: 'video/webm' | 'image/gif' };
export type PhotoboothEvent = { id: string; name: string; date: string | null; notes: string; receiptMessage?: string; createdAt: string; updatedAt: string };
export type PhotoboothEventWithCount = PhotoboothEvent & { photoCount: number };
export type CaptureTextLayer = { id: string; text: string; x: number; y: number; width: number; fontSize: number; color: string; align: 'left' | 'center' | 'right'; fontId?: string };
export type CaptureImageLayer = { id: string; src: string; x: number; y: number; width: number; height: number };
export type CaptureTemplateSnapshot = { id: string; name: string; fontId?: string; size?: TemplateSizeId; count: TemplateCount; title: string; footer: string; background: string; frame: string; showDate: boolean; overlay?: string; slots?: Array<{ x: number; y: number; width: number; height: number }>; textLayers?: CaptureTextLayer[]; videoFrame?: { x: number; y: number; width: number; height: number }; videoTextLayers?: CaptureTextLayer[]; imageLayers?: CaptureImageLayer[]; videoImageLayers?: CaptureImageLayer[] };
export type CaptureSessionRecord = { id: string; eventId: string | null; template: CaptureTemplateSnapshot | null; photoIds: string[]; compositionPhotoId?: string; /** Copies edited after the round (newest last). */ editedPhotoIds?: string[]; /** The guest form filled in before the round. */ guestAnswers?: import('./guest-form').GuestAnswers; videoIds?: string[]; status: 'capturing' | 'review' | 'confirmed' | 'interrupted' | 'cancelled' | 'retaken'; createdAt: string; updatedAt: string };
/** What staff need to see during an event: internet, photos waiting for the cloud, camera folder and receipt printer setup. */
export type BoothStatus = {
  online: boolean;
  cloud: { used: boolean; waitingSessions: number; waitingPhotos: number; unregisteredLinks: number; lastUploadAt: string | null; lastError: string | null };
  cameraFolder: { enabled: boolean; importedCount: number; lastError: string | null };
  receiptPrinter: { configured: boolean };
};
export type Bridge = {
  isMacOS: boolean;
  getStatus(): Promise<AppStatus>;
  saveSettings(value: Settings): Promise<Settings>;
  verifyGuestExitPin(pin: string): Promise<boolean>;
  setGuestExitPin(currentPin: string | null, nextPin: string | null): Promise<boolean>;
  setGuestModeActive(active: boolean): Promise<boolean>;
  onOperatorAccessRequest(listener: () => void): () => void;
  setFullscreen(value: boolean): Promise<boolean>;
  /** Flip full screen on the main window and return the new state (the renderer cannot read it reliably). */
  toggleFullscreen(): Promise<boolean>;
  listDisplays(): Promise<Array<{ id: number; label: string; width: number; height: number; primary: boolean; current: boolean }>>;
  openGuestDisplay(displayId?: number): Promise<boolean>;
  closeGuestDisplay(): Promise<boolean>;
  isGuestDisplayOpen(): Promise<boolean>;
  publishGuestDisplay(payload: GuestDisplayPayload): Promise<boolean>;
  onGuestDisplayUpdate(listener: (payload: GuestDisplayPayload) => void): () => void;
  getPhotoStorageStatus(): Promise<PhotoStorageStatus>;
  inspectPhotoRecovery(): Promise<PhotoRecoveryIssue[]>;
  importRecoveredPhoto(id: string): Promise<boolean>;
  quarantineRecoveryItem(kind: 'incomplete-write' | 'index-temp', token: string): Promise<boolean>;
  rebuildPhotoIndex(): Promise<number | null>;
  choosePhotoStorage(): Promise<PhotoStorageStatus>;
  openPhotoStorage(): Promise<boolean>;
  beginCapture(photoCount?: number, template?: CaptureTemplateSnapshot | null, mediaMode?: 'photo' | 'video'): Promise<{ authorizationId: string; sessionId: string; cloudShareUrl: string | null }>;
  cancelCapture(captureAuthorization: string): Promise<boolean>;
  savePhoto(jpegBytes: Uint8Array, captureAuthorization: string): Promise<SavedPhoto>;
  saveComposition(jpegBytes: Uint8Array, sessionId: string): Promise<SavedPhoto>;
  /** Saves an edited copy of a library photo; when the photo belongs to a round the copy joins it (cloud, gallery, QR). */
  saveEditedPhoto(sourcePhotoId: string, jpegBytes: Uint8Array): Promise<{ photo: SavedPhoto; sessionId: string | null }>;
  /** Stores the guest form answers (agreement, questions, signature) with a round. */
  saveGuestAnswers(sessionId: string, answers: import('./guest-form').GuestAnswers): Promise<boolean>;
  /** Adds prints of a round to its total for the account's event report (best effort, retried when offline). */
  reportPrints(sessionId: string, copies: number): Promise<boolean>;
  /** A guest typed their address at the booth: the round's link is emailed once its photos are in the cloud (queued while offline). */
  /** What the screen shows, for the owner's phone (account page "My booths"). */
  reportRemoteStatus(status: { guestMode: boolean; paused: boolean; eventName: string; cameraReady: boolean; printsEvent: number; printsLeft: number | null }): Promise<void>;
  /** Video guestbook messages, saved under <photo folder>/Guestbook/<event>/. */
  saveGuestbookMessage(eventId: string | null, bytes: Uint8Array): Promise<{ fileName: string }>;
  countGuestbookMessages(eventId: string | null): Promise<number>;
  openGuestbookFolder(eventId: string | null): Promise<boolean>;
  /** Voice-guide lines the owner recorded or imported (stored on this computer; the id goes into the event's voice settings). */
  saveVoiceClip(bytes: Uint8Array): Promise<{ id: string; mime: string }>;
  readVoiceClip(id: string): Promise<{ bytes: Uint8Array; mime: string }>;
  /** Pause / resume sent from the owner's phone. */
  onRemoteCommand(listener: (kind: 'pause' | 'resume') => void): () => void;
  queueGuestEmail(sessionId: string, email: string, lang: 'th' | 'en'): Promise<'queued' | 'duplicate' | 'full' | 'no_link' | 'invalid'>;
  /** The owner's .cube looks (kept in the app data folder). */
  listLuts(): Promise<import('./lut-file').StoredLut[]>;
  saveLut(lut: import('./lut-file').StoredLut): Promise<void>;
  removeLut(id: string): Promise<void>;
  saveVideo(webmBytes: Uint8Array, width: number, height: number, durationMs: number, captureAuthorization: string): Promise<SavedVideo>;
  readVideo(id: string): Promise<{ video: VideoRecord; webmBytes: Uint8Array }>;
  exportVideo(id: string): Promise<boolean>;
  listCaptureSessions(limit?: number, offset?: number): Promise<CaptureSessionRecord[]>;
  completeCaptureSession(sessionId: string, status: 'review' | 'confirmed' | 'cancelled' | 'retaken'): Promise<CaptureSessionRecord | null>;
  syncPhotoCloudSession(sessionId: string): Promise<{ shareUrl: string | null; uploadedCount: number; mediaCount: number; photoCount: number; videoCount: number; cloudAvailable?: boolean; boothHosted?: boolean }>;
  onPhotoCloudProgress(listener: (progress: PhotoCloudProgress) => void): () => void;
  externalRoundStart(captureAuthorization: string): Promise<boolean>;
  externalRoundStop(): Promise<boolean>;
  /** Takes a picture on the real camera through digiCamControl on this computer. */
  remoteShutter(baseUrl: string): Promise<{ ok: true } | { ok: false; code: 'invalid_url' | 'not_running' | 'timeout' | 'refused' }>;
  onExternalRoundPhoto(listener: (photo: SavedPhoto) => void): () => void;
  getGalleryStatus(): Promise<GalleryInfo>;
  configureGallery(settings: { enabled: boolean; publicBaseUrl?: string | null; ttlDays?: number }): Promise<GalleryInfo>;
  checkGalleryPublicAddress(): Promise<GalleryCheck>;
  publishTabletFrames(frames: TabletFrameChoice[], activeId: string | null): Promise<void>;
  getTabletFrameStatus(): Promise<TabletFrameStatus>;
  startTabletFrames(): Promise<TabletFrameStatus>;
  stopTabletFrames(): Promise<TabletFrameStatus>;
  onTabletFrameChosen(listener: (id: string) => void): () => void;
  getFtpReceiverStatus(): Promise<FtpReceiverStatus>;
  startFtpReceiver(): Promise<FtpReceiverStatus>;
  stopFtpReceiver(): Promise<FtpReceiverStatus>;
  getPhoneCameraStatus(): Promise<PhoneCameraStatus>;
  startPhoneCamera(): Promise<PhoneCameraStatus>;
  stopPhoneCamera(): Promise<PhoneCameraStatus>;
  getCameraUsbStatus(): Promise<CameraUsbStatus>;
  startCameraUsb(): Promise<CameraUsbStatus>;
  stopCameraUsb(): Promise<CameraUsbStatus>;
  getCameraFolderWatchStatus(): Promise<CameraFolderWatchStatus>;
  startCameraFolderWatch(): Promise<CameraFolderWatchStatus>;
  stopCameraFolderWatch(): Promise<CameraFolderWatchStatus>;
  onCameraFolderPhotoImport(listener: (result: CameraFolderPhotoImport) => void): () => void;
  getKokoMemoryStatus(): Promise<KokoMemoryStatus>;
  importKokoMemoryConfig(): Promise<KokoMemoryStatus>;
  setKokoMemoryGalleryUrl(value: string): Promise<KokoMemoryStatus>;
  clearKokoMemoryConnection(): Promise<KokoMemoryStatus>;
  syncKokoMemorySession(sessionId: string): Promise<KokoMemorySessionStatus>;
  getKokoMemorySessionStatus(sessionId: string): Promise<KokoMemorySessionStatus>;
  listPrintPrinters(): Promise<PrintPrinter[]>;
  listPrintJobs(): Promise<PrintJobRecord[]>;
  submitPrintImage(pngBytes: Uint8Array, options: PrintOptionsSnapshot): Promise<PrintJobRecord>;
  cancelPrintJob(jobId: string): Promise<PrintJobRecord | null>;
  retryPrintJob(jobId: string): Promise<PrintJobRecord | null>;
  getPhotoCloudShareUrl(sessionId: string): Promise<string | null>;
  getPhotoCloudShareStatus(sessionId: string): Promise<{ shareUrl: string | null; revoked: boolean; expiresAt: string | null; shortCode?: string | null; eventUrl?: string | null }>;
  revokePhotoCloudShare(sessionId: string): Promise<boolean>;
  listPhotos(offset?: number, limit?: number, eventId?: string | null): Promise<PhotoRecord[]>;
  readPhoto(id: string): Promise<{ photo: PhotoRecord; jpegBytes: Uint8Array }>;
  exportPhoto(id: string): Promise<boolean>;
  deletePhoto(id: string): Promise<boolean>;
  getLicenseStatus(): Promise<LicenseSnapshot>;
  getLicensePlans(): Promise<Plan[]>;
  checkForUpdates(): Promise<UpdateStatus>;
  getUpdateStatus(): Promise<UpdateStatus>;
  openUpdateDownload(): Promise<boolean>;
  reportProblem(description: string): Promise<{ body: string; opened: boolean }>;
  activateLicense(licenseKey: string): Promise<LicenseSnapshot>;
  claimFreeLicense(): Promise<LicenseSnapshot>;
  beginLicenseAccountLink(): Promise<AccountLinkStart>;
  pollLicenseAccountLink(): Promise<AccountLinkPollResult>;
  cancelLicenseAccountLink(): Promise<boolean>;
  deactivateLicense(): Promise<boolean>;
  listEvents(): Promise<{ events: PhotoboothEventWithCount[]; activeEventId: string | null }>;
  createEvent(value: { name: string; date: string | null; notes: string; receiptMessage?: string }): Promise<PhotoboothEvent>;
  updateEvent(id: string, value: { name: string; date: string | null; notes: string; receiptMessage?: string }): Promise<PhotoboothEvent>;
  deleteEvent(id: string): Promise<boolean>;
  /** Booth settings of the linked account (cached copy when offline). Never throws. */
  refreshAccountSettings(): Promise<{ settings: import('./account-settings').AccountSettings | null; source: 'server' | 'cache' | 'none' }>;
  listCloudAlbums(): Promise<{ clientEventId: string; name: string; date: string | null; photoCount: number; createdAt: string }[]>;
  useCloudAlbum(clientEventId: string): Promise<PhotoboothEvent | null>;
  setActiveEvent(id: string | null): Promise<PhotoboothEvent | null>;
  /**
   * Deletes a whole capture round after a confirmation window: cancels its guest link, moves its photos and videos to the system
   * Trash and keeps only a cancelled record. Resolves { cancelled: true } when the owner says no.
   */
  deleteCaptureRound(sessionId: string): Promise<{ cancelled: boolean; photos: number; videos: number; failed: number; done: boolean }>;
  getBoothStatus(): Promise<BoothStatus>;
  /** The black-and-white logo printed at the top of the guest receipt, or null for the plain text heading. */
  getReceiptLogo(): Promise<ReceiptCaptionImage | null>;
  /** Asks for an image file, shrinks it to fit the receipt and stores it. Resolves null when the window is cancelled. */
  importReceiptLogo(): Promise<{ image: ReceiptCaptionImage; inverted: boolean } | null>;
  clearReceiptLogo(): Promise<boolean>;
  getReceiptSettings(): Promise<ReceiptSettings>;
  saveReceiptSettings(value: ReceiptSettings): Promise<ReceiptSettings>;
  listReceiptPrinters(): Promise<{ windows: string[]; serial: string[] }>;
  /** Prints the guest receipt of a session; with no session it prints a test receipt. */
  printReceipt(sessionId: string | null, caption: ReceiptCaptionImage | null, copies?: number, footer?: ReceiptCaptionImage | null): Promise<void>;
  /** Asks the chosen receipt printer for paper, cover and offline state (full detail only for LAN printers). */
  getReceiptPrinterStatus(): Promise<PrinterStatus>;
  getSlideshowSettings(): Promise<SlideshowSettings>;
  saveSlideshowSettings(value: SlideshowSettings): Promise<SlideshowSettings>;
  getTemplatesMirror(): Promise<string>;
  saveTemplatesMirror(value: string): Promise<void>;
  getSlideshowPhotoIds(): Promise<{ settings: SlideshowSettings; ids: string[] }>;
  readSlideshowPhoto(id: string): Promise<string>;
  /** Photo mosaic wall of the open event (shared/mosaic.ts). eventId null = no event open. */
  getMosaicSettings(): Promise<MosaicSettings & { eventId: string | null }>;
  saveMosaicSettings(value: MosaicSettings): Promise<MosaicSettings & { eventId: string | null }>;
  getMosaicList(): Promise<{ enabled: boolean; size: MosaicSize; blend: number; hasTarget: boolean; updatedAt: string; ids: string[] }>;
  readMosaicTarget(): Promise<string | null>;
  /** Small copy (240 px, or 480 px with large) of a photo on the wall, as a JPEG data URL. */
  readMosaicPhoto(id: string, large?: boolean): Promise<string>;
  /** AI photo styles (shared/ai-style.ts): whether a Google Gemini key is saved on this computer (the key itself never comes back). */
  getAiKeyStatus(): Promise<{ configured: boolean; encryption: boolean }>;
  /** Saves (string) or removes (null) the key. */
  saveAiKey(value: string | null): Promise<{ configured: boolean; encryption: boolean }>;
  /** Restyles one photo; errors are 'ai_style:<code>' (AiStyleErrorCode). */
  aiStylePhoto(bytes: Uint8Array, style: AiStyleId): Promise<{ mimeType: string; bytes: Uint8Array }>;
  listFonts(): Promise<FontRecord[]>;
  importFonts(): Promise<{ added: FontRecord[]; failed: string[] }>;
  addFontBytes(fileName: string, bytes: Uint8Array): Promise<FontRecord>;
  readFont(id: string): Promise<{ record: FontRecord; bytes: Uint8Array }>;
  deleteFont(id: string): Promise<boolean>;
};
