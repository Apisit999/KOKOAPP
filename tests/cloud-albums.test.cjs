const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventStore } = require('../src/main/services/event-store.ts');
const { StudioCloudClient } = require('../src/main/services/studio-cloud-client.ts');

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'koko-albums-'));
const ALBUM = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

test('adopting a web album makes a local event with the same id, once, and it can become active', () => {
  const d = dir();
  const store = new EventStore(d);
  const event = store.adopt(ALBUM.toUpperCase(), { name: 'Wedding B', date: '2026-12-01' });
  assert.equal(event.id, ALBUM);
  assert.equal(store.adopt(ALBUM, { name: 'Renamed' }).name, 'Wedding B', 'adopting again changes nothing');
  assert.equal(store.list().length, 1);
  assert.equal(store.setActive(ALBUM).id, ALBUM);
  assert.equal(new EventStore(d).active().id, ALBUM, 'survives a restart');
  assert.throws(() => store.adopt('not-a-uuid', { name: 'x' }), /Invalid album ID/);
  assert.throws(() => store.adopt('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5e', { name: '' }), /valid event name/);
});

test('the booth client keeps only well-formed albums from the server', async () => {
  const calls = [];
  const api = { call: async (route, payload) => { calls.push([route, payload]); return { albums: [
    { clientEventId: ALBUM.toUpperCase(), name: 'Good', date: '2026-12-01', photoCount: 3, createdAt: '2026-11-21T00:00:00Z' },
    { clientEventId: 'session-abc', name: 'Booth session', date: null, photoCount: 1, createdAt: '2026-11-21T00:00:00Z' },
    { clientEventId: ALBUM, name: '', date: null, photoCount: 0, createdAt: 'x' },
    { clientEventId: ALBUM, name: 'Bad date', date: '1/2/2026', photoCount: 0, createdAt: 'x' }
  ] }; } };
  const client = new StudioCloudClient(dir(), api, async () => undefined, Date.now, null);
  const albums = await client.listAlbums();
  assert.deepEqual(calls.map(c => c[0]), ['/v1/desktop/cloud/albums']);
  assert.deepEqual(albums, [{ clientEventId: ALBUM, name: 'Good', date: '2026-12-01', photoCount: 3, createdAt: '2026-11-21T00:00:00Z' }]);
  const broken = new StudioCloudClient(dir(), { call: async () => ({ nope: true }) }, async () => undefined, Date.now, null);
  await assert.rejects(broken.listAlbums(), /bad_response/);
});
