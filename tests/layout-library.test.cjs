const assert = require('node:assert/strict');
const { test } = require('node:test');
const { categoryCounts, categoryOf, copyName, filterLibrary, nameFromFile, presetCategory, recentLayouts } = require('../src/shared/layout-library.ts');

const items = [
  { id: 'a', name: 'Wedding gold', category: 'wedding', updatedAt: '2026-12-01T00:00:00Z' },
  { id: 'b', name: 'Birthday', category: 'birthday', starred: true, updatedAt: '2026-11-01T00:00:00Z' },
  { id: 'c', name: 'Old layout' },
  { id: 'd', name: 'Wedding blush', category: 'wedding', usedAt: '2026-12-05T00:00:00Z' },
  { id: 'e', name: 'Odd', category: 'spaceship' }
];

test('layouts saved before U5 count as General; unknown categories too', () => {
  assert.equal(categoryOf(items[2]), 'general');
  assert.equal(categoryOf(items[4]), 'general');
  assert.equal(presetCategory('strip-wedding'), 'wedding');
  assert.equal(presetCategory('baby'), 'family');
  assert.equal(presetCategory('nope'), 'general');
});

test('filter: category, starred, search; starred first then most recent', () => {
  assert.deepEqual(filterLibrary(items, { category: 'all', query: '' }).map(item => item.id), ['b', 'd', 'a', 'e', 'c'], 'undated ones by name');
  assert.deepEqual(filterLibrary(items, { category: 'wedding', query: '' }).map(item => item.id), ['d', 'a']);
  assert.deepEqual(filterLibrary(items, { category: 'starred', query: '' }).map(item => item.id), ['b']);
  assert.deepEqual(filterLibrary(items, { category: 'all', query: ' BLUSH ' }).map(item => item.id), ['d']);
  assert.deepEqual(filterLibrary(items, { category: 'general', query: '' }).map(item => item.id), ['e', 'c']);
});

test('category counts include all and starred', () => {
  const counts = categoryCounts(items);
  assert.equal(counts.all, 5); assert.equal(counts.starred, 1); assert.equal(counts.wedding, 2); assert.equal(counts.general, 2);
});

test('copy names never clash and do not pile up suffixes', () => {
  assert.equal(copyName('งานแต่ง', [], true), 'งานแต่ง (สำเนา)');
  assert.equal(copyName('งานแต่ง', ['งานแต่ง (สำเนา)'], true), 'งานแต่ง (สำเนา 2)');
  assert.equal(copyName('งานแต่ง (สำเนา)', ['งานแต่ง (สำเนา)'], true), 'งานแต่ง (สำเนา 2)');
  assert.equal(copyName('Party', [], false), 'Party (copy)');
  assert.ok(copyName('x'.repeat(60), [], true).length <= 60);
});

test('recent: only layouts with a date, newest first', () => {
  assert.deepEqual(recentLayouts(items).map(item => item.id), ['d', 'a', 'b']);
  assert.equal(recentLayouts(items, 1).length, 1);
});

test('names from imported files', () => {
  assert.equal(nameFromFile('wedding_frame-gold.png', 'x'), 'wedding frame gold');
  assert.equal(nameFromFile('.png', 'กรอบใหม่'), 'กรอบใหม่');
});
