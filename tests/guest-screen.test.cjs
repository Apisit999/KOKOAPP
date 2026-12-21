const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DEFAULT_GUEST_SCREEN, GUEST_SCREEN_KEY, normalizeGuestScreen, screenText, screenStyleVars, historyStart, historyPush, historyUndo, historyRedo, TEXT_LIMITS } = require('../src/shared/guest-screen.ts');
const { EVENT_SCOPED_KEYS } = require('../src/shared/event-profile.ts');

test('guest screen: missing or broken settings give the old black and gold look', () => {
  assert.deepEqual(normalizeGuestScreen(null), DEFAULT_GUEST_SCREEN);
  assert.deepEqual(normalizeGuestScreen('nonsense'), DEFAULT_GUEST_SCREEN);
  const cleaned = normalizeGuestScreen({ style: { background: 'red', accent: '#ABCDEF', buttonShape: 'star', titleFont: 'x"; } body {', showBrand: false } });
  assert.equal(cleaned.style.background, DEFAULT_GUEST_SCREEN.style.background, 'only #rrggbb colours');
  assert.equal(cleaned.style.accent, '#abcdef');
  assert.equal(cleaned.style.buttonShape, 'rounded');
  assert.equal(cleaned.style.titleFont, 'app', 'font ids cannot carry CSS');
  assert.equal(cleaned.style.showBrand, false);
});

test('guest screen: texts are one line and capped', () => {
  const value = normalizeGuestScreen({ welcome: { title: 'A\nB\u0007', message: 'x'.repeat(500) } });
  assert.equal(value.welcome.title, 'A B');
  assert.equal(value.welcome.message.length, TEXT_LIMITS.message);
});

test('guest screen: share buttons keep their order, never repeat, and Done is always shown', () => {
  const value = normalizeGuestScreen({ share: { buttons: [{ id: 'done', visible: false, label: 'Get photos' }, { id: 'retake', visible: false }, { id: 'retake' }, { id: 'print' }] } });
  assert.deepEqual(value.share.buttons.map(button => button.id), ['view', 'decorate', 'done', 'retake'], 'missing buttons are added just before Done');
  const byId = id => value.share.buttons.find(button => button.id === id);
  assert.equal(byId('done').visible, true);
  assert.equal(byId('done').label, 'Get photos');
  assert.equal(byId('retake').visible, false);
});

test('guest screen: empty words fall back to the built-in ones', () => {
  const words = screenText(DEFAULT_GUEST_SCREEN, true, { eventName: 'งานแต่ง', photoCount: 3 });
  assert.equal(words.title, 'งานแต่ง');
  assert.match(words.message, /3 ภาพ/);
  assert.equal(words.label('done'), 'เสร็จแล้ว');
  const custom = screenText(normalizeGuestScreen({ welcome: { title: 'Hello' }, share: { buttons: [{ id: 'done', label: 'รับรูป' }] } }), true, { eventName: 'x', photoCount: 1 });
  assert.equal(custom.title, 'Hello');
  assert.match(custom.shareMessage, /รับรูป/, 'the hint names the renamed button');
});

test('guest screen: style becomes CSS variables', () => {
  const vars = screenStyleVars({ ...DEFAULT_GUEST_SCREEN.style, buttonShape: 'pill' }, font => font === 'app' ? 'sans' : 'serif');
  assert.equal(vars['--g-radius'], '999px');
  assert.equal(vars['--g-bg'], '#080808');
  assert.equal(vars['--g-title-font'], 'sans');
});

test('guest screen: kept per event', () => {
  assert.ok(EVENT_SCOPED_KEYS.includes(GUEST_SCREEN_KEY));
});

test('editor history: undo, redo, and a new change clears redo', () => {
  let h = historyStart(1);
  h = historyPush(h, 2); h = historyPush(h, 3);
  h = historyPush(h, 3);
  assert.deepEqual(h.past, [1, 2], 'same value is not a step');
  h = historyUndo(h); assert.equal(h.present, 2);
  h = historyRedo(h); assert.equal(h.present, 3);
  h = historyUndo(historyUndo(h)); assert.equal(h.present, 1);
  assert.equal(historyUndo(h).present, 1, 'nothing left to undo');
  h = historyPush(h, 9); assert.deepEqual(h.future, []);
  let long = historyStart(0); for (let i = 1; i <= 60; i++) long = historyPush(long, i, 50);
  assert.equal(long.past.length, 50);
});

