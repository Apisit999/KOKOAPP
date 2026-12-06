const assert = require('node:assert/strict');
const { test } = require('node:test');
const { groupSessionsByEvent, sessionsForEvent } = require('../src/shared/results-groups.ts');

const names = { e1: 'งานแต่ง', e2: 'วันเกิด' };
const sessions = [
  { id: 's1', eventId: 'e1', photoIds: ['a', 'b'], status: 'confirmed', createdAt: '2026-12-01T10:00:00Z' },
  { id: 's2', eventId: 'e2', photoIds: ['c'], videoIds: ['v'], status: 'confirmed', createdAt: '2026-12-05T10:00:00Z' },
  { id: 's3', eventId: 'e1', photoIds: ['d'], status: 'cancelled', createdAt: '2026-12-02T10:00:00Z' },
  { id: 's4', eventId: null, photoIds: ['e'], status: 'confirmed', createdAt: '2026-12-06T10:00:00Z' },
  { id: 's5', eventId: 'deleted', photoIds: [], status: 'interrupted', createdAt: '2026-12-03T10:00:00Z' }
];

test('rounds grouped by event, newest event first, no-event group last', () => {
  const groups = groupSessionsByEvent(sessions, names, 'ไม่ผูกกับงาน');
  assert.deepEqual(groups.map(group => group.name), ['วันเกิด', 'งานแต่ง', 'ไม่ผูกกับงาน']);
  const wedding = groups[1];
  assert.deepEqual(wedding.sessions.map(item => item.id), ['s3', 's1'], 'newest round first');
  assert.equal(wedding.finished, 1);
  assert.equal(wedding.pictures, 3);
  assert.equal(groups[0].pictures, 2, 'videos count as pictures');
  assert.deepEqual(groups[2].sessions.map(item => item.id), ['s4', 's5'], 'deleted event joins the no-event group');
  assert.equal(groups[2].eventId, null);
});

test('event chips filter rounds', () => {
  assert.equal(sessionsForEvent(sessions, 'all', names).length, 5);
  assert.deepEqual(sessionsForEvent(sessions, 'e1', names).map(item => item.id), ['s1', 's3']);
  assert.deepEqual(sessionsForEvent(sessions, '', names).map(item => item.id), ['s4', 's5']);
});
