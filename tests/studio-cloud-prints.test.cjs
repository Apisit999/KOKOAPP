const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StudioCloudClient } = require('../src/main/services/studio-cloud-client.ts');

const ROUND = '5d60670b-3872-422c-bfd2-bbc48f27f8e1';
function booth(api, shares) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koko-prints-'));
  fs.writeFileSync(path.join(dir, 'studio-cloud-index.json'), JSON.stringify({ schemaVersion: 1, events: {}, uploaded: [], shares }));
  return new StudioCloudClient(dir, api, async () => undefined, Date.now, null);
}
const share = extra => ({ url: 'https://studio.example/s/abc', expiresAt: '2030-01-01T00:00:00Z', revoked: false, registered: true, ...extra });

test('prints of a cloud round are counted and the total is sent; an offline attempt is sent again later, once', async () => {
  const calls = []; let online = false;
  const client = booth({ call: async (route, payload) => { if (!online) throw new Error('offline'); calls.push([route, payload]); return { prints: payload.total }; } }, { [ROUND]: share({}) });
  assert.equal(client.addPrints(ROUND, 2), true);
  assert.equal(await client.flushPrints(), 0, 'offline: nothing sent');
  assert.equal(client.addPrints(ROUND, 1), true);
  online = true;
  assert.equal(await client.flushPrints(), 1);
  assert.deepEqual(calls, [['/v1/desktop/cloud/sessions/prints', { sessionId: ROUND, total: 3 }]], 'the total, not each print');
  assert.equal(await client.flushPrints(), 0, 'nothing new: nothing sent again');
});

test('rounds without a cloud link, unregistered or revoked links are not reported; bad counts are refused', async () => {
  const calls = [];
  const client = booth({ call: async (route, payload) => { calls.push(payload.sessionId); return {}; } }, {
    'not-registered': share({ registered: false, prints: 2 }), 'revoked-round': share({ revoked: true, prints: 2 }),
  });
  assert.equal(client.addPrints('no-cloud-round', 1), false);
  assert.throws(() => client.addPrints(ROUND, 0), /Invalid print count/);
  assert.throws(() => client.addPrints(ROUND, 101), /Invalid print count/);
  assert.equal(await client.flushPrints(), 0);
  assert.deepEqual(calls, []);
});
