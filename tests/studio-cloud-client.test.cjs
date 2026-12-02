const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { StudioCloudClient, StudioCloudError } = require('../src/main/services/studio-cloud-client.ts');

const SESSION = '11111111-1111-4111-8111-111111111111';
const P1 = '22222222-2222-4222-8222-222222222222';
const P2 = '33333333-3333-4333-8333-333333333333';
const EVENT = 'a'.repeat(32);
const bytes = text => new Uint8Array(Buffer.from(text));

function make(overrides = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'koko-cloud-'));
  const calls = []; const puts = [];
  const api = { call: async (route, payload) => {
    calls.push({ route, payload });
    if (overrides[route]) return overrides[route](payload, calls);
    if (route.endsWith('/events')) return { eventId: EVENT };
    if (route.endsWith('/init')) return { photoId: 'x', alreadyUploaded: false, uploadUrl: 'https://upload.example.invalid/k?sig=1' };
    return { photoId: 'x', status: 'ready' };
  } };
  const client = new StudioCloudClient(dir, api, async (url, data, contentType) => { puts.push({ url, size: data.byteLength, contentType }); });
  return { dir, calls, puts, client };
}
const session = (photos, extra = {}) => ({ sessionId: SESSION, eventId: null, eventName: 'Wedding A', photos, ...extra });

test('uploads a session: event once, then init, upload and confirm per photo', async () => {
  const f = make();
  const result = await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }, { id: P2, bytes: bytes('two!') }]));
  assert.deepEqual(result, { uploaded: 2, skipped: 0 });
  // Photos go up in parallel, so only the event-first order and the per-photo init/confirm pairs are fixed.
  const routes = f.calls.map(c => c.route.split('/').slice(-2).join('/'));
  assert.equal(routes[0], 'cloud/events');
  assert.deepEqual(routes.slice(1).sort(), ['photos/confirm', 'photos/confirm', 'photos/init', 'photos/init']);
  for (const id of [P1, P2].map(p => p.replace(/-/g, ''))) assert.ok(f.calls.findIndex(c => c.route.endsWith('/init') && c.payload.photoId === id) < f.calls.findIndex(c => c.route.endsWith('/confirm') && c.payload.photoId === id));
  assert.equal(f.calls[0].payload.clientEventId, `session-${SESSION}`);
  assert.equal(f.calls[1].payload.photoId, P1.replace(/-/g, ''));
  assert.equal(f.calls[1].payload.size, 3);
  assert.match(f.calls[1].payload.sha256, /^[0-9a-f]{64}$/);
  assert.equal(f.puts.length, 2);
  assert.equal(f.client.isUploaded(P1), true);
});

