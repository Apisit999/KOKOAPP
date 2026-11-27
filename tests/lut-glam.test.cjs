const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseCube, applyLut, shrinkLut, lutToBase64, lutFromBase64 } = require('../src/shared/lut.ts');
const { applyGlam, skinLikeness } = require('../src/shared/glam.ts');

function cube(size, fn, header = '') {
  const rows = [];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) rows.push(fn(r / (size - 1), g / (size - 1), b / (size - 1)).map(v => v.toFixed(6)).join(' '));
  return 'TITLE "test"\n# comment\n' + header + 'LUT_3D_SIZE ' + size + '\n' + rows.join('\n') + '\n';
}

test('identity LUT leaves colours unchanged', () => {
  const lut = parseCube(cube(17, (r, g, b) => [r, g, b]));
  const px = new Uint8ClampedArray([10, 128, 250, 255, 0, 0, 0, 255, 255, 255, 255, 7]);
  const copy = Uint8ClampedArray.from(px); applyLut(px, lut);
  for (let i = 0; i < px.length; i++) assert.ok(Math.abs(px[i] - copy[i]) <= 1, 'channel ' + i);
  assert.equal(px[11], 7, 'alpha untouched');
});

test('invert LUT, amount blends, DOMAIN_MAX respected', () => {
  const lut = parseCube(cube(9, (r, g, b) => [1 - r, 1 - g, 1 - b]));
  const px = new Uint8ClampedArray([0, 255, 100, 255]); applyLut(px, lut);
  assert.ok(Math.abs(px[0] - 255) <= 1 && Math.abs(px[1]) <= 1 && Math.abs(px[2] - 155) <= 1);
  const half = new Uint8ClampedArray([0, 0, 0, 255]); applyLut(half, lut, 0.5);
  assert.ok(Math.abs(half[0] - 128) <= 1);
  const scaled = parseCube(cube(5, (r, g, b) => [r * 2, g * 2, b * 2], 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n'));
  const p2 = new Uint8ClampedArray([200, 50, 0, 255]); applyLut(p2, scaled);
  assert.ok(Math.abs(p2[0] - 200) <= 1 && Math.abs(p2[1] - 50) <= 1);
});

test('bad files are refused with a reason; big LUTs shrink to 33 and survive storage', () => {
  assert.throws(() => parseCube('LUT_1D_SIZE 4\n0 0 0'), /1D/);
  assert.throws(() => parseCube('LUT_3D_SIZE 3\n0 0 0'), /Expected 27/);
  assert.throws(() => parseCube('0 0 0'), /LUT_3D_SIZE/);
  const big = parseCube(cube(40, (r, g, b) => [g, b, r]));
  assert.equal(big.size, 33);
  const px = new Uint8ClampedArray([255, 0, 0, 255]); applyLut(px, big);
  assert.ok(px[0] < 3 && px[2] > 252, 'channel swap kept after resampling');
  const back = lutFromBase64(big.size, lutToBase64(big));
  assert.deepEqual([...back.data.slice(0, 30)], [...big.data.slice(0, 30)]);
  assert.throws(() => lutFromBase64(33, 'AAAA'), /damaged/);
  assert.equal(shrinkLut({ size: 2, data: new Uint8Array(24) }).size, 2);
});

test('glam smooths skin but keeps edges and non-skin colours', () => {
  assert.ok(skinLikeness(224, 172, 140) > 0.9, 'typical skin');
  assert.equal(skinLikeness(30, 90, 200), 0, 'blue shirt');
  assert.equal(skinLikeness(10, 10, 10), 0, 'dark hair');
  const skin = new Uint8ClampedArray([224, 172, 140, 255]); const blur = new Uint8ClampedArray([214, 166, 136, 255]);
  applyGlam(skin, blur, 1, 0); assert.ok(Math.abs(skin[0] - 214) <= 3, 'flat skin moves to the blur');
  const edge = new Uint8ClampedArray([224, 172, 140, 255]); applyGlam(edge, new Uint8ClampedArray([120, 80, 60, 255]), 1, 0);
  assert.deepEqual([...edge], [224, 172, 140, 255], 'a strong edge stays sharp');
  const shirt = new Uint8ClampedArray([30, 90, 200, 255]); applyGlam(shirt, new Uint8ClampedArray([35, 95, 205, 255]), 1);
  assert.deepEqual([...shirt], [30, 90, 200, 255]);
  const off = new Uint8ClampedArray([224, 172, 140, 255]); applyGlam(off, blur, 0); assert.equal(off[0], 224);
});

test('glam with a person skin mask leaves skin-coloured walls alone', () => {
  const px = new Uint8ClampedArray([224, 172, 140, 255, 224, 172, 140, 255]);
  const blur = new Uint8ClampedArray([200, 150, 120, 255, 200, 150, 120, 255]);
  applyGlam(px, blur, 1, 0, [0, 1]);
  assert.equal(px[0], 224, 'mask 0 (a beige wall): untouched');
  assert.ok(px[4] < 224, 'mask 1 (skin): smoothed');
});
