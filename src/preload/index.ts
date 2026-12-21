import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge } from '../shared/contract';

const bridge: Bridge = {
  isMacOS: process.platform === 'darwin',
  getStatus: () => ipcRenderer.invoke('koko:status'),
  saveSettings: value => ipcRenderer.invoke('koko:settings', value),
  verifyGuestExitPin: pin => ipcRenderer.invoke('koko:guest-exit-pin-verify', pin),
  setGuestExitPin: (currentPin, nextPin) => ipcRenderer.invoke('koko:guest-exit-pin-set', currentPin, nextPin),
  setGuestModeActive: active => ipcRenderer.invoke('koko:guest-mode-active', active),
  onOperatorAccessRequest: listener => {
    const handler = () => listener();
    ipcRenderer.on('koko:operator-access-request', handler);
    return () => ipcRenderer.removeListener('koko:operator-access-request', handler);
  },
  setFullscreen: value => ipcRenderer.invoke('koko:fullscreen', value),
  toggleFullscreen: () => ipcRenderer.invoke('koko:fullscreen-toggle'),
  listDisplays: () => ipcRenderer.invoke('koko:display-list'),
  openGuestDisplay: displayId => ipcRenderer.invoke('koko:display-open', displayId),
  closeGuestDisplay: () => ipcRenderer.invoke('koko:display-close'),
  isGuestDisplayOpen: () => ipcRenderer.invoke('koko:display-open-state'),
  publishGuestDisplay: payload => ipcRenderer.invoke('koko:display-publish', payload),
  onGuestDisplayUpdate: listener => {
    const handler = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof listener>[0]) => listener(payload);
    ipcRenderer.on('koko:guest-display-update', handler);
    return () => ipcRenderer.removeListener('koko:guest-display-update', handler);
  },
  getPhotoStorageStatus: () => ipcRenderer.invoke('koko:photo-storage-status'),
  inspectPhotoRecovery: () => ipcRenderer.invoke('koko:photo-recovery-inspect'),
  importRecoveredPhoto: id => ipcRenderer.invoke('koko:photo-recovery-import', id),
  quarantineRecoveryItem: (kind, token) => ipcRenderer.invoke('koko:photo-recovery-quarantine', kind, token),
  rebuildPhotoIndex: () => ipcRenderer.invoke('koko:photo-recovery-rebuild'),
  choosePhotoStorage: () => ipcRenderer.invoke('koko:choose-photo-storage'),
  openPhotoStorage: () => ipcRenderer.invoke('koko:open-photo-storage'),
  beginCapture: (photoCount, template, mediaMode) => ipcRenderer.invoke('koko:begin-capture', photoCount ?? 1, template ?? null, mediaMode ?? 'photo'),
  cancelCapture: captureAuthorization => ipcRenderer.invoke('koko:cancel-capture', captureAuthorization),
  savePhoto: (jpegBytes, captureAuthorization) => ipcRenderer.invoke('koko:save-photo', jpegBytes, captureAuthorization),
  saveComposition: (jpegBytes, sessionId) => ipcRenderer.invoke('koko:save-composition', jpegBytes, sessionId),
  saveEditedPhoto: (sourcePhotoId, jpegBytes) => ipcRenderer.invoke('koko:save-edited-photo', sourcePhotoId, jpegBytes),
  saveGuestAnswers: (sessionId, answers) => ipcRenderer.invoke('koko:session-guest-answers', sessionId, answers),
  reportPrints: (sessionId, copies) => ipcRenderer.invoke('koko:round-prints', sessionId, copies),
  queueGuestEmail: (sessionId, email, lang) => ipcRenderer.invoke('koko:guest-email', sessionId, email, lang),
  reportRemoteStatus: status => ipcRenderer.invoke('koko:remote-status', status),
  saveVoiceClip: bytes => ipcRenderer.invoke('koko:voice-clip-save', bytes),
  saveGuestbookMessage: (eventId, bytes) => ipcRenderer.invoke('koko:guestbook-save', eventId, bytes),
  countGuestbookMessages: eventId => ipcRenderer.invoke('koko:guestbook-count', eventId),
  openGuestbookFolder: eventId => ipcRenderer.invoke('koko:guestbook-open', eventId),
  readVoiceClip: id => ipcRenderer.invoke('koko:voice-clip-read', id),
  onRemoteCommand: listener => {
    const handler = (_event: Electron.IpcRendererEvent, kind: 'pause' | 'resume') => listener(kind);
    ipcRenderer.on('koko:remote-command', handler);
    return () => ipcRenderer.removeListener('koko:remote-command', handler);
  },
  listLuts: () => ipcRenderer.invoke('koko:luts-list'),
  saveLut: lut => ipcRenderer.invoke('koko:lut-save', lut),
  removeLut: id => ipcRenderer.invoke('koko:lut-remove', id),
  saveVideo: (webmBytes, width, height, durationMs, captureAuthorization) => ipcRenderer.invoke('koko:save-video', webmBytes, width, height, durationMs, captureAuthorization),
  readVideo: id => ipcRenderer.invoke('koko:read-video', id),
  exportVideo: id => ipcRenderer.invoke('koko:export-video', id),
  listCaptureSessions: (limit, offset) => ipcRenderer.invoke('koko:capture-sessions-list', limit ?? 100, offset ?? 0),
  completeCaptureSession: (sessionId, nextStatus) => ipcRenderer.invoke('koko:capture-session-finish', sessionId, nextStatus),
  syncPhotoCloudSession: sessionId => ipcRenderer.invoke('koko:photo-cloud-sync', sessionId),
  onPhotoCloudProgress: listener => {
    const handler = (_event: Electron.IpcRendererEvent, progress: Parameters<typeof listener>[0]) => listener(progress);
    ipcRenderer.on('koko:photo-cloud-progress', handler);
    return () => ipcRenderer.removeListener('koko:photo-cloud-progress', handler);
  },
  externalRoundStart: authorizationId => ipcRenderer.invoke('koko:external-round-start', authorizationId),
  externalRoundStop: () => ipcRenderer.invoke('koko:external-round-stop'),
  remoteShutter: baseUrl => ipcRenderer.invoke('koko:remote-shutter', baseUrl),
  onExternalRoundPhoto: listener => {
    const handler = (_event: Electron.IpcRendererEvent, photo: Parameters<typeof listener>[0]) => listener(photo);
    ipcRenderer.on('koko:external-round-photo', handler);
    return () => ipcRenderer.removeListener('koko:external-round-photo', handler);
  },
  getGalleryStatus: () => ipcRenderer.invoke('koko:gallery-status'),
  configureGallery: value => ipcRenderer.invoke('koko:gallery-configure', value),
  checkGalleryPublicAddress: () => ipcRenderer.invoke('koko:gallery-check'),
  publishTabletFrames: (frames, activeId) => ipcRenderer.invoke('koko:tablet-frames-publish', frames, activeId),
  getTabletFrameStatus: () => ipcRenderer.invoke('koko:tablet-frame-status'),
  startTabletFrames: () => ipcRenderer.invoke('koko:tablet-frame-start'),
  stopTabletFrames: () => ipcRenderer.invoke('koko:tablet-frame-stop'),
  onTabletFrameChosen: listener => {
    const handler = (_event: Electron.IpcRendererEvent, id: string) => listener(id);
    ipcRenderer.on('koko:tablet-frame-chosen', handler);
    return () => ipcRenderer.removeListener('koko:tablet-frame-chosen', handler);
  },
  getFtpReceiverStatus: () => ipcRenderer.invoke('koko:ftp-receiver-status'),
  startFtpReceiver: () => ipcRenderer.invoke('koko:ftp-receiver-start'),
  stopFtpReceiver: () => ipcRenderer.invoke('koko:ftp-receiver-stop'),
  getPhoneCameraStatus: () => ipcRenderer.invoke('koko:phone-camera-status'),
  startPhoneCamera: () => ipcRenderer.invoke('koko:phone-camera-start'),
  stopPhoneCamera: () => ipcRenderer.invoke('koko:phone-camera-stop'),
  getCameraUsbStatus: () => ipcRenderer.invoke('koko:camera-usb-status'),
  startCameraUsb: () => ipcRenderer.invoke('koko:camera-usb-start'),
  stopCameraUsb: () => ipcRenderer.invoke('koko:camera-usb-stop'),
  getCameraFolderWatchStatus: () => ipcRenderer.invoke('koko:camera-folder-status'),
  startCameraFolderWatch: () => ipcRenderer.invoke('koko:camera-folder-start'),
  stopCameraFolderWatch: () => ipcRenderer.invoke('koko:camera-folder-stop'),
  onCameraFolderPhotoImport: listener => {
    const handler = (_event: Electron.IpcRendererEvent, result: Parameters<typeof listener>[0]) => listener(result);
    ipcRenderer.on('koko:camera-folder-photo-import', handler);
    return () => ipcRenderer.removeListener('koko:camera-folder-photo-import', handler);
  },
  getKokoMemoryStatus: () => ipcRenderer.invoke('koko:memory-status'),
  importKokoMemoryConfig: () => ipcRenderer.invoke('koko:memory-import-config'),
  setKokoMemoryGalleryUrl: value => ipcRenderer.invoke('koko:memory-gallery-url', value),
  clearKokoMemoryConnection: () => ipcRenderer.invoke('koko:memory-clear'),
  syncKokoMemorySession: sessionId => ipcRenderer.invoke('koko:memory-sync-session', sessionId),
  getKokoMemorySessionStatus: sessionId => ipcRenderer.invoke('koko:memory-session-status', sessionId),
  listPrintPrinters: () => ipcRenderer.invoke('koko:print-printers'),
  listPrintJobs: () => ipcRenderer.invoke('koko:print-jobs'),
  submitPrintImage: (pngBytes, options) => ipcRenderer.invoke('koko:print-submit', pngBytes, options),
  cancelPrintJob: jobId => ipcRenderer.invoke('koko:print-cancel', jobId),
  retryPrintJob: jobId => ipcRenderer.invoke('koko:print-retry', jobId),
  getPhotoCloudShareUrl: sessionId => ipcRenderer.invoke('koko:photo-cloud-link', sessionId),
  getPhotoCloudShareStatus: sessionId => ipcRenderer.invoke('koko:photo-cloud-status', sessionId),
  revokePhotoCloudShare: sessionId => ipcRenderer.invoke('koko:photo-cloud-revoke', sessionId),
  listPhotos: (offset, limit, eventId) => ipcRenderer.invoke('koko:list-photos', offset ?? 0, limit ?? 100, eventId),
  readPhoto: id => ipcRenderer.invoke('koko:read-photo', id),
  exportPhoto: id => ipcRenderer.invoke('koko:export-photo', id),
  deletePhoto: id => ipcRenderer.invoke('koko:delete-photo', id),
  getLicenseStatus: () => ipcRenderer.invoke('koko:license-status'),
  getLicensePlans: () => ipcRenderer.invoke('koko:license-plans'),
  checkForUpdates: () => ipcRenderer.invoke('koko:update-check'),
  getUpdateStatus: () => ipcRenderer.invoke('koko:update-status'),
  openUpdateDownload: () => ipcRenderer.invoke('koko:update-open-download'),
  reportProblem: description => ipcRenderer.invoke('koko:report-problem', description),
  activateLicense: licenseKey => ipcRenderer.invoke('koko:license-activate', licenseKey),
  claimFreeLicense: () => ipcRenderer.invoke('koko:license-free-claim'),
  deactivateLicense: () => ipcRenderer.invoke('koko:license-deactivate'),
  beginLicenseAccountLink: () => ipcRenderer.invoke('koko:license-link-begin'),
  pollLicenseAccountLink: () => ipcRenderer.invoke('koko:license-link-poll'),
  cancelLicenseAccountLink: () => ipcRenderer.invoke('koko:license-link-cancel'),
  listEvents: () => ipcRenderer.invoke('koko:events-list'),
  createEvent: value => ipcRenderer.invoke('koko:events-create', value),
  updateEvent: (id, value) => ipcRenderer.invoke('koko:events-update', id, value),
  deleteEvent: id => ipcRenderer.invoke('koko:events-delete', id),
  listCloudAlbums: () => ipcRenderer.invoke('koko:cloud-albums-list'),
  refreshAccountSettings: () => ipcRenderer.invoke('koko:account-settings-refresh'),
  useCloudAlbum: clientEventId => ipcRenderer.invoke('koko:cloud-album-use', clientEventId),
  setActiveEvent: id => ipcRenderer.invoke('koko:events-set-active', id),
  getReceiptLogo: () => ipcRenderer.invoke('koko:receipt-logo-get'),
  importReceiptLogo: () => ipcRenderer.invoke('koko:receipt-logo-import'),
  clearReceiptLogo: () => ipcRenderer.invoke('koko:receipt-logo-clear'),
  deleteCaptureRound: sessionId => ipcRenderer.invoke('koko:capture-round-delete', sessionId),
  getBoothStatus: () => ipcRenderer.invoke('koko:booth-status'),
  getReceiptSettings: () => ipcRenderer.invoke('koko:receipt-settings-get'),
  saveReceiptSettings: value => ipcRenderer.invoke('koko:receipt-settings-save', value),
  listReceiptPrinters: () => ipcRenderer.invoke('koko:receipt-printers'),
  printReceipt: (sessionId, caption, copies, footer) => ipcRenderer.invoke('koko:receipt-print', sessionId, caption, copies, footer),
  getReceiptPrinterStatus: () => ipcRenderer.invoke('koko:receipt-status'),
  getSlideshowSettings: () => ipcRenderer.invoke('koko:slideshow-settings-get'),
  saveSlideshowSettings: value => ipcRenderer.invoke('koko:slideshow-settings-save', value),
  getTemplatesMirror: () => ipcRenderer.invoke('koko:templates-mirror-get'),
  saveTemplatesMirror: value => ipcRenderer.invoke('koko:templates-mirror-save', value),
  getSlideshowPhotoIds: () => ipcRenderer.invoke('koko:slideshow-list'),
  readSlideshowPhoto: id => ipcRenderer.invoke('koko:slideshow-photo', id),
  getMosaicSettings: () => ipcRenderer.invoke('koko:mosaic-settings-get'),
  saveMosaicSettings: value => ipcRenderer.invoke('koko:mosaic-settings-save', value),
  getMosaicList: () => ipcRenderer.invoke('koko:mosaic-list'),
  readMosaicTarget: () => ipcRenderer.invoke('koko:mosaic-target'),
  readMosaicPhoto: (id, large) => ipcRenderer.invoke('koko:mosaic-photo', id, large),
  getAiKeyStatus: () => ipcRenderer.invoke('koko:ai-key-status'),
  saveAiKey: value => ipcRenderer.invoke('koko:ai-key-save', value),
  aiStylePhoto: (bytes, style) => ipcRenderer.invoke('koko:ai-style-photo', bytes, style),
  listFonts: () => ipcRenderer.invoke('koko:fonts-list'),
  importFonts: () => ipcRenderer.invoke('koko:fonts-import'),
  addFontBytes: (fileName, bytes) => ipcRenderer.invoke('koko:fonts-add-bytes', fileName, bytes),
  readFont: id => ipcRenderer.invoke('koko:fonts-read', id),
  deleteFont: id => ipcRenderer.invoke('koko:fonts-delete', id)
};
contextBridge.exposeInMainWorld('koko', bridge);
