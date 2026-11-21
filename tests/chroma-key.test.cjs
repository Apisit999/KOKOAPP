const assert = require('node:assert/strict');
const { test } = require('node:test');
const { keyAlpha, compositeGreenScreen, validGreenScreen, DEFAULT_GREEN_TOLERANCE } = require('../src/renderer/camera/chroma-key.ts');

test('pure green is removed, skin, white, black and blue are kept', () => {
  const T = DEFAULT_GREEN_TOLERANCE;
  assert.equal(keyAlpha(20, 220, 30, T), 0, 'studio green');
  assert.equal(keyAlpha(70, 160, 90, T), 0, 'dim green (uneven light)');
  for (const [name, c] of Object.entries({ skin: [224, 172, 140], white: [255, 255, 255], black: [0, 0, 0], blue: [30, 60, 200], red: [200, 30, 30], grey: [120, 120, 120], yellowShirt: [230, 220, 60] })) {
    assert.equal(keyAlpha(...c, T), 255, name);
  }
});

test('higher tolerance removes more; the edge fades smoothly in between', () => {
  const edge = [100, 140, 100]; // slightly green
  assert.ok(keyAlpha(...edge, 100) <= keyAlpha(...edge, 10), 'more tolerance never keeps more');
  const values = [0, 10, 20, 30, 40].map(spill => keyAlpha(100, 100 + spill + 10, 100, 45));
  for (let i = 1; i < values.length; i++) assert.ok(values[i] <= values[i - 1], 'alpha only falls as green rises');
});

test('compositing swaps the backdrop for the background and keeps the subject', () => {
  const frame = new Uint8ClampedArray([20, 220, 30, 255, 224, 172, 140, 255]);
  const bg = new Uint8ClampedArray([10, 20, 200, 255, 10, 20, 200, 255]);
  const { removed } = compositeGreenScreen(frame, bg, 45);
  assert.equal(removed, 1);
  assert.deepEqual([...frame.slice(0, 4)], [10, 20, 200, 255], 'green pixel became the background');
  assert.deepEqual([...frame.slice(4, 8)], [224, 172, 140, 255], 'skin stays');
});

test('edge pixels lose their green spill', () => {
  const frame = new Uint8ClampedArray([110, 150, 110, 255]);
  const bg = new Uint8ClampedArray([0, 0, 0, 255]);
  compositeGreenScreen(frame, bg, 45);
  assert.ok(frame[1] <= Math.max(frame[0], frame[2]) + 1, 'no green cast left on a blended edge');
});

test('stored settings are validated', () => {
  const ok = { background: 'data:image/jpeg;base64,AAAA', tolerance: 45 };
  assert.equal(validGreenScreen(ok), true);
  for (const bad of [null, {}, { ...ok, tolerance: 5 }, { ...ok, tolerance: 500 }, { ...ok, background: 'http://x/a.jpg' }, { ...ok, background: 'data:text/html;base64,AAAA' }, { ...ok, background: 'data:image/jpeg;base64,' + 'A'.repeat(900_001) }]) assert.equal(validGreenScreen(bad), false);
});
