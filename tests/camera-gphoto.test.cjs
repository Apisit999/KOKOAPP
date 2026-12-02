const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GphotoCamera, parseAutoDetect, findGphoto2, isClaimError } = require('../src/main/services/camera-gphoto.ts');

const FAKE = path.join(__dirname, 'helpers', 'fake-gphoto2.cjs');

function setup(state) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koko-gphoto-'));
  const stateFile = path.join(dir, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify(state));
  process.env.FAKE_GPHOTO_STATE = stateFile;
  const inbox = path.join(dir, 'inbox');
  const set = patch => fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), ...patch }));
  const calls = () => { try { return fs.readFileSync(`${stateFile}.log`, 'utf8').trim().split('\n'); } catch { return []; } };
  const photos = () => fs.existsSync(inbox) ? fs.readdirSync(inbox).filter(name => !name.startsWith('.')).sort() : [];
  return { dir, inbox, set, calls, photos, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const camera = (extra = {}) => new GphotoCamera({ command: process.execPath, prefixArgs: [FAKE], ...extra });
async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) throw new Error('condition not met in time'); await new Promise(r => setTimeout(r, 50)); }
}

test('gphoto2: auto-detect output gives the first camera model', () => {
  const out = 'Model                          Port\n----------------------------------------------------------\nCanon EOS 600D                 usb:020,007\nNikon DSC D750                 usb:020,008\n';
  assert.equal(parseAutoDetect(out), 'Canon EOS 600D');
  assert.equal(parseAutoDetect('Model                          Port\n---------------------------------------\n'), null);
  assert.equal(parseAutoDetect(''), null);
  assert.equal(isClaimError("*** Error (-53: 'Could not claim the USB device') ***"), true);
  assert.equal(isClaimError('*** Error: Out of Focus ***'), false);
});

test('gphoto2: found in Homebrew (Apple silicon, Intel) or MacPorts, else missing', () => {
  assert.equal(findGphoto2(file => file === '/usr/local/bin/gphoto2'), '/usr/local/bin/gphoto2');
  assert.equal(findGphoto2(file => file.startsWith('/opt/')), '/opt/homebrew/bin/gphoto2');
  assert.equal(findGphoto2(() => false), null);
});

test('gphoto2: searches until a camera is plugged in, then photos shot on the camera reach the inbox', async () => {
  const t = setup({ camera: null });
  const cam = camera();
  try {
    cam.start(t.inbox);
    await until(() => t.calls().filter(c => c === '--auto-detect').length >= 1);
    assert.equal(cam.status().state, 'searching');
    t.set({ camera: 'Canon EOS 600D' });
    await until(() => cam.status().state === 'ready', 6000);
    assert.equal(cam.status().camera, 'Canon EOS 600D');
    t.set({ shots: ['IMG_0001.JPG', 'IMG_0001.CR2'] });
    await until(() => t.photos().length === 1);
    assert.deepEqual(t.photos(), ['IMG_0001.JPG'], 'RAW is left on the card, only the JPEG comes in');
    assert.equal(cam.status().importedCount, 1);
    t.set({ shots: ['IMG_0001.JPG'] });
    await until(() => t.photos().length === 2);
    assert.deepEqual(t.photos(), ['IMG_0001-1.JPG', 'IMG_0001.JPG'], 'a repeated file name does not overwrite');
  } finally { cam.stop(); t.cleanup(); }
});

test('gphoto2: capture() presses the shutter and resolves once the photo is in the inbox', async () => {
  const t = setup({ camera: 'Nikon DSC D750', raw: true });
  const cam = camera();
  try {
    cam.start(t.inbox);
    await until(() => cam.status().state === 'ready');
    await until(() => t.calls().some(c => c.startsWith('--wait-event')));
    await cam.capture();
    assert.equal(t.photos().length, 1);
    assert.match(t.photos()[0], /^capt\d+\.jpg$/);
    assert.ok(t.calls().includes('--capture-image-and-download'));
    assert.equal(cam.status().state, 'ready');
    await cam.capture();
    assert.equal(t.photos().length, 2, 'a second shot works too');
  } finally { cam.stop(); t.cleanup(); }
});

test('gphoto2: a failed shot rejects with refused; no camera rejects with not_running', async () => {
  const t = setup({ camera: 'Canon EOS R6', captureFails: true });
  const cam = camera();
  try {
    await assert.rejects(cam.capture(), { code: 'not_running' });
    cam.start(t.inbox);
    await until(() => cam.status().state === 'ready');
    await assert.rejects(cam.capture(), error => error.code === 'refused' && /Out of Focus/.test(error.message));
    assert.deepEqual(t.photos(), []);
  } finally { cam.stop(); t.cleanup(); }
});

test('gphoto2: camera held by macOS PTPCamera shows busy and asks to free it', async () => {
  const t = setup({ camera: 'Sony Alpha-A7 III', claim: true });
  let released = 0;
  const cam = camera({ releaseCamera: () => { released++; } });
  try {
    cam.start(t.inbox);
    await until(() => cam.status().state === 'busy');
    assert.equal(released, 1);
    t.set({ claim: false });
    await until(() => cam.status().state === 'ready', 8000);
  } finally { cam.stop(); t.cleanup(); }
});

test('gphoto2: stop ends the loop and a later capture is refused', async () => {
  const t = setup({ camera: 'Canon EOS 600D' });
  const cam = camera();
  try {
    cam.start(t.inbox);
    await until(() => cam.status().state === 'ready');
    cam.stop();
    assert.equal(cam.status().state, 'off');
    await assert.rejects(cam.capture(), { code: 'not_running' });
    const count = t.calls().length;
    await new Promise(r => setTimeout(r, 900));
    assert.ok(t.calls().length <= count + 1, 'no new gphoto2 runs after stop');
  } finally { cam.stop(); t.cleanup(); }
});
