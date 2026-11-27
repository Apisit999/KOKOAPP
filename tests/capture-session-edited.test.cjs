const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { CaptureSessionStore, MAX_EDITED } = require('../src/main/services/capture-session-store.ts');

function fixture(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'koko-edited-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('edited copies join a finished round, survive a restart and are found by any photo of the round', t => {
  const directory = fixture(t);
  const store = new CaptureSessionStore(directory);
  const session = store.start(null, null);
  const original = randomUUID(); const edited = randomUUID();
  store.addPhoto(session.id, original);
  assert.throws(() => store.addEditedPhoto(session.id, edited), /finished round/, 'not while still capturing');
  store.finish(session.id, 'review');
  store.finish(session.id, 'confirmed');
  assert.deepEqual(store.addEditedPhoto(session.id, edited).editedPhotoIds, [edited]);
  assert.throws(() => store.addEditedPhoto(session.id, edited), /already/);
  assert.throws(() => store.addEditedPhoto(session.id, original), /already/, 'an original is not an edited copy');
  const reopened = new CaptureSessionStore(directory);
  assert.deepEqual(reopened.get(session.id).editedPhotoIds, [edited]);
  assert.equal(reopened.findByPhoto(original).id, session.id);
  assert.equal(reopened.findByPhoto(edited).id, session.id, 'an edited copy can be edited again');
  assert.equal(reopened.findByPhoto(randomUUID()), null);
});

test('a round keeps at most MAX_EDITED edited copies; deleting the round forgets them', t => {
  const store = new CaptureSessionStore(fixture(t));
  const session = store.start(null, null);
  store.addPhoto(session.id, randomUUID());
  store.finish(session.id, 'review');
  for (let i = 0; i < MAX_EDITED; i++) store.addEditedPhoto(session.id, randomUUID());
  assert.throws(() => store.addEditedPhoto(session.id, randomUUID()), /already has/);
  assert.equal(store.markMediaDeleted(session.id).editedPhotoIds, undefined);
});
