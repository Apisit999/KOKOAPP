const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, readdirSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { VoiceClipStore, detectVoiceClipFormat } = require('../src/main/services/voice-clip-store.ts');
const { GuestbookStore, guestbookFolderName, detectGuestbookFormat } = require('../src/main/services/guestbook-store.ts');

const webm = n => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(20 + n).fill(n % 255)]);
const mp4 = () => new Uint8Array([0, 0, 0, 24, ...Buffer.from('ftypisom'), ...new Array(16).fill(0)]);

test('voice clips: common audio files are kept once by content; other files are refused', () => {
  const store = new VoiceClipStore(mkdtempSync(path.join(tmpdir(), 'koko-voice-')));
  const a = store.save(webm(1));
  assert.match(a.id, /^[0-9a-f]{32}\.webm$/); assert.equal(a.mime, 'audio/webm');
  assert.equal(store.save(webm(1)).id, a.id, 'same clip, same file');
  assert.deepEqual(Array.from(store.read(a.id).bytes.slice(0, 4)), [0x1a, 0x45, 0xdf, 0xa3]);
  assert.equal(detectVoiceClipFormat(new Uint8Array([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WAVE')])), 'wav');
  assert.equal(detectVoiceClipFormat(new Uint8Array([...Buffer.from('ID3'), ...new Array(12).fill(0)])), 'mp3');
  assert.throws(() => store.save(new Uint8Array(Buffer.from('<script>alert(1)</script>'))), /WebM, OGG, MP3/);
  assert.throws(() => store.save(new Uint8Array(3 * 1024 * 1024)), /2 MB/);
  assert.throws(() => store.read('../../secret.webm'), /Invalid/);
});

test('guestbook: messages go to Guestbook/<date name (id)>, never overwrite, survive an event rename', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'koko-gb-'));
  const store = new GuestbookStore(root);
  const event = { id: 'a1b2c3d4-0000', name: 'งานแต่ง นก/บีม: 2026?', date: '2026-12-12' };
  assert.equal(guestbookFolderName(event), '2026-12-12 งานแต่ง นก บีม 2026 (a1b2c3)');
  const now = new Date(2026, 11, 12, 18, 30, 5);
  assert.equal(store.save(event, webm(2), now).fileName, 'message-20261212-183005.webm');
  assert.equal(store.save(event, mp4(), now).fileName, 'message-20261212-183005.mp4');
  assert.equal(store.save(event, webm(3), now).fileName, 'message-20261212-183005-2.webm');
  assert.equal(store.count(event), 3);
  assert.equal(store.count({ ...event, name: 'Renamed' }), 3, 'renamed event keeps its folder');
  assert.equal(readdirSync(path.join(root, 'Guestbook')).length, 1);
  assert.equal(store.count(null), 0);
  store.save(null, webm(4), now);
  assert.ok(existsSync(path.join(root, 'Guestbook', 'No event')));
  assert.throws(() => store.save(event, new Uint8Array(Buffer.from('not a video at all'))), /Unsupported/);
  assert.equal(detectGuestbookFormat(new Uint8Array(4)), null);
});
