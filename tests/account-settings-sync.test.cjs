const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, writeFileSync, existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AccountSettingsSync } = require('../src/main/services/account-settings-sync.ts');

const reply = (revision, countdownSeconds = 5) => ({ revision, mode: 'advanced', effective: { countdownSeconds, extraShots: 1, guestPickFrame: true, receiptQr: true, autoMode: { enabled: true, printPhoto: true, paper: '4x6', landscape: false, copies: 1, stripTwoUp: true, finishSeconds: 30 } } });
const dir = () => mkdtempSync(path.join(os.tmpdir(), 'koko-acc-'));

test('a good reply is returned and saved for offline use', async () => {
  const folder = dir();
  const online = new AccountSettingsSync(folder, async () => reply(3, 10));
  const first = await online.refresh();
  assert.equal(first.source, 'server'); assert.equal(first.settings.effective.countdownSeconds, 10);
  const offline = new AccountSettingsSync(folder, async () => { throw new Error('offline'); });
  const second = await offline.refresh();
  assert.equal(second.source, 'cache'); assert.equal(second.settings.revision, 3);
});

test('no saved copy and no server: nothing, and no error', async () => {
  const result = await new AccountSettingsSync(dir(), async () => { throw new Error('not linked'); }).refresh();
  assert.deepEqual(result, { settings: null, source: 'none' });
});

test('a bad or partial reply is ignored and the saved copy is kept', async () => {
  const folder = dir();
  await new AccountSettingsSync(folder, async () => reply(2)).refresh();
  for (const bad of [null, {}, { revision: 5, mode: 'auto' }, reply(7, 99)]) {
    const result = await new AccountSettingsSync(folder, async () => bad).refresh();
    assert.equal(result.source, 'cache'); assert.equal(result.settings.revision, 2);
  }
});

test('an older reply never replaces a newer saved one', async () => {
  const folder = dir();
  await new AccountSettingsSync(folder, async () => reply(8, 10)).refresh();
  const result = await new AccountSettingsSync(folder, async () => reply(5, 3)).refresh();
  assert.equal(result.source, 'cache'); assert.equal(result.settings.revision, 8); assert.equal(result.settings.effective.countdownSeconds, 10);
});

test('a damaged saved file is treated as empty', async () => {
  const folder = dir(); writeFileSync(path.join(folder, 'account-settings.json'), '{not json');
  assert.equal((await new AccountSettingsSync(folder, async () => { throw new Error('x'); }).refresh()).source, 'none');
  assert.equal(existsSync(path.join(folder, 'account-settings.json')), true);
});
