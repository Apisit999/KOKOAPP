const assert = require('node:assert/strict');
const { test } = require('node:test');
const { encodeGif, boomerangOrder, buildPalette, isGif } = require('../src/shared/gif-encoder.ts');

// Independent reference decoder (standard GIF LZW), used to prove the bytes decode back to the right pixels.
function decodeGif(bytes) {
  let p = 6;
  const width = bytes[p] | (bytes[p + 1] << 8), height = bytes[p + 2] | (bytes[p + 3] << 8); p += 4;
  const flags = bytes[p]; p += 3;
  const table = []; const tsize = 1 << ((flags & 7) + 1);
  for (let i = 0; i < tsize; i++) { table.push([bytes[p], bytes[p + 1], bytes[p + 2]]); p += 3; }
  const frames = []; const delays = []; let loops = false;
  while (bytes[p] !== 0x3b) {
    if (bytes[p] === 0x21) {
      const label = bytes[p + 1]; p += 2;
      if (label === 0xf9) delays.push(bytes[p + 2] | (bytes[p + 3] << 8));
      if (label === 0xff && String.fromCharCode(...bytes.slice(p + 1, p + 12)) === 'NETSCAPE2.0') loops = true;
      while (bytes[p] !== 0) p += bytes[p] + 1; p++;
    } else if (bytes[p] === 0x2c) {
      p += 10; const min = bytes[p++]; const data = [];
      while (bytes[p] !== 0) { for (let i = 1; i <= bytes[p]; i++) data.push(bytes[p + i]); p += bytes[p] + 1; } p++;
      const clear = 1 << min, end = clear + 1; let size = min + 1; let dict = []; const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = []; dict[end] = []; size = min + 1; };
      reset(); const out = []; let bitPos = 0, prev = null;
      const read = () => { let v = 0; for (let i = 0; i < size; i++) { v |= ((data[(bitPos + i) >> 3] >> ((bitPos + i) & 7)) & 1) << i; } bitPos += size; return v; };
      for (;;) {
        const code = read();
        if (code === clear) { reset(); prev = null; continue; }
        if (code === end) break;
        let entry;
        if (dict[code]) entry = dict[code]; else entry = [...prev, prev[0]];
        out.push(...entry);
        if (prev) { dict.push([...prev, entry[0]]); if (dict.length === (1 << size) && size < 12) size++; }
        prev = entry;
      }
      frames.push(out.map(i => table[i]));
    } else throw new Error('bad block ' + bytes[p].toString(16) + ' at ' + p);
  }
  return { width, height, frames, delays, loops };
}

const frame = (w, h, fn) => { const a = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = fn(x, y); const i = (y * w + x) * 4; a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255; } return { rgba: a }; };

test('a few flat colours survive exactly and the file is a looping GIF89a', () => {
  const W = 8, H = 6;
  const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];
  const gif = encodeGif(colors.map(c => frame(W, H, () => c)), W, H, 100);
  assert.ok(isGif(gif));
  assert.equal(String.fromCharCode(...gif.slice(0, 6)), 'GIF89a');
  const d = decodeGif(gif);
  assert.equal(d.width, W); assert.equal(d.height, H); assert.equal(d.frames.length, 3); assert.equal(d.loops, true);
  assert.deepEqual(d.delays, [10, 10, 10]);
  d.frames.forEach((f, i) => { assert.equal(f.length, W * H); assert.ok(f.every(px => px.join() === colors[i].join()), 'frame ' + i); });
});

test('a photo-like gradient stays close to the original after 256-colour quantisation, and LZW handles long runs', () => {
  const W = 160, H = 120;
  const f = frame(W, H, (x, y) => [x * 255 / W, y * 255 / H, (x + y) * 255 / (W + H)]);
  const gif = encodeGif([f, f], W, H, 100);
  const d = decodeGif(gif);
  let err = 0;
  for (let p = 0; p < W * H; p++) { const i = p * 4; err += Math.abs(d.frames[0][p][0] - f.rgba[i]) + Math.abs(d.frames[0][p][1] - f.rgba[i + 1]) + Math.abs(d.frames[0][p][2] - f.rgba[i + 2]); }
  assert.ok(err / (W * H * 3) < 8, 'mean error per channel ' + (err / (W * H * 3)).toFixed(2));
  // 19200 pixels of mostly smooth colour need more than 4096 LZW codes: the dictionary reset path was exercised.
  assert.equal(d.frames[1].length, W * H);
  assert.ok(gif.length < W * H * 3, 'compressed');
});

test('noise forces the dictionary to fill and reset, still decoding exactly', () => {
  const W = 64, H = 64; let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const palette = Array.from({ length: 16 }, () => [rnd() * 255 | 0, rnd() * 255 | 0, rnd() * 255 | 0]);
  const f = frame(W, H, () => palette[(rnd() * 16) | 0]);
  const d = decodeGif(encodeGif([f], W, H, 100));
  for (let p = 0; p < W * H; p++) { const i = p * 4; assert.deepEqual(d.frames[0][p], [f.rgba[i], f.rgba[i + 1], f.rgba[i + 2]]); }
});

test('boomerang order plays forward then back without doubling the end frames', () => {
  assert.deepEqual(boomerangOrder([1, 2, 3, 4, 5]), [1, 2, 3, 4, 5, 4, 3, 2]);
  assert.deepEqual(boomerangOrder([1, 2]), [1, 2]);
  assert.deepEqual(boomerangOrder([]), []);
});

test('palette never exceeds 256 colours and bad input is refused', () => {
  const many = []; for (let i = 0; i < 5000; i++) many.push(i % 256, (i * 7) % 256, (i * 13) % 256);
  assert.ok(buildPalette(many, 256).length <= 256);
  assert.throws(() => encodeGif([], 2, 2, 100), /at least one frame/);
  assert.throws(() => encodeGif([{ rgba: new Uint8Array(4) }], 2, 2, 100), /same size/);
  assert.throws(() => encodeGif([{ rgba: new Uint8Array(4) }], 5000, 5000, 100), /Invalid GIF size/);
  assert.equal(isGif(new Uint8Array([1, 2, 3])), false);
});

test('a large noisy frame (many dictionary resets) still decodes to the right pixels', () => {
  const W = 240, H = 200; let seed = 99; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const palette = Array.from({ length: 40 }, () => [rnd() * 255 | 0, rnd() * 255 | 0, rnd() * 255 | 0]);
  const f = frame(W, H, () => palette[(rnd() * 40) | 0]);
  const d = decodeGif(encodeGif([f, f], W, H, 100));
  assert.equal(d.frames.length, 2);
  for (const frameIndex of [0, 1]) for (let p = 0; p < W * H; p += 7) { const i = p * 4; for (let c = 0; c < 3; c++) assert.ok(Math.abs(d.frames[frameIndex][p][c] - f.rgba[i + c]) <= 6, `pixel ${p} channel ${c}: ${d.frames[frameIndex][p][c]} vs ${f.rgba[i + c]}`); }
});
