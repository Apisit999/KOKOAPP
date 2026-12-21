const assert = require('node:assert/strict');
const { test } = require('node:test');
const { AI_STYLES, GEMINI_ENDPOINT, MAX_AI_PHOTO_BYTES, closestAspectRatio, geminiStyleRequest, imageFromGeminiAnswer, isAiStyle, styleWithGemini, validGeminiKey } = require('../src/shared/ai-style.ts');

const KEY = 'AIzaSyD-test_key_000000000000000000000';
const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9]).toString('base64');
const answer = { candidates: [{ content: { parts: [{ text: 'Here you go' }, { inlineData: { mimeType: 'image/png', data: PNG_B64 } }] } }] };
const fakeFetch = (status, body, calls = []) => async (url, init) => { calls.push({ url, init }); return { ok: status >= 200 && status < 300, status, json: async () => body }; };

test('styles have Thai and English names and a prompt; unknown styles are refused', () => {
  assert.ok(AI_STYLES.length >= 5);
  for (const style of AI_STYLES) { assert.ok(style.name[0] && style.name[1] && style.prompt.length > 40, style.id); assert.equal(isAiStyle(style.id), true); }
  assert.equal(isAiStyle('ghibli'), false); assert.equal(isAiStyle(undefined), false);
});

test('key check: a Google AI Studio style key passes, junk does not', () => {
  assert.equal(validGeminiKey(KEY), true);
  for (const bad of ['', 'short', 'x'.repeat(80), 'AIza key with spaces 000000000000000', 42, null]) assert.equal(validGeminiKey(bad), false, String(bad));
});

test('the restyled picture keeps the photo shape', () => {
  assert.equal(closestAspectRatio(1920, 1080), '16:9');
  assert.equal(closestAspectRatio(1800, 1200), '3:2');
  assert.equal(closestAspectRatio(1200, 1800), '2:3');
  assert.equal(closestAspectRatio(1000, 1000), '1:1');
});

test('request: photo first, then the style prompt that keeps faces; image answer at 2K in the photo shape', () => {
  const body = geminiStyleRequest('QUJD', 'image/jpeg', 'anime', 1920, 1080);
  assert.deepEqual(body.contents[0].parts[0], { inline_data: { mime_type: 'image/jpeg', data: 'QUJD' } });
  assert.match(body.contents[0].parts[1].text, /anime/i);
  assert.match(body.contents[0].parts[1].text, /same faces/);
  assert.deepEqual(body.generationConfig, { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '16:9', imageSize: '2K' } });
});

test('answer: the first picture is taken (inlineData or inline_data); blocked or empty answers are errors', () => {
  assert.deepEqual(imageFromGeminiAnswer(answer), { mimeType: 'image/png', data: PNG_B64 });
  assert.deepEqual(imageFromGeminiAnswer({ candidates: [{ content: { parts: [{ inline_data: { mime_type: 'image/jpeg', data: 'QQ==' } }] } }] }), { mimeType: 'image/jpeg', data: 'QQ==' });
  assert.throws(() => imageFromGeminiAnswer({ promptFeedback: { blockReason: 'SAFETY' } }), { code: 'blocked' });
  assert.throws(() => imageFromGeminiAnswer({ candidates: [{ finishReason: 'IMAGE_SAFETY', content: { parts: [] } }] }), { code: 'blocked' });
  assert.throws(() => imageFromGeminiAnswer({ candidates: [{ content: { parts: [{ text: 'no picture' }] } }] }), { code: 'no_image' });
  assert.throws(() => imageFromGeminiAnswer({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'text/html', data: 'PGI+' } }] } }] }), { code: 'no_image' });
});

test('sending: key in the header only, to the Gemini endpoint; the picture bytes come back', async () => {
  const calls = [];
  const result = await styleWithGemini(fakeFetch(200, answer, calls), KEY, PHOTO, 'image/jpeg', 'cartoon', { width: 1800, height: 1200 });
  assert.equal(result.mimeType, 'image/png'); assert.deepEqual([...result.bytes], [0x89, 0x50, 0x4e, 0x47, 9, 9]);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, GEMINI_ENDPOINT);
  assert.equal(calls[0].init.headers['x-goog-api-key'], KEY);
  assert.ok(!calls[0].url.includes(KEY) && !calls[0].init.body.includes(KEY), 'key never in the URL or body');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(JSON.parse(calls[0].init.body).contents[0].parts[0].inline_data.data, Buffer.from(PHOTO).toString('base64'));
});

test('sending: bad key, quota, server error, offline, timeout and size give clear codes; nothing is sent without a key', async () => {
  const size = { width: 10, height: 10 };
  await assert.rejects(styleWithGemini(fakeFetch(403, {}), KEY, PHOTO, 'image/jpeg', 'comic', size), { code: 'bad_key' });
  await assert.rejects(styleWithGemini(fakeFetch(429, {}), KEY, PHOTO, 'image/jpeg', 'comic', size), { code: 'quota' });
  await assert.rejects(styleWithGemini(fakeFetch(500, {}), KEY, PHOTO, 'image/jpeg', 'comic', size), { code: 'failed' });
  await assert.rejects(styleWithGemini(async () => { throw new TypeError('fetch failed'); }, KEY, PHOTO, 'image/jpeg', 'comic', size), { code: 'offline' });
  await assert.rejects(styleWithGemini(async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); }, KEY, PHOTO, 'image/jpeg', 'comic', size), { code: 'timeout' });
  const calls = [];
  await assert.rejects(styleWithGemini(fakeFetch(200, answer, calls), 'nope', PHOTO, 'image/jpeg', 'comic', size), { code: 'no_key' });
  await assert.rejects(styleWithGemini(fakeFetch(200, answer, calls), KEY, new Uint8Array(MAX_AI_PHOTO_BYTES + 1), 'image/jpeg', 'comic', size), { code: 'too_large' });
  assert.equal(calls.length, 0);
});
