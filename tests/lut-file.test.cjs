const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateStoredLut, parseLutFile, MAX_STORED_LUTS } = require('../src/shared/lut-file.ts');
const data2 = Buffer.alloc(2 ** 3 * 3, 7).toString('base64');

test('stored LUTs: well-formed entries pass, anything else is refused', () => {
  assert.deepEqual(validateStoredLut({ id: 'ab12', name: ' Warm ', size: 2, data: data2 }), { id: 'ab12', name: 'Warm', size: 2, data: data2 });
  assert.throws(() => validateStoredLut({ id: '../x', name: 'a', size: 2, data: data2 }), /id/);
  assert.throws(() => validateStoredLut({ id: 'a', name: '', size: 2, data: data2 }), /name/);
  assert.throws(() => validateStoredLut({ id: 'a', name: 'a', size: 65, data: data2 }), /size/);
  assert.throws(() => validateStoredLut({ id: 'a', name: 'a', size: 3, data: data2 }), /data/, 'data must match the size');
});

test('the LUT file keeps good entries, skips damaged ones and duplicates, and is capped', () => {
  const good = { id: 'a', name: 'A', size: 2, data: data2 };
  assert.deepEqual(parseLutFile(JSON.stringify({ luts: [good, { id: 'b' }, good] })).map(x => x.id), ['a']);
  assert.deepEqual(parseLutFile('not json'), []);
  const many = Array.from({ length: 20 }, (_, i) => ({ ...good, id: 'x' + i }));
  assert.equal(parseLutFile(JSON.stringify({ luts: many })).length, MAX_STORED_LUTS);
});
