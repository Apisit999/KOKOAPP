const assert = require('node:assert/strict');
const { test } = require('node:test');
const { applyEventProfile, forgetEventProfile, EVENT_SCOPED_KEYS, PROFILES_KEY, CURRENT_PROFILE_KEY } = require('../src/shared/event-profile.ts');

const memory = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return { getItem: k => map.has(k) ? map.get(k) : null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k), map };
};
const FORM = 'koko.guest-form.v1';
const TEMPLATE = 'koko.guest-template.v1';

test('event profile: first run only records which event the live settings belong to', () => {
  const s = memory({ [FORM]: '{"a":1}' });
  assert.equal(applyEventProfile(s, 'e1'), false);
  assert.equal(s.getItem(CURRENT_PROFILE_KEY), 'e1');
  assert.equal(s.getItem(FORM), '{"a":1}');
});

test('event profile: a new event starts from the current settings, each event keeps its own afterwards', () => {
  const s = memory({ [FORM]: 'wedding-form', [TEMPLATE]: 'frame-w', [CURRENT_PROFILE_KEY]: 'wedding' });
  assert.equal(applyEventProfile(s, 'party'), true);
  assert.equal(s.getItem(FORM), 'wedding-form', 'new event inherits');
  s.setItem(FORM, 'party-form'); s.removeItem(TEMPLATE);
  applyEventProfile(s, 'wedding');
  assert.equal(s.getItem(FORM), 'wedding-form');
  assert.equal(s.getItem(TEMPLATE), 'frame-w');
  applyEventProfile(s, 'party');
  assert.equal(s.getItem(FORM), 'party-form');
  assert.equal(s.getItem(TEMPLATE), null, 'a setting removed in one event stays removed there');
  assert.equal(applyEventProfile(s, 'party'), false, 'same event: nothing to do');
});

test('event profile: "no event" is a profile of its own; machine keys are never touched', () => {
  const s = memory({ [FORM]: 'x', 'koko.touch-mode.v1': 'on', [CURRENT_PROFILE_KEY]: 'e1' });
  applyEventProfile(s, null);
  s.setItem(FORM, 'loose'); s.setItem('koko.touch-mode.v1', 'off');
  applyEventProfile(s, 'e1');
  assert.equal(s.getItem(FORM), 'x');
  assert.equal(s.getItem('koko.touch-mode.v1'), 'off');
  assert.equal(s.getItem(CURRENT_PROFILE_KEY), 'e1');
});

test('event profile: damaged store does not break switching; deleted events are forgotten', () => {
  const s = memory({ [PROFILES_KEY]: 'not json', [CURRENT_PROFILE_KEY]: 'a', [FORM]: 'a-form' });
  applyEventProfile(s, 'b');
  assert.ok(JSON.parse(s.getItem(PROFILES_KEY)).a);
  forgetEventProfile(s, 'a');
  assert.equal(JSON.parse(s.getItem(PROFILES_KEY)).a, undefined);
  assert.ok(EVENT_SCOPED_KEYS.includes('koko.auto-mode.v1'));
});