test('contrast ratio: black on white is 21, same colour is 1, default look is readable', () => {
  const { contrastRatio } = require('../src/shared/guest-screen.ts');
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
  assert.equal(contrastRatio('#777777', '#777777'), 1);
  assert.ok(contrastRatio(DEFAULT_GUEST_SCREEN.style.ink, DEFAULT_GUEST_SCREEN.style.background) >= 4.5);
  assert.ok(contrastRatio(DEFAULT_GUEST_SCREEN.style.accentInk, DEFAULT_GUEST_SCREEN.style.accent) >= 4.5);
});

test('guest screen: with Retake hidden the hint only mentions Done', () => {
  const words = screenText(normalizeGuestScreen({ share: { buttons: [{ id: 'retake', visible: false }] } }), true, { eventName: null, photoCount: 1 });
  assert.doesNotMatch(words.shareMessage, /ถ่ายใหม่/);
  assert.match(words.shareMessage, /เสร็จแล้ว/);
});

test('U4: welcome screen and automatic countdown are on by default; old settings get them too', () => {
  const old = normalizeGuestScreen({ welcome: { title: 'x' }, capture: { hint: 'y' }, share: { buttons: [{ id: 'view' }, { id: 'retake' }, { id: 'done' }] } });
  assert.equal(old.welcome.enabled, true);
  assert.equal(old.capture.autoStart, true);
  assert.equal(old.welcome.position, 'center');
  assert.equal(old.share.layout, 'photo-left');
  assert.deepEqual(old.share.buttons.map(button => button.id), ['view', 'retake', 'decorate', 'done'], 'Decorate slots in before Done');
  const off = normalizeGuestScreen({ welcome: { enabled: false, position: 'sideways' }, capture: { autoStart: false }, share: { layout: 'spiral' } });
  assert.equal(off.welcome.enabled, false);
  assert.equal(off.capture.autoStart, false);
  assert.equal(off.welcome.position, 'center');
  assert.equal(off.share.layout, 'photo-left');
});

test('U3: button pictures and colours are checked', () => {
  const { buttonInk, iconGlyph } = require('../src/shared/guest-screen.ts');
  const value = normalizeGuestScreen({ share: { buttons: [{ id: 'done', icon: 'heart', color: '#FF0000' }, { id: 'view', icon: '<script>', color: 'red' }] } });
  const byId = id => value.share.buttons.find(button => button.id === id);
  assert.equal(byId('done').icon, 'heart');
  assert.equal(byId('done').color, '#ff0000');
  assert.equal(byId('view').icon, '');
  assert.equal(byId('view').color, '');
  assert.equal(iconGlyph('heart'), '❤️');
  assert.equal(iconGlyph('nope'), '');
  assert.equal(buttonInk('#ffffff'), '#1c1a17');
  assert.equal(buttonInk('#13233d'), '#ffffff');
  const words = screenText(value, true, { eventName: null, photoCount: 1 });
  assert.equal(words.startLabel, 'แตะเพื่อเริ่มถ่ายรูป');
  assert.equal(words.label('decorate'), 'ตกแต่งรูป');
});

test('guest language button: on by default and for older saved settings; can be turned off', () => {
  assert.equal(DEFAULT_GUEST_SCREEN.welcome.languageButton, true);
  assert.equal(normalizeGuestScreen({ welcome: { title: 'x' } }).welcome.languageButton, true);
  assert.equal(normalizeGuestScreen({}).welcome.languageButton, true);
  assert.equal(normalizeGuestScreen({ welcome: { languageButton: false } }).welcome.languageButton, false);
});

test('the guest can read the built-in words in either language; the owner text stays as typed', () => {
  const settings = normalizeGuestScreen({ welcome: { title: 'งานแต่งแอน & เบน' } });
  const th = screenText(settings, true, { eventName: null, photoCount: 1 }), en = screenText(settings, false, { eventName: null, photoCount: 1 });
  assert.equal(th.title, 'งานแต่งแอน & เบน'); assert.equal(en.title, 'งานแต่งแอน & เบน');
  assert.equal(th.startLabel, 'แตะเพื่อเริ่มถ่ายรูป'); assert.equal(en.startLabel, 'Tap to start');
  assert.equal(en.label('done'), 'Done'); assert.equal(th.label('done'), 'เสร็จแล้ว');
});
