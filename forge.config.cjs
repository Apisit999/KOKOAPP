const path = require('node:path');
const stagingBuild = process.env.KOKO_BUILD_CHANNEL === 'staging';
// KOKO_EDITION=box builds KOKO Box (the program inside the booth we sell); its names differ so it installs next to KOKO Studio.
const boxBuild = process.env.KOKO_EDITION === 'box';
const appIdentifier = (boxBuild ? 'KOKOBox' : 'KOKOPhotobooth') + (stagingBuild ? 'Staging' : '');
const executableName = boxBuild ? (stagingBuild ? 'KOKOBoxStaging' : 'KOKOBox') : (stagingBuild ? 'KOKOStudioStaging' : 'KOKOPhotobooth');
const appName = (boxBuild ? 'KOKO Box' : 'KOKO Studio') + (stagingBuild ? ' Staging' : '');
// Windows code signing is OFF unless the signing machine sets KOKO_WINDOWS_SIGN_PARAMS (signtool arguments, see docs/CODE_SIGNING_TH.md).
// Cloud certificates (Certum SimplySign, SSL.com eSigner, Sectigo) all end up as signtool parameters, so one switch covers them.
const windowsSign = process.env.KOKO_WINDOWS_SIGN_PARAMS ? {
  signWithParams: process.env.KOKO_WINDOWS_SIGN_PARAMS,
  ...(process.env.KOKO_SIGNTOOL_PATH ? { signToolPath: process.env.KOKO_SIGNTOOL_PATH } : {}),
  timestampServer: process.env.KOKO_SIGN_TIMESTAMP_URL || 'http://time.certum.pl'
} : undefined;

module.exports = {
  outDir: process.env.KOKO_FORGE_OUT_DIR || 'out',
  packagerConfig: {
    name: appName,
    asar: true,
    // On-device AI model and runtime (see assets/ai/README.md); read by the main process, outside the asar archive.
    extraResource: [path.join(__dirname, 'assets', 'ai')],
    executableName,
    ...(windowsSign ? { windowsSign } : {}),
    appBundleId: `com.koko.${boxBuild ? 'box' : 'studio'}${stagingBuild ? '.staging' : ''}`,
    icon: path.join(__dirname, 'assets', 'koko-studio'),
    extendInfo: {
      NSCameraUsageDescription: 'KOKO Studio uses the camera to preview and capture event photos.',
      NSMicrophoneUsageDescription: 'KOKO Studio uses the microphone when recording event videos.'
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
