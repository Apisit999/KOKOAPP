const assert = require('node:assert/strict');
const { test } = require('node:test');
const { TabletFrameServer } = require('../src/main/services/tablet-frame-server.ts');

const frames = [
  { id: 'a', name: 'Wedding <b>', count: 3, title: 'Day', background: '#ffffff', frame: '#d6b36a', video: false },
  { id: 'b', name: 'Party', count: 1, title: '', background: 'url(javascript:alert(1))', frame: 'red;x', video: true }
];
async function run(fn, over = {}) {
  let active = 'a'; const chosen = [];
  const server = new TabletFrameServer({ list: () => frames, activeId: () => active, choose: id => { if (!frames.some(f => f.id === id)) return false; active = id; chosen.push(id); return true; }, ...over });
  const status = await server.start(0, '127.0.0.1', '127.0.0.1');
  const base = status.url.replace(/\/f\/.*/, '');
  try { await fn({ url: status.url, base, server, chosen }); } finally { await server.stop(); }
}

test('the page and list need the secret token; the list is sanitised', async () => {
  await run(async ({ url, base }) => {
    assert.equal((await fetch(`${base}/f/wrongtoken/list`)).status, 404);
    assert.equal((await fetch(`${base}/`)).status, 404);
    const page = await fetch(url); assert.equal(page.status, 200); assert.match(await page.text(), /Keepsake Frames/);
    const data = await (await fetch(`${url}/list`)).json();
    assert.equal(data.activeId, 'a'); assert.equal(data.frames.length, 2);
    assert.equal(data.frames[1].background, '#ffffff', 'a non-hex colour falls back');
    assert.equal(data.frames[1].frame, '#d6b36a');
  });
});

test('choosing a known frame switches the booth, unknown or malformed requests do not', async () => {
  await run(async ({ url, server, chosen }) => {
    const post = (body) => fetch(`${url}/choose`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal((await post(JSON.stringify({ id: 'b' }))).status, 200);
    assert.deepEqual(chosen, ['b']); assert.equal(server.status().chosenCount, 1);
    assert.equal((await (await fetch(`${url}/list`)).json()).activeId, 'b');
    assert.equal((await post(JSON.stringify({ id: 'zzz' }))).status, 404);
    assert.equal((await post('{nope')).status, 400);
    assert.equal((await post(JSON.stringify({ id: 'x'.repeat(5000) }))).status, 413);
    assert.equal((await fetch(`${url}/choose`)).status, 405);
    assert.deepEqual(chosen, ['b']);
  });
});

test('stop() ends access and the token changes on restart', async () => {
  const server = new TabletFrameServer({ list: () => [], activeId: () => null, choose: () => false });
  const first = (await server.start(0, '127.0.0.1', '127.0.0.1')).url;
  await server.stop();
  const second = (await server.start(0, '127.0.0.1', '127.0.0.1')).url;
  assert.notEqual(first.split('/f/')[1], second.split('/f/')[1]);
  await server.stop();
  await assert.rejects(fetch(second));
});

test('a frame preview is served as a real JPEG by position; bad previews and indexes give 404', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 0xff, 0xd9]);
  const withPreview = [
    { id: 'a', name: 'A', count: 2, title: '', background: '#fff', frame: '#000', video: false, preview: 'data:image/jpeg;base64,' + jpeg.toString('base64') },
    { id: 'b', name: 'B', count: 1, title: '', background: '#fff', frame: '#000', video: false, preview: 'data:image/png;base64,AAAA' }
  ];
  await run(async ({ url }) => {
    const list = await (await fetch(`${url}/list`)).json();
    assert.ok(list.frames[0].preview, 'first frame announces a picture');
    assert.equal(list.frames[1].preview, '', 'a non-JPEG preview is not announced');
    const res = await fetch(`${url}/p/0`);
    assert.equal(res.status, 200); assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), jpeg);
    assert.equal((await fetch(`${url}/p/1`)).status, 404);
    assert.equal((await fetch(`${url}/p/7`)).status, 404);
  }, { list: () => withPreview });
});
