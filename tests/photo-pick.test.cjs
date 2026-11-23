const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MAX_ROUND_PHOTOS, defaultPick, shotsForRound, togglePick } = require('../src/shared/photo-pick.ts');

test('spare shots are added to the slots but never above the round limit', () => {
  assert.equal(shotsForRound(3, 0), 3);
  assert.equal(shotsForRound(3, 2), 5);
  assert.equal(shotsForRound(4, 2), MAX_ROUND_PHOTOS);
  assert.equal(shotsForRound(1, 9), 3, 'extra is capped at 2');
  assert.equal(shotsForRound(2, -1), 2);
  assert.equal(shotsForRound(2, 1.5), 2);
});

test('tapping keeps tap order, removes on second tap and ignores taps beyond the limit', () => {
  let picked = [];
  picked = togglePick(picked, 'a', 3); picked = togglePick(picked, 'c', 3); picked = togglePick(picked, 'b', 3);
  assert.deepEqual(picked, ['a', 'c', 'b']);
  assert.deepEqual(togglePick(picked, 'd', 3), ['a', 'c', 'b'], 'full: new tap ignored');
  assert.deepEqual(togglePick(picked, 'c', 3), ['a', 'b'], 'second tap removes');
});

test('when one photo is needed a new tap swaps the choice', () => {
  assert.deepEqual(togglePick(['a'], 'b', 1), ['b']);
  assert.deepEqual(togglePick(['b'], 'b', 1), []);
});

test('default choice is the first photos taken', () => {
  assert.deepEqual(defaultPick(['a', 'b', 'c', 'd'], 3), ['a', 'b', 'c']);
  assert.deepEqual(defaultPick(['a'], 3), ['a']);
});
