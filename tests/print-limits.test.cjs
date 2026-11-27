const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DEFAULT_PRINT_LIMITS, normalizePrintLimits, printsLeft, allowedCopies, readEventCount, addEventCount } = require('../src/shared/print-limits.ts');

test('print limits: safe defaults and odd stored values fall back', () => {
  assert.deepEqual(normalizePrintLimits(null), DEFAULT_PRINT_LIMITS);
  assert.deepEqual(normalizePrintLimits({ perRound: 99, perEvent: -5, guestChoose: 'yes' }), { perRound: 10, perEvent: 0, guestChoose: false });
  assert.deepEqual(normalizePrintLimits({ perRound: 0, perEvent: 300, guestChoose: true }), { perRound: 1, perEvent: 300, guestChoose: true });
  assert.equal(normalizePrintLimits({ perRound: 2.5 }).perRound, DEFAULT_PRINT_LIMITS.perRound);
});

test('print limits: the smaller of what is left for the round and for the event wins', () => {
  const limits = { perRound: 3, perEvent: 10, guestChoose: false };
  assert.equal(printsLeft(limits, 0, 0), 3);
  assert.equal(printsLeft(limits, 2, 0), 1, 'reprints count against the round');
  assert.equal(printsLeft(limits, 0, 9), 1, 'the event is nearly used up');
  assert.equal(printsLeft(limits, 3, 0), 0);
  assert.equal(printsLeft(limits, 0, 12), 0, 'over the event limit never goes negative');
  assert.equal(printsLeft({ ...limits, perEvent: 0 }, 0, 5000), 3, '0 = no event limit');
});

test('print limits: a request is cut down to what is allowed', () => {
  const limits = { perRound: 4, perEvent: 5, guestChoose: true };
  assert.equal(allowedCopies(limits, 2, 0, 0), 2);
  assert.equal(allowedCopies(limits, 9, 0, 0), 4);
  assert.equal(allowedCopies(limits, 3, 0, 4), 1);
  assert.equal(allowedCopies(limits, 2, 4, 0), 0);
  assert.equal(allowedCopies(limits, -1, 0, 0), 0);
  assert.equal(allowedCopies(limits, Number.NaN, 0, 0), 0);
});

test('print counter per event', () => {
  let map = addEventCount(null, 'event-a', 2);
  map = addEventCount(map, 'event-a', 3);
  map = addEventCount(map, null, 1);
  assert.equal(readEventCount(map, 'event-a'), 5);
  assert.equal(readEventCount(map, null), 1, 'rounds without an event share one counter');
  assert.equal(readEventCount(map, 'event-b'), 0);
  assert.deepEqual(addEventCount({ junk: 'x', bad: -3 }, 'e', 1), { e: 1 }, 'bad stored entries are dropped');
});
