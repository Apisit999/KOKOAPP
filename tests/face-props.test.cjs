const assert = require('node:assert/strict');
const { test } = require('node:test');
const { FACE_PROPS, MAX_FACE_PROPS, cleanFaceProps, facePropById, placeProp, propAspect } = require('../src/renderer/camera/face-props.ts');

/** A simple upright face in a 1000x1000 picture: eyes at y 400, cheeks 300..700, forehead 250, chin 700. Optionally turned by `turn` radians around (500, 450). */
function face(turn = 0) {
  const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (i, x, y) => {
    const dx = x - 500, dy = y - 450;
    points[i] = { x: (500 + dx * Math.cos(turn) - dy * Math.sin(turn)) / 1000, y: (450 + dx * Math.sin(turn) + dy * Math.cos(turn)) / 1000 };
  };
  set(33, 400, 400); set(263, 600, 400); set(234, 300, 450); set(454, 700, 450);
  set(10, 500, 250); set(2, 500, 500); set(0, 500, 530); set(152, 500, 700);
  return points;
}
const near = (a, b, tolerance = 0.5) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not near ${b}`);

test('glasses sit on the eye line, sized from the face width, level on an upright face', () => {
  const prop = facePropById('sunglasses');
  const at = placeProp(face(), prop, 1000, 1000);
  near(at.width, 400 * prop.width); near(at.height, at.width * propAspect(prop));
  near(at.x, 500); near(at.angle, 0, 1e-9);
  assert.ok(at.y <= 400 && at.y > 380, `glasses near the eyes, got ${at.y}`);
});

test('hats and ears go above the forehead, the moustache under the nose, the bow tie below the chin', () => {
  const crown = placeProp(face(), facePropById('crown'), 1000, 1000);
  const bottom = crown.y + crown.height / 2;
  assert.ok(bottom < 250, `crown sits above the forehead, got bottom ${bottom}`);
  assert.ok(bottom > 250 - 0.2 * 450 - 10, `crown rests on the top of the head (not floating), got bottom ${bottom}`);
  const ears = placeProp(face(), facePropById('bunny-ears'), 1000, 1000);
  assert.ok(ears.y < 250);
  const moustache = placeProp(face(), facePropById('moustache'), 1000, 1000);
  near(moustache.x, 500); near(moustache.y, 515);
  const bow = placeProp(face(), facePropById('bow-tie'), 1000, 1000);
  assert.ok(bow.y - bow.height / 2 > 700, 'bow tie entirely below the chin');
});

test('a tilted head tilts the prop the same way and keeps it on the face', () => {
  const turn = 0.3;
  const prop = facePropById('party-hat');
  const upright = placeProp(face(), prop, 1000, 1000), tilted = placeProp(face(turn), prop, 1000, 1000);
  near(tilted.angle, turn, 1e-9); near(tilted.width, upright.width);
  // The tilted hat is the upright hat turned around the same point.
  const dx = upright.x - 500, dy = upright.y - 450;
  near(tilted.x, 500 + dx * Math.cos(turn) - dy * Math.sin(turn)); near(tilted.y, 450 + dx * Math.sin(turn) + dy * Math.cos(turn));
});

test('a non-square picture uses pixels, not 0..1 units', () => {
  const at = placeProp(face(), facePropById('sunglasses'), 2000, 1000);
  near(at.x, 1000); near(at.width, 800 * facePropById('sunglasses').width);
});

test('saved settings: only known props, no repeats, at most the limit; nothing = undefined', () => {
  assert.deepEqual(cleanFaceProps(['crown', 'crown', 'nope', 7, 'moustache']), ['crown', 'moustache']);
  assert.equal(cleanFaceProps(['nope']), undefined);
  assert.equal(cleanFaceProps('crown'), undefined);
  assert.equal(cleanFaceProps(undefined), undefined);
  assert.equal(cleanFaceProps(FACE_PROPS.map(p => p.id)).length, MAX_FACE_PROPS);
});

test('every prop has a Thai and English name and SVG art with a size', () => {
  assert.equal(new Set(FACE_PROPS.map(p => p.id)).size, FACE_PROPS.length);
  for (const prop of FACE_PROPS) {
    assert.ok(prop.name[0] && prop.name[1], prop.id);
    assert.match(prop.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="\d+" height="\d+"/, prop.id);
    assert.ok(propAspect(prop) > 0.2 && propAspect(prop) < 2, prop.id);
  }
});
