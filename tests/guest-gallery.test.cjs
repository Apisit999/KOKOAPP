const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GalleryTokenStore } = require('../src/main/services/gallery-token-store.ts');
const { GuestGalleryServer, galleryPage } = require('../src/main/services/guest-gallery-server.ts');

const jpeg = (tag) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, tag, 0xff, 0xd9]);
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'koko-gallery-'));
const SESSION = '11111111-1111-4111-8111-111111111111';

test('token store: stable per round, persisted, expiring, revocable', () => {
  let now = 1_000;
  const d = dir();
  const store = new GalleryTokenStore(d, () => now);
  const token = store.forSession(SESSION, 5_000);
  assert.match(token, /^[A-Za-z0-9_-]{20,40}$/);
  assert.equal(store.forSession(SESSION, 5_000), token);
  assert.deepEqual(store.resolve(token), { sessionId: SESSION, expiresAt: 6_000 });
  assert.equal(new GalleryTokenStore(d, () => now).resolve(token)?.sessionId, SESSION);
  assert.equal(store.resolve('not-a-token'), null);
  assert.equal(store.resolve('A'.repeat(24)), null);
  now = 7_000;
  assert.equal(store.resolve(token), null);
  const fresh = store.forSession(SESSION, 5_000);
  assert.notEqual(fresh, token);
  store.revokeSession(SESSION);
  assert.equal(store.resolve(fresh), null);
  assert.equal(new GalleryTokenStore(d, () => now).resolve(fresh), null);
});

test('token store survives a corrupt file', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, 'gallery-tokens.json'), '{broken');
  const store = new GalleryTokenStore(d);
  assert.equal(store.resolve('A'.repeat(24)), null);
  assert.ok(store.forSession(SESSION, 1000));
});

function makeServer(extra = {}) {
  const TOKEN = 'abcdefghijklmnopqrstuvwx';
  const photos = [jpeg(1), jpeg(2), jpeg(3)];
  const calls = [];
  const server = new GuestGalleryServer({
    resolve: t => t === TOKEN ? { title: 'Wedding <A&B>', photoCount: photos.length, expiresAt: Date.now() + 1000 } : null,
    readPhoto: (t, i) => t === TOKEN && photos[i] ? { bytes: photos[i] } : null,
    render: (bytes, max) => { calls.push(max); return Buffer.concat([Buffer.from(bytes), Buffer.from([0xaa])]); },
    ...extra
  });
  return { server, TOKEN, photos, calls };
}

test('gallery page lists photos as real <img>, escapes the title and shows no other round', async () => {
  const { server, TOKEN } = makeServer();
  await server.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.status().port}`;
  try {
    const page = await fetch(`${base}/s/${TOKEN}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    const html = await page.text();
    assert.equal((html.match(/<img src="\/s\/[^"]+\/p\/\d\?size=thumb"/g) || []).length, 3);
    assert.ok(html.includes('Wedding &lt;A&amp;B&gt;'));
    assert.ok(!html.includes('Wedding <A&B>'));
    assert.match(html, /navigator\.canShare/);
    assert.match(html, /noindex/);
  } finally { await server.stop(); }
});

test('photo sizes, download header, bounds, unknown token and bad requests', async () => {
  const { server, TOKEN, photos, calls } = makeServer();
  await server.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.status().port}`;
  try {
    const thumb = await fetch(`${base}/s/${TOKEN}/p/0?size=thumb`);
    assert.equal(thumb.status, 200);
    assert.equal(thumb.headers.get('content-type'), 'image/jpeg');
    assert.equal(thumb.headers.get('content-disposition'), null);
    assert.deepEqual(Buffer.from(await thumb.arrayBuffer()), Buffer.concat([photos[0], Buffer.from([0xaa])]));
    await (await fetch(`${base}/s/${TOKEN}/p/1?size=preview`)).arrayBuffer();
    const dl = await fetch(`${base}/s/${TOKEN}/p/2?size=download&dl=1`);
    assert.equal(dl.headers.get('content-disposition'), 'attachment; filename="KOKO_3.jpg"');
    await dl.arrayBuffer();
    assert.deepEqual(calls, [400, 1600, 2800]);
    const original = await fetch(`${base}/s/${TOKEN}/p/1?size=original`);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), photos[1]);
    assert.equal((await fetch(`${base}/s/${TOKEN}/p/3`)).status, 404);
    assert.equal((await fetch(`${base}/s/${TOKEN}/p/0?size=huge`)).status, 400);
    const gone = await fetch(`${base}/s/zzzzzzzzzzzzzzzzzzzzzzzz`);
    assert.equal(gone.status, 410);
    assert.equal((await fetch(`${base}/s/zzzzzzzzzzzzzzzzzzzzzzzz/p/0`)).status, 410);
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await fetch(`${base}/s/short`)).status, 404);
    assert.equal((await fetch(`${base}/s/${TOKEN}`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
  } finally { await server.stop(); }
});

test('rate limit answers 429 per client and recovers after the window', async () => {
  let now = 0;
  const { server, TOKEN } = makeServer({ now: () => now });
  await server.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.status().port}`;
  try {
    let limited = 0;
    for (let i = 0; i < 260; i++) { const r = await fetch(`${base}/s/${TOKEN}/p/0?size=thumb`); await r.arrayBuffer(); if (r.status === 429) limited++; }
    assert.ok(limited >= 15, `expected 429s, got ${limited}`);
    now = 61_000;
    assert.equal((await fetch(`${base}/s/${TOKEN}`)).status, 200);
  } finally { await server.stop(); }
});

