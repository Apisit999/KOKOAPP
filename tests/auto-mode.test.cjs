const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DEFAULT_AUTO_MODE, normalizeAutoMode, shouldAutoPrint, autoFinishDelay } = require('../src/shared/auto-mode.ts');

test('auto mode is off by default and odd stored values fall back safely', () => {
  assert.deepEqual(normalizeAutoMode(null), DEFAULT_AUTO_MODE);
  assert.equal(DEFAULT_AUTO_MODE.enabled, false);
  const odd = normalizeAutoMode({ enabled: 'yes', printPhoto: false, printerName: 42, paper: 'A3', copies: 99, finishSeconds: 7, stripTwoUp: 0 });
  assert.equal(odd.enabled, false, 'only a real true turns it on');
  assert.equal(odd.printPhoto, false);
  assert.equal(odd.printerName, '');
  assert.equal(odd.paper, '4x6');
  assert.equal(odd.copies, 5, 'copies are capped');
  assert.equal(odd.finishSeconds, 30);
  assert.equal(odd.stripTwoUp, true);
  assert.equal(normalizeAutoMode({ copies: 0 }).copies, 1);
});

test('printing and auto-finish only happen when auto mode is on', () => {
  const on = normalizeAutoMode({ enabled: true, finishSeconds: 15 });
  assert.equal(shouldAutoPrint(on, true), true);
  assert.equal(shouldAutoPrint(on, false), false, 'nothing to print without a composed picture');
  assert.equal(shouldAutoPrint({ ...on, printPhoto: false }, true), false);
  assert.equal(shouldAutoPrint({ ...on, enabled: false }, true), false);
  assert.equal(autoFinishDelay(on, true), 15);
  assert.equal(autoFinishDelay(on, false), null, 'the operator screen never finishes by itself');
  assert.equal(autoFinishDelay({ ...on, finishSeconds: 0 }, true), null);
  assert.equal(autoFinishDelay({ ...on, enabled: false }, true), null);
});
