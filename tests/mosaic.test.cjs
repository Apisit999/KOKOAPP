const assert = require('node:assert/strict');
const { test } = require('node:test');
const { assignMosaic, averageColour, cellColours, colourDistance, DEFAULT_MOSAIC, MAX_MOSAIC_TARGET_CHARS, MOSAIC_GRIDS, mosaicGrid, normalizeMosaicSettings, pickMosaicPhotoIds } = require('../src/shared/mosaic.ts');

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

test('settings: off without a big picture; size, tint and picture are checked', () => {
  assert.deepEqual(normalizeMosaicSettings(undefined), DEFAULT_MOSAIC);
  assert.equal(normalizeMosaicSettings({ enabled: true }).enabled, false, 'cannot be on without a picture');
  const on = normalizeMosaicSettings({ enabled: true, target: JPEG, size: 'XL', blend: 99 });
  assert.deepEqual(on, { enabled: true, size: 'XL', blend: 80, target: JPEG });
  assert.equal(normalizeMosaicSettings({ size: 'huge', blend: 'x' }).size, 'M');
  assert.equal(normalizeMosaicSettings({ blend: 3 }).blend, 20);
  for (const bad of ['data:image/png;base64,AAAA', 'javascript:alert(1)', `data:image/jpeg;base64,${'A'.repeat(MAX_MOSAIC_TARGET_CHARS)}`]) assert.equal(normalizeMosaicSettings({ target: bad }).target, null);
});

test('grid follows the big picture: portrait pictures get more rows than columns', () => {
  assert.deepEqual(mosaicGrid('M', 1200, 800), MOSAIC_GRIDS.M);
  assert.deepEqual(mosaicGrid('M', 800, 1200), { cols: MOSAIC_GRIDS.M.rows, rows: MOSAIC_GRIDS.M.cols });
});

test('average colours: whole picture, skipping see-through pixels, and per cell', () => {
  assert.deepEqual(averageColour([255, 0, 0, 255, 0, 0, 255, 255, 9, 9, 9, 0]), [128, 0, 128]);
  // 4x2 picture, left half red, right half blue -> 2x1 cells.
  const px = [];
  for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) px.push(...(x < 2 ? [200, 10, 10, 255] : [10, 10, 200, 255]));
  assert.deepEqual(cellColours(px, 4, 2, 2, 1), [[200, 10, 10], [10, 10, 200]]);
});

test('each photo goes to the closest-coloured empty cell, in the order taken; the same photos give the same wall', () => {
  const cells = [[250, 250, 250], [10, 10, 10], [220, 30, 30], [30, 30, 220]];
  const photos = [[20, 20, 30], [240, 240, 235], [40, 40, 200], [200, 50, 40]];
  assert.deepEqual(assignMosaic(cells, photos), [1, 0, 3, 2]);
  assert.deepEqual(assignMosaic(cells, photos), assignMosaic(cells, photos));
  // A second dark photo cannot take the dark cell again: it gets the next best free one.
  const two = assignMosaic(cells, [[0, 0, 0], [0, 0, 0]]);
  assert.equal(two[1], 0, "first dark photo: the dark cell");
  assert.equal(two.filter(v => v === 1).length, 1, "second dark photo: placed once, in another cell");
  assert.notEqual(two.indexOf(1), 1);
});

test('a full wall takes no more photos; an empty wall is all -1', () => {
  const cells = [[0, 0, 0], [255, 255, 255]];
  const full = assignMosaic(cells, [[0, 0, 0], [255, 255, 255], [10, 10, 10]]);
  assert.deepEqual(full.sort(), [0, 1]);
  assert.deepEqual(assignMosaic(cells, []), [-1, -1]);
});

test('colour distance: same colour is 0, green differences count more than blue', () => {
  assert.equal(colourDistance([10, 20, 30], [10, 20, 30]), 0);
  assert.ok(colourDistance([0, 0, 0], [0, 50, 0]) > colourDistance([0, 0, 0], [0, 0, 50]));
});

test('wall photos: single photos of finished rounds of this event, oldest first, up to the limit', () => {
  const sessions = [
    { eventId: 'e1', status: 'confirmed', photoIds: ['c', 'd'], createdAt: '2026-12-21T10:05:00Z' },
    { eventId: 'e1', status: 'confirmed', photoIds: ['a', 'b'], createdAt: '2026-12-21T10:00:00Z' },
    { eventId: 'e1', status: 'cancelled', photoIds: ['x'], createdAt: '2026-12-21T10:01:00Z' },
    { eventId: 'e2', status: 'confirmed', photoIds: ['y'], createdAt: '2026-12-21T09:00:00Z' },
  ];
  assert.deepEqual(pickMosaicPhotoIds(sessions, 'e1', 10), ['a', 'b', 'c', 'd']);
  assert.deepEqual(pickMosaicPhotoIds(sessions, 'e1', 3), ['a', 'b', 'c']);
  assert.deepEqual(pickMosaicPhotoIds(sessions, null, 10), []);
});
