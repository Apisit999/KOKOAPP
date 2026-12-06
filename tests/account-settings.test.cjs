const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mergeAutoMode, parseAccountSettings, shouldApply } = require('../src/shared/account-settings.ts');
const { DEFAULT_AUTO_MODE } = require('../src/shared/auto-mode.ts');

const good = () => ({ revision: 4, mode: 'advanced', effective: { countdownSeconds: 10, extraShots: 2, guestPickFrame: false, receiptQr: true, autoMode: { enabled: true, printPhoto: true, paper: '4x6', landscape: false, copies: 2, stripTwoUp: true, finishSeconds: 45 } } });

test('a complete reply is accepted and the printer name is never taken from the account', () => {
  const parsed = parseAccountSettings({ ...good(), effective: { ...good().effective, autoMode: { ...good().effective.autoMode, printerName: 'EvilPrinter' } } });
  assert.equal(parsed.revision, 4);
  assert.equal(parsed.effective.countdownSeconds, 10);
  assert.equal('printerName' in parsed.effective.autoMode, false);
});

test('anything incomplete or out of range is refused, so the booth keeps its own values', () => {
  for (const bad of [null, 'x', {}, { ...good(), revision: -1 }, { ...good(), revision: 1.5 }, { ...good(), mode: 'turbo' },
    { ...good(), effective: { ...good().effective, countdownSeconds: 7 } }, { ...good(), effective: { ...good().effective, extraShots: 3 } },
    { ...good(), effective: { ...good().effective, guestPickFrame: 'yes' } }, { ...good(), effective: { ...good().effective, autoMode: null } },
    { revision: 1, mode: 'auto' }]) assert.equal(parseAccountSettings(bad), null, JSON.stringify(bad).slice(0, 60));
});

test('merging keeps this computer\'s printer and takes everything else from the account', () => {
  const account = parseAccountSettings(good()).effective.autoMode;
  const merged = mergeAutoMode({ ...DEFAULT_AUTO_MODE, printerName: 'DNP DS-RX1', copies: 1 }, account);
  assert.equal(merged.printerName, 'DNP DS-RX1');
  assert.equal(merged.copies, 2);
  assert.equal(merged.finishSeconds, 45);
});

test('settings are applied once per revision', () => {
  const incoming = parseAccountSettings(good());
  assert.equal(shouldApply(null, incoming), true);
  assert.equal(shouldApply(3, incoming), true);
  assert.equal(shouldApply(4, incoming), false, 'same revision: local tweaks stay');
  assert.equal(shouldApply(9, incoming), false);
});

test('account settings never change the printers chosen on this computer', () => {
  const { mergeAutoMode } = require('../src/shared/account-settings.ts');
  const { normalizeAutoMode } = require('../src/shared/auto-mode.ts');
  const local = normalizeAutoMode({ printerName: 'DNP-A', secondPrinterName: 'DNP-B' });
  const { printerName, secondPrinterName, ...account } = normalizeAutoMode({ copies: 2 });
  const merged = mergeAutoMode(local, account);
  assert.deepEqual([merged.printerName, merged.secondPrinterName, merged.copies], ['DNP-A', 'DNP-B', 2]);
});

test('U7: the guest-screen look from the website is read on its own and applied once per revision of its own', () => {
  const { parseAccountSettings, guestScreenToApply } = require('../src/shared/account-settings.ts');
  const base = { revision: 4, mode: 'auto', effective: { countdownSeconds: 5, extraShots: 1, guestPickFrame: true, receiptQr: true, autoMode: { enabled: true } } };
  assert.equal(parseAccountSettings(base).guestScreen, null, 'older servers send no look');
  assert.equal(parseAccountSettings({ ...base, guestScreen: { revision: 0, value: {} } }).guestScreen, null);
  assert.equal(parseAccountSettings({ ...base, guestScreen: 'x' }).guestScreen, null, 'a broken look part is dropped alone');
  const parsed = parseAccountSettings({ ...base, guestScreen: { revision: 2, value: { style: { background: '#F4F0E6', ink: 'nope' }, welcome: { title: 'Hello' } } } });
  assert.ok(parsed, 'a damaged look never drops the other settings');
  assert.equal(parsed.guestScreen.revision, 2);
  assert.equal(parsed.guestScreen.value.style.background, '#f4f0e6');
  assert.equal(parsed.guestScreen.value.style.ink, '#f4efe6', 'checked again on the booth');
  assert.equal(guestScreenToApply(null, parsed).welcome.title, 'Hello');
  assert.equal(guestScreenToApply(1, parsed).welcome.title, 'Hello');
  assert.equal(guestScreenToApply(2, parsed), null, 'already applied: a local edit on the booth stays');
  assert.equal(guestScreenToApply(null, parseAccountSettings(base)), null);
});