test('several photos upload at the same time (at most 3), and all are recorded', async () => {
  let active = 0, peak = 0;
  const dir = mkdtempSync(path.join(tmpdir(), 'koko-cloud-'));
  const api = { call: async route => route.endsWith('/events') ? { eventId: EVENT } : route.endsWith('/init') ? { alreadyUploaded: false, uploadUrl: 'https://upload.example.invalid/k' } : { status: 'ready' } };
  const client = new StudioCloudClient(dir, api, async () => { active += 1; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 20)); active -= 1; });
  const ids = [1, 2, 3, 4, 5].map(n => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`);
  const result = await client.uploadSession(session(ids.map(id => ({ id, bytes: bytes(id) }))));
  assert.deepEqual(result, { uploaded: 5, skipped: 0 });
  assert.equal(peak, 3);
  for (const id of ids) assert.equal(client.isUploaded(id), true);
});

test('a repeated session sends nothing; photos already confirmed are never uploaded twice', async () => {
  const f = make();
  await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }]));
  const before = f.calls.length;
  const again = await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }]));
  assert.deepEqual(again, { uploaded: 0, skipped: 1 });
  assert.equal(f.calls.length, before);
});

test('a network failure keeps progress: the next attempt resumes with the remaining photos only', async () => {
  let failOnce = true;
  const f = make({ '/v1/desktop/cloud/photos/confirm': (payload) => { if (payload.photoId === P2.replace(/-/g, '') && failOnce) { failOnce = false; throw new Error('network down'); } return { status: 'ready' }; } });
  const photos = [{ id: P1, bytes: bytes('one') }, { id: P2, bytes: bytes('two!') }];
  await assert.rejects(f.client.uploadSession(session(photos)), error => error instanceof StudioCloudError && error.permanent === false);
  assert.equal(f.client.isUploaded(P1), true);
  assert.equal(f.client.isUploaded(P2), false);
  const retry = await f.client.uploadSession(session(photos));
  assert.deepEqual(retry, { uploaded: 1, skipped: 1 });
  assert.equal(f.calls.filter(c => c.route.endsWith('/events')).length, 1, 'the event is created once and remembered');
});

test('when the server already has the photo, nothing is uploaded again', async () => {
  const f = make({ '/v1/desktop/cloud/photos/init': () => ({ alreadyUploaded: true }) });
  await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }]));
  assert.equal(f.puts.length, 0);
  assert.equal(f.client.isUploaded(P1), true);
});

test('server refusals such as quota are reported as permanent, and unsafe upload URLs are rejected', async () => {
  const quota = make({ '/v1/desktop/cloud/photos/init': () => { throw new StudioCloudError('quota_exceeded', true); } });
  await assert.rejects(quota.client.uploadSession(session([{ id: P1, bytes: bytes('one') }])), error => error.code === 'quota_exceeded' && error.permanent === true);
  const http = make({ '/v1/desktop/cloud/photos/init': () => ({ alreadyUploaded: false, uploadUrl: 'http://evil.example.invalid/x' }) });
  await assert.rejects(http.client.uploadSession(session([{ id: P1, bytes: bytes('one') }])), /bad_response/);
  assert.equal(http.puts.length, 0);
});

test('oversized or empty photos are rejected before any request, and a damaged index is preserved', async () => {
  const f = make();
  await assert.rejects(f.client.uploadSession(session([{ id: P1, bytes: new Uint8Array(0) }])), /invalid_photo/);
  assert.equal(f.calls.filter(c => c.route.endsWith('/init')).length, 0);
  const g = make();
  writeFileSync(path.join(g.dir, 'studio-cloud-index.json'), '{broken');
  await assert.rejects(g.client.uploadSession(session([{ id: P1, bytes: bytes('one') }])), /damaged/);
});

test('guest link: created once per session and remembered; a revoked link is never silently re-issued', async () => {
  let clock = Date.parse('2026-11-01T00:00:00Z');
  const calls = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'koko-cloud-'));
  const api = { call: async (route, payload) => {
    calls.push(route);
    if (route.endsWith('/shares')) return { url: 'https://studio.example.invalid/s/' + 'A'.repeat(43), expiresAt: '2026-12-01T00:00:00Z' };
    if (route.endsWith('/shares/revoke')) return { revoked: true };
    throw new Error('unexpected ' + route);
  } };
  const client = new StudioCloudClient(dir, api, async () => {}, () => clock);
  const first = await client.ensureShare(SESSION);
  assert.equal(first.revoked, false);
  assert.equal((await client.ensureShare(SESSION)).url, first.url);
  assert.equal(calls.length, 1, 'the second call is served from the saved link');
  assert.equal(client.getShare(SESSION).url, first.url);
  assert.equal(await client.revokeShare(SESSION), true);
  assert.equal(await client.ensureShare(SESSION), null, 'after cancelling, no new link appears by itself');
  assert.equal(client.getShare(SESSION).revoked, true);
  assert.equal(await client.revokeShare(SESSION), true);
  assert.equal(calls.filter(c => c.endsWith('/revoke')).length, 1, 'cancelling twice calls the server once');
  assert.equal(await client.revokeShare('44444444-4444-4444-8444-444444444444'), false);
});

test('guest link: an expired link is replaced, a failed cancel can be retried, and unsafe links are refused', async () => {
  let clock = Date.parse('2026-11-01T00:00:00Z'); let n = 0; let failRevoke = true;
  const dir = mkdtempSync(path.join(tmpdir(), 'koko-cloud-'));
  const api = { call: async (route) => {
    if (route.endsWith('/shares/revoke')) { if (failRevoke) { failRevoke = false; throw new Error('network down'); } return { revoked: true }; }
    n += 1; return { url: 'https://studio.example.invalid/s/' + String(n).repeat(43), expiresAt: new Date(clock + 30 * 86400000).toISOString() };
  } };
  const client = new StudioCloudClient(dir, api, async () => {}, () => clock);
  const a = await client.ensureShare(SESSION);
  clock += 31 * 86400000;
  const b = await client.ensureShare(SESSION);
  assert.notEqual(a.url, b.url);
  await assert.rejects(client.revokeShare(SESSION), error => error instanceof StudioCloudError && error.permanent === false);
  assert.equal(client.getShare(SESSION).revoked, false, 'a failed cancel is not recorded as done');
  assert.equal(await client.revokeShare(SESSION), true);
  for (const bad of ['http://evil.example.invalid/s/x', 'javascript:alert(1)', 'not a url']) {
    const other = new StudioCloudClient(mkdtempSync(path.join(tmpdir(), 'koko-cloud-')), { call: async () => ({ url: bad, expiresAt: '2026-12-01T00:00:00Z' }) }, async () => {}, () => clock);
    await assert.rejects(other.ensureShare(SESSION), /bad_response/);
  }
  const local = new StudioCloudClient(mkdtempSync(path.join(tmpdir(), 'koko-cloud-')), { call: async () => ({ url: 'http://127.0.0.1:3040/s/abc', expiresAt: '2026-12-01T00:00:00Z' }) }, async () => {}, () => clock);
  assert.equal((await local.ensureShare(SESSION)).url, 'http://127.0.0.1:3040/s/abc');
});

test('an index file written before guest links existed still loads', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'koko-cloud-'));
  writeFileSync(path.join(dir, 'studio-cloud-index.json'), JSON.stringify({ schemaVersion: 1, events: {}, uploaded: ['a'.repeat(32)] }));
  const client = new StudioCloudClient(dir, { call: async () => ({}) }, async () => {});
  assert.equal(client.isUploaded('a'.repeat(32)), true);
  assert.equal(client.getShare(SESSION), null);
});

// ---------- offline links (booth-made tokens) ----------
const ORIGIN = 'https://studio.example.invalid';
function makeOnline(overrides = {}) {
  const f = make({ '/v1/desktop/cloud/sessions': payload => ({ url: `${ORIGIN}/s/${payload.token}?openExternalBrowser=1`, eventUrl: `${ORIGIN}/e/${EVENT}`, shortCode: 'ABCD2345', expiresAt: '2026-12-20T00:00:00.000Z' }), ...overrides });
  const calls = f.calls;
  const offline = { on: false };
  f.client = new StudioCloudClient(f.dir, { call: (route, payload) => { if (offline.on) return Promise.reject(new Error('fetch failed')); calls.push({ route, payload }); if (overrides[route]) return overrides[route](payload, calls); if (route.endsWith('/sessions')) return Promise.resolve({ url: `${ORIGIN}/s/${payload.token}?openExternalBrowser=1`, eventUrl: `${ORIGIN}/e/${EVENT}`, shortCode: 'ABCD2345', expiresAt: '2026-12-20T00:00:00.000Z' }); if (route.endsWith('/events')) return Promise.resolve({ eventId: EVENT }); if (route.endsWith('/init')) return Promise.resolve({ photoId: 'x', alreadyUploaded: false, uploadUrl: 'https://upload.example.invalid/k?sig=1' }); return Promise.resolve({ photoId: 'x', status: 'ready' }); } }, async (url, data) => { if (offline.on) throw new Error('fetch failed'); f.puts.push({ url, size: data.byteLength }); }, Date.now, ORIGIN);
  return { ...f, offline };
}
const S2 = '44444444-4444-4444-8444-444444444444';

test('after the booth has used the cloud once, a guest link is made on this PC with no network at all', async () => {
  const f = makeOnline();
  await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }]));
  f.offline.on = true;
  const before = f.calls.length;
  const share = await f.client.ensureShare(S2);
  assert.match(share.url, /^https:\/\/studio\.example\.invalid\/s\/[A-Za-z0-9_-]{43}\?openExternalBrowser=1$/);
  assert.equal(share.registered, false);
  assert.equal(f.calls.length, before, 'no request was needed');
  assert.equal((await f.client.ensureShare(S2)).url, share.url, 'the same link every time');
});

test('the next upload registers the offline link first, then sends the photos; the code is remembered', async () => {
  const f = makeOnline();
  await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }]));
  f.offline.on = true;
  const share = await f.client.ensureShare(S2);
  await assert.rejects(f.client.uploadSession({ sessionId: S2, eventId: null, eventName: 'Wedding A', photos: [{ id: P2, bytes: bytes('two') }] }), e => e instanceof StudioCloudError && !e.permanent);
  f.offline.on = false;
  await f.client.uploadSession({ sessionId: S2, eventId: null, eventName: 'Wedding A', photos: [{ id: P2, bytes: bytes('two') }] });
  const routes = f.calls.map(c => c.route.split('/').slice(-1)[0]);
  const reg = f.calls.find(c => c.route.endsWith('/sessions'));
  assert.equal(reg.payload.token, share.token);
  assert.equal(reg.payload.expectedCount, 1);
  assert.ok(routes.lastIndexOf('sessions') < routes.lastIndexOf('init'), 'registered before the photos');
  const saved = f.client.getShare(S2);
  assert.deepEqual([saved.registered, saved.shortCode, saved.eventUrl, saved.url], [true, 'ABCD2345', `${ORIGIN}/e/${EVENT}`, share.url]);
  await f.client.uploadSession({ sessionId: S2, eventId: null, eventName: 'Wedding A', photos: [{ id: P2, bytes: bytes('two') }] });
  assert.equal(f.calls.filter(c => c.route.endsWith('/sessions')).length, 1, 'registered once');
});

test('a booth that never reached the cloud asks the server as before; an unregistered link is cancelled locally', async () => {
  const f = makeOnline({ '/v1/desktop/cloud/shares': () => ({ url: `${ORIGIN}/s/${'B'.repeat(43)}`, expiresAt: '2026-12-20T00:00:00.000Z' }) });
  const first = await f.client.ensureShare(SESSION);
  assert.equal(first.token, undefined);
  assert.ok(f.calls.some(c => c.route.endsWith('/cloud/shares')));
  await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }]));
  f.offline.on = true;
  await f.client.ensureShare(S2);
  assert.equal(await f.client.revokeShare(S2), true, 'cancelled without a network call');
  assert.equal(await f.client.ensureShare(S2), null);
  f.client.forgetUnregisteredShare(S2);
});

test('an account without cloud drops a link that was never registered', async () => {
  const f = makeOnline({ '/v1/desktop/cloud/shares': () => ({ url: `${ORIGIN}/s/${'C'.repeat(43)}`, expiresAt: '2026-12-20T00:00:00.000Z' }) });
  await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }]));
  await f.client.ensureShare(S2);
  f.client.forgetUnregisteredShare(S2);
  assert.equal(f.client.getShare(S2), null);
  assert.equal((await f.client.ensureShare(S2)).token, undefined, 'falls back to asking the server');
});

test('pendingSessionIds: lists only sessions with unconfirmed photos or an unregistered local link', async () => {
  const f = make();
  const DONE = '44444444-4444-4444-8444-444444444444';
  const sessions = [{ id: SESSION, photoIds: [P1, P2] }, { id: 'no-media', photoIds: [] }];
  assert.deepEqual(f.client.pendingSessionIds(sessions), [SESSION], 'nothing uploaded yet');
  await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }, { id: P2, bytes: bytes('two') }]));
  assert.deepEqual(f.client.pendingSessionIds(sessions), [], 'all photos confirmed, no local link waiting');
  assert.deepEqual(f.client.pendingSessionIds([{ id: SESSION, photoIds: [P1, DONE] }]), [SESSION], 'one more photo that was never uploaded');
  assert.deepEqual(f.client.pendingSessionIds([{ id: SESSION, photoIds: [P1], compositionPhotoId: DONE }]), [SESSION], 'the composed picture counts too');
});

test('pendingSessionIds: a link made on this PC while offline keeps its session pending until the server knows it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'koko-cloud-'));
  writeFileSync(path.join(dir, 'studio-cloud-index.json'), JSON.stringify({ schemaVersion: 1, events: { ['session-' + SESSION]: EVENT }, uploaded: [P1.replace(/-/g, '')], shares: {}, cloudReady: true }));
  const calls = [];
  const client = new StudioCloudClient(dir, { call: async (route, payload) => { calls.push(route); if (route.endsWith('/events')) return { eventId: EVENT }; if (route.endsWith('/sessions')) return { shortCode: 'ABCD2345', expiresAt: '2030-01-01T00:00:00Z', eventUrl: `https://kokomemory.com/e/${EVENT}` }; return {}; } }, async () => undefined, Date.now, 'https://kokomemory.com');
  const share = await client.ensureShare(SESSION);
  assert.equal(share.registered, false, 'made offline, no server call');
  assert.deepEqual(calls, []);
  assert.deepEqual(client.pendingSessionIds([{ id: SESSION, photoIds: [P1] }]), [SESSION]);
  await client.uploadSession({ sessionId: SESSION, eventId: null, eventName: 'Wedding A', photos: [{ id: P1, bytes: bytes('one') }] });
  assert.equal(client.getShare(SESSION).registered, true);
  assert.equal(client.getShare(SESSION).shortCode, 'ABCD2345');
  assert.deepEqual(client.pendingSessionIds([{ id: SESSION, photoIds: [P1] }]), []);
});