test('gallery page has a share-to-LINE link that sends this page through LINE share', () => {
  const html = galleryPage({ title: 'Wedding', photoCount: 2, expiresAt: 0 }, 'abcdefghijklmnopqrstuvwx');
  assert.match(html, /<a id="line" href="https:\/\/line\.me\/R\/share">/);
  assert.match(html, /'https:\/\/line\.me\/R\/share\?text='\+encodeURIComponent\(document\.title\+' '\+location\.href\)/);
});

test('galleryPage handles a single photo and stop() closes the port', async () => {
  assert.match(galleryPage({ title: '', photoCount: 1, expiresAt: 0 }, 'abcdefghijklmnopqrstuvwx'), /data-i="0"/);
  const { server } = makeServer();
  const status = await server.start(0, '127.0.0.1');
  const url = `http://127.0.0.1:${status.port}/healthz`;
  await server.stop();
  await assert.rejects(fetch(url));
});

test('all.zip contains every photo, valid for a real unzip, and unknown tokens get nothing', async () => {
  const { server, TOKEN, photos } = makeServer();
  await server.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.status().port}`;
  try {
    const res = await fetch(`${base}/s/${TOKEN}/all.zip`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/zip');
    const zip = Buffer.from(await res.arrayBuffer());
    assert.equal(zip.readUInt32LE(0), 0x04034b50);
    assert.equal(zip.readUInt16LE(zip.length - 12), photos.length);
    const file = path.join(dir(), 'a.zip');
    fs.writeFileSync(file, zip);
    const out = path.join(dir(), 'x');
    require('node:child_process').execFileSync('unzip', ['-o', file, '-d', out]);
    photos.forEach((p, i) => assert.deepEqual(fs.readFileSync(path.join(out, `KOKO_${i + 1}.jpg`)), p));
    assert.equal((await fetch(`${base}/s/${'B'.repeat(24)}/all.zip`)).status, 410);
  } finally { await server.stop(); }
});

test('GIF items are served untouched as image/gif, named .gif, zipped as .gif, and the page knows where they start', async () => {
  const TOKEN = 'abcdefghijklmnopqrstuvwx';
  const gif = Buffer.from('GIF89a-not-a-real-gif-but-served-as-is');
  const photos = [jpeg(1), jpeg(2)];
  const renders = [];
  const server = new GuestGalleryServer({
    resolve: t => t === TOKEN ? { title: 'T', photoCount: 3, gifFrom: 2, expiresAt: Date.now() + 1000 } : null,
    readPhoto: (t, i) => t === TOKEN ? (i < 2 ? { bytes: photos[i] } : i === 2 ? { bytes: gif, animated: true } : null) : null,
    render: (bytes, max) => { renders.push(max); return Buffer.concat([Buffer.from(bytes), Buffer.from([0xaa])]); }
  });
  await server.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.status().port}`;
  try {
    for (const size of ['thumb', 'preview', 'download']) {
      const res = await fetch(`${base}/s/${TOKEN}/p/2?size=${size}`);
      assert.equal(res.headers.get('content-type'), 'image/gif', size);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), gif, 'never re-encoded: ' + size);
    }
    assert.deepEqual(renders, [], 'the GIF never went through the JPEG renderer');
    const dl = await fetch(`${base}/s/${TOKEN}/p/2?dl=1`);
    assert.match(dl.headers.get('content-disposition'), /KOKO_3\.gif/);
    assert.match((await fetch(`${base}/s/${TOKEN}/p/0?dl=1`)).headers.get('content-disposition'), /KOKO_1\.jpg/);
    const page = await (await fetch(`${base}/s/${TOKEN}`)).text();
    assert.match(page, /G=2,/);
    const zip = Buffer.from(await (await fetch(`${base}/s/${TOKEN}/all.zip`)).arrayBuffer());
    for (const name of ['KOKO_1.jpg', 'KOKO_2.jpg', 'KOKO_3.gif']) assert.ok(zip.includes(Buffer.from(name)), name);
  } finally { await server.stop(); }
});
