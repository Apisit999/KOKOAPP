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
    const page = await fetch(url); assert.equal(page.status, 200); assert.match(await page.text(), /KOKO Frames/);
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