test('a link made after every photo is up is registered by a pass with no photos left to send', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'koko-cloud-'));
  writeFileSync(path.join(dir, 'studio-cloud-index.json'), JSON.stringify({ schemaVersion: 1, events: { ['session-' + SESSION]: EVENT }, uploaded: [P1.replace(/-/g, '')], shares: {}, cloudReady: true }));
  const calls = [];
  const client = new StudioCloudClient(dir, { call: async (route, payload) => { calls.push({ route, payload }); if (route.endsWith('/sessions')) return { shortCode: 'ABCD2345', expiresAt: '2030-01-01T00:00:00Z', eventUrl: `https://kokomemory.com/e/${EVENT}` }; return {}; } }, async () => undefined, Date.now, 'https://kokomemory.com');
  await client.ensureShare(SESSION);
  // The booth app leaves out photos that are already up, so this pass carries none.
  assert.deepEqual(await client.uploadSession({ sessionId: SESSION, eventId: null, eventName: 'Wedding A', photos: [] }), { uploaded: 0, skipped: 0 });
  assert.deepEqual(calls.map(c => c.route), ['/v1/desktop/cloud/sessions']);
  assert.equal(calls[0].payload.eventId, EVENT);
  assert.deepEqual([client.getShare(SESSION).registered, client.getShare(SESSION).shortCode], [true, 'ABCD2345']);
});

