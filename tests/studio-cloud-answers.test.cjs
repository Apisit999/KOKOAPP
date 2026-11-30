const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StudioCloudClient } = require('../src/main/services/studio-cloud-client.ts');
const { validateGuestAnswers } = require('../src/shared/guest-form.ts');

const ROUND = '5d60670b-3872-422c-bfd2-bbc48f27f8e1';
function booth(api, shares) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koko-answers-'));
  fs.writeFileSync(path.join(dir, 'studio-cloud-index.json'), JSON.stringify({ schemaVersion: 1, events: {}, uploaded: [], shares }));
  return { client: new StudioCloudClient(dir, api, async () => undefined, Date.now, null), dir };
}
const share = extra => ({ url: 'https://studio.example/s/abc', expiresAt: '2030-01-01T00:00:00Z', revoked: false, registered: true, ...extra });
const ANSWERS = { accepted: true, agreement: 'ยินยอม PDPA', fields: [{ label: 'ชื่อเล่น', value: 'บี' }], signed: true, at: '2026-11-28T03:00:00.000Z' };

test('form answers of a cloud round are sent once, kept while offline, and leave the queue after sending', async () => {
  const calls = []; let online = false;
  const { client, dir } = booth({ call: async (route, payload) => { if (!online) throw new Error('offline'); calls.push([route, payload]); return { saved: true }; } }, { [ROUND]: share({}) });
  assert.equal(client.setAnswers(ROUND, ANSWERS), true);
  assert.equal(await client.flushAnswers(), 0, 'offline: nothing sent');
  online = true;
  assert.equal(await client.flushAnswers(), 1);
  assert.deepEqual(calls, [['/v1/desktop/cloud/sessions/answers', { sessionId: ROUND, answers: ANSWERS }]]);
  assert.equal(await client.flushAnswers(), 0, 'sent answers are not sent again');
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'studio-cloud-index.json'), 'utf8')).shares[ROUND];
  assert.equal('answers' in stored, false, 'nothing personal stays queued once delivered');
});

test('answers wait for an unregistered round; rounds without a cloud link keep them on this PC only', async () => {
  const calls = [];
  const { client } = booth({ call: async (route, payload) => { calls.push(payload.sessionId); return {}; } }, { [ROUND]: share({ registered: false }) });
  assert.equal(client.setAnswers('no-cloud-round', ANSWERS), false);
  assert.equal(client.setAnswers(ROUND, ANSWERS), true);
  assert.equal(await client.flushAnswers(), 0, 'the server does not know the round yet');
  assert.deepEqual(calls, []);
});

test('answers given before the round had a link are taken up once the link exists, and never queued again after sending', async () => {
  const calls = [];
  const { client } = booth({ call: async (route, payload) => { calls.push(payload.sessionId); return {}; } }, {});
  assert.equal(client.adoptAnswers(ROUND, ANSWERS), false, 'no link yet');
  const { client: linked } = booth({ call: async (route, payload) => { calls.push(payload.sessionId); return {}; } }, { [ROUND]: share({}) });
  assert.equal(linked.adoptAnswers(ROUND, ANSWERS), true);
  assert.equal(await linked.flushAnswers(), 1);
  assert.equal(linked.adoptAnswers(ROUND, ANSWERS), false, 'already delivered');
  assert.equal(linked.getShare(ROUND).answersSent, true);
  assert.deepEqual(calls, [ROUND]);
  assert.equal(linked.setAnswers(ROUND, { ...ANSWERS, accepted: false }), true, 'a correction on the booth is still sent');
  assert.equal(await linked.flushAnswers(), 1);
});

test('the agreement text the guest saw is kept with the answers', () => {
  const clean = validateGuestAnswers({ accepted: true, agreement: ' ยินยอม\nPDPA ', fields: [{ label: 'ชื่อ', value: 'x' }], at: '2026-11-28T03:00:00Z' });
  assert.equal(clean.agreement, 'ยินยอม PDPA');
  assert.equal('agreement' in validateGuestAnswers({ accepted: true, fields: [], at: '2026-11-28T03:00:00Z' }), false);
});
