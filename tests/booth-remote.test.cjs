const assert = require('node:assert/strict');
const { test } = require('node:test');
const { BoothRemote, parseRendererStatus, parseRemoteCommands, roundsToday } = require('../src/main/services/booth-remote.ts');

const status = { ...parseRendererStatus({ guestMode: true }), roundsToday: 0, uploadsWaiting: 0, emailsWaiting: 0, version: '0.1.38', platform: 'windows' };

test('booth remote: commands in the answer reach the screen; unknown ones are ignored', async () => {
  const seen = [];
  const remote = new BoothRemote({ call: async () => ({ commands: [{ id: '1', kind: 'pause' }, { id: '2', kind: 'shutdown' }, { kind: 'resume' }] }), onCommand: kind => seen.push(kind) });
  assert.equal(await remote.beat(status), 'sent');
  assert.deepEqual(seen, ['pause', 'resume']);
  assert.deepEqual(parseRemoteCommands(null), []);
});

test('booth remote: no cloud plan goes quiet for 10 minutes; a network error retries next time', async () => {
  let now = 0; let calls = 0; let fail = { code: 'cloud_unavailable' };
  const remote = new BoothRemote({ call: async () => { calls++; if (fail) throw fail; return {}; }, onCommand: () => {}, now: () => now });
  assert.equal(await remote.beat(status), 'quiet');
  now += 60_000;
  assert.equal(await remote.beat(status), 'skipped');
  now += 10 * 60_000;
  fail = new Error('fetch failed');
  assert.equal(await remote.beat(status), 'failed');
  fail = null;
  assert.equal(await remote.beat(status), 'sent');
  assert.equal(calls, 3);
});

test('booth remote: screen status is bounded; rounds today count from local midnight', () => {
  const s = parseRendererStatus({ guestMode: 'yes', eventName: 'x'.repeat(300), printsEvent: -1, printsLeft: 5, paused: true });
  assert.deepEqual([s.guestMode, s.eventName.length, s.printsEvent, s.printsLeft, s.paused], [false, 120, 0, 5, true]);
  const now = new Date(2026, 11, 2, 15, 0, 0).getTime();
  assert.equal(roundsToday([{ createdAt: new Date(2026, 11, 2, 9).toISOString() }, { createdAt: new Date(2026, 11, 1, 23).toISOString() }], now), 1);
});

test('booth remote: reports as often as the server asks, within 2-60 s; back to 20 s after an error', async () => {
  let answer = { nextInMs: 3000 };
  const remote = new BoothRemote({ call: async () => { if (answer instanceof Error) throw answer; return answer; }, onCommand: () => {} });
  await remote.beat(status); assert.equal(remote.nextInMs, 3000);
  answer = { nextInMs: 10 }; await remote.beat(status); assert.equal(remote.nextInMs, 2000);
  answer = { nextInMs: 1e9 }; await remote.beat(status); assert.equal(remote.nextInMs, 60000);
  answer = {}; await remote.beat(status); assert.equal(remote.nextInMs, 20000);
  answer = { nextInMs: 3000 }; await remote.beat(status); answer = new Error('fetch failed'); await remote.beat(status); assert.equal(remote.nextInMs, 20000);
});