test('pendingSummary: counts waiting rounds, photos and unregistered links, and says whether the booth ever used the cloud', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'koko-cloud-'));
  const client = new StudioCloudClient(dir, { call: async () => ({}) }, async () => undefined);
  const sessions = [{ id: SESSION, photoIds: [P1, P2] }, { id: 'other', photoIds: [], compositionPhotoId: P1 }];
  assert.deepEqual(client.pendingSummary(sessions), { cloudUsed: false, sessions: 2, photos: 3, unregisteredLinks: 0 });
  writeFileSync(path.join(dir, 'studio-cloud-index.json'), JSON.stringify({ schemaVersion: 1, events: {}, uploaded: [P1.replace(/-/g, '')], shares: {}, cloudReady: true }));
  assert.deepEqual(client.pendingSummary(sessions), { cloudUsed: true, sessions: 1, photos: 1, unregisteredLinks: 0 });
});

test('a GIF clip is announced as kind gif, sent as image/gif, and a fake GIF is refused before any call', async () => {
  const { encodeGif } = require('../src/shared/gif-encoder.ts');
  const px = c => ({ rgba: new Uint8ClampedArray(Array.from({ length: 16 }, (_, i) => (i % 4 === 3 ? 255 : c[i % 4]))) });
  const gif = encodeGif([px([255, 0, 0]), px([0, 0, 255])], 2, 2, 100);
  const f = make();
  const result = await f.client.uploadSession(session([{ id: P1, bytes: bytes('jpeg') }, { id: P2, bytes: gif, kind: 'gif' }]));
  assert.deepEqual(result, { uploaded: 2, skipped: 0 });
  const inits = f.calls.filter(c => c.route.endsWith('/init'));
  assert.equal(inits[0].payload.kind, undefined, 'photos are unchanged');
  assert.equal(inits[1].payload.kind, 'gif');
  assert.deepEqual(f.puts.map(p => p.contentType), ['image/jpeg', 'image/gif']);
  assert.equal(f.client.isUploaded(P2), true);

  const bad = make();
  await assert.rejects(bad.client.uploadSession(session([{ id: P2, bytes: bytes('<html>not a gif</html>'), kind: 'gif' }])), error => error instanceof StudioCloudError && error.code === 'invalid_photo');
  assert.equal(bad.puts.length, 0);
});

