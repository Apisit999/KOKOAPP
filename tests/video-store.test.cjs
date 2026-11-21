const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, test } = require('node:test');
const { VideoStore } = require('../src/main/services/video-store.ts');

const roots = [];
function createRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'koko-video-store-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test('saves WebM clip bytes and verifies indexed metadata on read', async () => {
  const root = createRoot();
  const store = new VideoStore(root);
  store.configure();
  const bytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
  const video = await store.saveWebm(bytes, 1280, 720, 10_000, null);
  assert.deepEqual(readFileSync(path.join(root, 'videos', video.fileName)), bytes);
  assert.equal(video.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(store.read(video.id), { video, bytes: new Uint8Array(bytes) });
  assert.deepEqual(store.list(), [video]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, 'video-index.json'), 'utf8')).videos, [video]);
});

test('serializes concurrent saves and rejects invalid media metadata', async () => {
  const store = new VideoStore(createRoot());
  const bytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 9, 8, 7]);
  const videos = await Promise.all([
    store.saveWebm(bytes, 640, 480, 5_000, null),
    store.saveWebm(bytes, 640, 480, 5_000, null)
  ]);
  assert.equal(new Set(videos.map(video => video.id)).size, 2);
  await assert.rejects(store.saveWebm(Buffer.from([1, 2, 3, 4]), 640, 480, 5_000, null), /Invalid WebM or GIF clip/);
  await assert.rejects(store.saveWebm(bytes, 0, 480, 5_000, null), /Invalid video dimensions/);
  await assert.rejects(store.saveWebm(bytes, 640, 480, 31_000, null), /Video must be/);
  assert.equal(store.list().length, 2);
});

test('rejects a corrupt video index', async () => {
  const root = createRoot();
  const store = new VideoStore(root);
  store.configure();
  writeFileSync(path.join(root, 'video-index.json'), '{bad json');
  assert.throws(() => store.list(), SyntaxError);
});

test('an animated GIF is stored as a clip with a .gif file, listed, read back and refused when disguised', async () => {
  const { encodeGif } = require('../src/shared/gif-encoder.ts');
  const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
  const { VideoStore } = require('../src/main/services/video-store.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'koko-gifstore-'));
  const store = new VideoStore(root); store.configure();
  const px = (c) => ({ rgba: new Uint8ClampedArray(Array.from({ length: 64 }, (_, i) => (i % 4 === 3 ? 255 : c[i % 4]))) });
  const gif = encodeGif([px([255, 0, 0]), px([0, 0, 255])], 4, 4, 100);
  const record = await store.saveClip(gif, 4, 4, 2000, null);
  assert.equal(record.mimeType, 'image/gif'); assert.equal(record.fileName, `${record.id}.gif`);
  assert.ok(fs.existsSync(path.join(root, 'videos', record.fileName)));
  assert.equal(store.list().length, 1);
  assert.deepEqual(Buffer.from(store.read(record.id).bytes), Buffer.from(gif));
  assert.equal(new VideoStore(root).list()[0].mimeType, 'image/gif', 'survives a restart');
  await assert.rejects(store.saveClip(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 4, 4, 2000, null), /Invalid WebM or GIF/);
  const html = Buffer.from('<html>not an image at all, but long enough to pass the size check</html>');
  await assert.rejects(store.saveClip(html, 4, 4, 2000, null), /Invalid WebM or GIF/);
});
