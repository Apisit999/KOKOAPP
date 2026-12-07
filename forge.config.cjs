const path = require('node:path');
const stagingBuild = process.env.KOKO_BUILD_CHANNEL === 'staging';
const appIdentifier = stagingBuild ? 'KOKOPhotoboothStaging' : 'KOKOPhotobooth';
const executableName = stagingBuild ? 'KOKOStudioStaging' : 'KOKOPhotobooth';
const appName = stagingBuild ? 'Keepsake Studio Staging' : 'Keepsake Studio';
// Windows code signing is OFF unless the signing machine sets KOKO_WINDOWS_SIGN_PARAMS (signtool arguments, see docs/CODE_SIGNING_TH.md).
// Cloud certificates (Certum SimplySign, SSL.com eSigner, Sectigo) all end up as signtool parameters, so one switch covers them.
const windowsSign = process.env.KOKO_WINDOWS_SIGN_PARAMS ? {
  signWithParams: process.env.KOKO_WINDOWS_SIGN_PARAMS,
  ...(process.env.KOKO_SIGNTOOL_PATH ? { signToolPath: process.env.KOKO_SIGNTOOL_PATH } : {}),
  timestampServer: process.env.KOKO_SIGN_TIMESTAMP_URL || 'http://time.certum.pl'
} : undefined;
// macOS signing and notarization are OFF unless the Mac building the app sets KOKO_MAC_SIGN_IDENTITY (a "Developer ID Application"
// certificate in its keychain) and, for notarization, APPLE_ID + APPLE_APP_PASSWORD + APPLE_TEAM_ID. See docs/MAC_BUILD_TH.md.
const macSign = process.env.KOKO_MAC_SIGN_IDENTITY ? {
  identity: process.env.KOKO_MAC_SIGN_IDENTITY,
  optionsForFile: () => ({ hardenedRuntime: true, entitlements: path.join(__dirname, 'build', 'entitlements.mac.plist') })
} : undefined;
const macNotarize = macSign && process.env.APPLE_ID && process.env.APPLE_APP_PASSWORD && process.env.APPLE_TEAM_ID
  ? { appleId: process.env.APPLE_ID, appleIdPassword: process.env.APPLE_APP_PASSWORD, teamId: process.env.APPLE_TEAM_ID }
  : undefined;

module.exports = {
  outDir: process.env.KOKO_FORGE_OUT_DIR || 'out',
  packagerConfig: {
    name: appName,
    asar: true,
    // On-device AI model and runtime (see assets/ai/README.md); read by the main process, outside the asar archive.
    extraResource: [path.join(__dirname, 'assets', 'ai')],
    executableName,
    ...(windowsSign ? { windowsSign } : {}),
    ...(macSign ? { osxSign: macSign } : {}),
    ...(macNotarize ? { osxNotarize: macNotarize } : {}),
    appBundleId: stagingBuild ? 'com.koko.studio.staging' : 'com.koko.studio',
    icon: path.join(__dirname, 'assets', 'koko-studio'),
    extendInfo: {
      NSCameraUsageDescription: 'Keepsake Studio uses the camera to preview and capture event photos.',
      NSMicrophoneUsageDescription: 'Keepsake Studio uses the microphone when recording event videos.'
    }
  },
  makers: [
    { name: '@electron-forge/maker-squirrel', platforms: ['win32'], config: { name: appIdentifier, setupIcon: path.join(__dirname, 'assets', 'koko-studio.ico'), ...(windowsSign ? { windowsSign } : {}) } },
    { name: '@electron-forge/maker-zip', platforms: ['darwin'] }
  ],
  plugins: [{
    name: '@electron-forge/plugin-vite',
    config: {
      hotRestart: true,
      build: [
        { entry: 'src/main/index.ts', config: 'vite.main.config.mjs' },
        { entry: 'src/preload/index.ts', config: 'vite.preload.config.mjs' }
      ],
      renderer: [{ name: 'main_window', config: 'vite.renderer.config.mjs' }]
    }
  }]
};