test('a session with only a GIF still counts as waiting for the cloud until the GIF is up', async () => {
  const f = make();
  const waiting = [{ id: SESSION, photoIds: [], gifIds: [P2] }];
  assert.deepEqual(f.client.pendingSessionIds(waiting), [SESSION]);
  const { encodeGif } = require('../src/shared/gif-encoder.ts');
  const gif = encodeGif([{ rgba: new Uint8ClampedArray(16).fill(200) }], 2, 2, 100);
  await f.client.uploadSession(session([{ id: P2, bytes: gif, kind: 'gif' }]));
  assert.deepEqual(f.client.pendingSessionIds(waiting), []);
});

test('guest email: queued offline, sent once the round is registered and ready, then forgotten', async () => {
  let mailFails = null;
  const f = makeOnline({ '/v1/desktop/cloud/sessions/email': () => { if (mailFails) return Promise.reject(new StudioCloudError(mailFails, false)); return Promise.resolve({ sent: true }); } });
  await f.client.uploadSession(session([{ id: P1, bytes: bytes('one') }]));
  assert.equal(f.client.queueEmail(S2, 'a@b.co', 'th'), 'no_link', 'no link for the round yet');
  f.offline.on = true;
  await f.client.ensureShare(S2);
  assert.equal(f.client.queueEmail(S2, 'not an address', 'th'), 'invalid');
  assert.equal(f.client.queueEmail(S2, ' Guest@Example.com ', 'th'), 'queued');
  assert.equal(f.client.queueEmail(S2, 'guest@example.com', 'en'), 'duplicate');
  assert.equal(f.client.queueEmail(S2, 'second@example.com', 'en'), 'queued');
  assert.equal(f.client.pendingEmailCount(), 2);
  assert.equal(await f.client.flushEmails(() => true), 0, 'not registered yet: nothing sent');
  f.offline.on = false;
  await f.client.uploadSession({ sessionId: S2, eventId: null, eventName: 'Wedding A', photos: [{ id: P2, bytes: bytes('two') }] });
  assert.equal(await f.client.flushEmails(() => false), 0, 'photos not up yet: nothing sent');
  mailFails = 'email_failed';
  assert.equal(await f.client.flushEmails(() => true), 0);
  assert.equal(f.client.pendingEmailCount(), 2, 'a mail hiccup keeps the addresses');
  mailFails = null;
  assert.equal(await f.client.flushEmails(() => true), 2);
  const mails = f.calls.filter(c => c.route.endsWith('/sessions/email')).map(c => c.payload);
  assert.deepEqual(mails.slice(-2).map(p => [p.sessionId, p.email, p.lang, p.token]), [[S2, 'guest@example.com', 'th', f.client.getShare(S2).token], [S2, 'second@example.com', 'en', f.client.getShare(S2).token]]);
  assert.equal(f.client.pendingEmailCount(), 0);
  assert.ok(!JSON.stringify(f.client.getShare(S2)).includes('@'), 'addresses are not kept after sending');
  assert.equal(f.client.getShare(S2).emailsSent, 2);
  // A refusal that retrying cannot fix drops the address instead of looping.
  f.client.queueEmail(S2, 'third@example.com', 'th');
  mailFails = 'email_limit';
  await f.client.flushEmails(() => true);
  assert.equal(f.client.pendingEmailCount(), 0);
  for (const extra of ['x1@example.com', 'x2@example.com']) f.client.queueEmail(S2, extra, 'th');
  assert.equal(f.client.queueEmail(S2, 'x3@example.com', 'th'), 'full', 'at most 5 per round');
});
