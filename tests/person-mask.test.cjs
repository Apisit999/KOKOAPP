const assert = require('node:assert/strict');
const { test } = require('node:test');
const { softenMask, personCoverage, compositeWithMask, MIN_PERSON_COVERAGE } = require('../src/renderer/camera/person-mask.ts');

const solid = (w, h, c) => { const a = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < a.length; i += 4) { a[i] = c[0]; a[i + 1] = c[1]; a[i + 2] = c[2]; a[i + 3] = 255; } return a; };

test('the edge curve is 0 below, 1 above, smooth and increasing in between', () => {
  assert.equal(softenMask(0), 0); assert.equal(softenMask(0.3), 0); assert.equal(softenMask(0.7), 1); assert.equal(softenMask(1), 1);
  let last = 0; for (let v = 0.3; v <= 0.7; v += 0.05) { const s = softenMask(v); assert.ok(s >= last); last = s; }
  assert.ok(Math.abs(softenMask(0.5) - 0.5) < 1e-9);
});

test('person pixels stay, background pixels are replaced, a stretched small mask lines up with the photo', () => {
  const W = 64, H = 8;
  const frame = solid(W, H, [200, 0, 0]); const bg = solid(W, H, [0, 0, 200]);
  // 4x2 mask: the right half is "person"
  const mask = [0, 0, 1, 1, 0, 0, 1, 1];
  const { coverage } = compositeWithMask(frame, bg, W, H, mask, 4, 2);
  const px = (x, y) => [...frame.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
  assert.deepEqual(px(0, 0), [0, 0, 200], 'far left is background');
  assert.deepEqual(px(63, 7), [200, 0, 0], 'far right is the person');
  assert.ok(coverage > 0.4 && coverage < 0.6, 'about half the photo is person: ' + coverage);
  const seam = Array.from({ length: W }, (_, x) => px(x, 1)[0]).filter(r => r > 0 && r < 200); assert.ok(seam.length >= 2, 'the seam is blended over several pixels, not a hard staircase');
  assert.ok([...frame].every((v, i) => i % 4 !== 3 || v === 255), 'the result is opaque');
});

test('an all-background mask is detected as "nobody found" and an all-person mask keeps the photo untouched', () => {
  assert.ok(personCoverage(new Float32Array(100)) < MIN_PERSON_COVERAGE);
  assert.ok(personCoverage(new Float32Array(100).fill(1)) > 0.99);
  const frame = solid(4, 4, [10, 20, 30]); const copy = Uint8ClampedArray.from(frame);
  compositeWithMask(frame, solid(4, 4, [255, 255, 255]), 4, 4, new Float32Array(4).fill(1), 2, 2);
  assert.deepEqual([...frame], [...copy]);
});

test('bad sizes are refused', () => {
  assert.throws(() => compositeWithMask(solid(2, 2, [0, 0, 0]), solid(3, 3, [0, 0, 0]), 2, 2, [1, 1, 1, 1], 2, 2), /same size/);
  assert.throws(() => compositeWithMask(solid(2, 2, [0, 0, 0]), solid(2, 2, [0, 0, 0]), 2, 2, [1, 1, 1], 2, 2), /Invalid mask/);
});

test('the two models are combined: a pixel is person if either model says so', () => {
  // Importing the module only reads types from MediaPipe, so it loads in Node.
  const { unionPersonMask } = require('../src/renderer/camera/person-segmentation.ts');
  const multiBackground = [1, 1, 0.1, 0.9];   // multiclass: pixel 2 is clearly person, pixel 3 mostly person-ish background? (0.9 = background)
  const selfiePerson = [0, 0.8, 0, 0];        // selfie model: only pixel 1 is a person (a held prop the multiclass model dropped)
  const union = unionPersonMask(multiBackground, selfiePerson);
  assert.ok(union[0] < 0.01, 'both say background');
  assert.ok(Math.abs(union[1] - 0.8) < 1e-6, 'the prop the multiclass model dropped is kept');
  assert.ok(Math.abs(union[2] - 0.9) < 1e-6, 'the hat the selfie model lost is kept');
  assert.ok(union[3] < 0.2, 'background stays background');
  assert.throws(() => unionPersonMask([1], [1, 2]), /differ in size/);
});
