const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createServer } = require('node:http');
const { shutterBase, triggerShutter, DEFAULT_SHUTTER_URL } = require('../src/main/services/remote-shutter.ts');

test('remote shutter: only http on this computer is accepted, normalised to a bare origin', () => {
  assert.equal(shutterBase(DEFAULT_SHUTTER_URL), 'http://127.0.0.1:5513');
  assert.equal(shutterBase(' http://localhost:5513/ '), 'http://localhost:5513');
  assert.equal(shutterBase('http://[::1]:8080'), 'http://[::1]:8080');
  for (const bad of ['http://192.168.1.20:5513', 'https://127.0.0.1:5513', 'http://127.0.0.1:5513/capture', 'http://127.0.0.1:5513/?CMD=x', 'http://user:pw@127.0.0.1:5513', 'file:///C:/x', 'not a url', 42, null, 'http://127.0.0.1.evil.com:5513']) {
    assert.equal(shutterBase(bad), null, String(bad));
  }
});

test('remote shutter: sends one Capture command to a fake digiCamControl web server', async () => {
  const hits = [];
  const server = createServer((req, res) => { hits.push(req.url); res.end('OK'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await triggerShutter(`http://127.0.0.1:${server.address().port}`);
    assert.deepEqual(hits, ['/?CMD=Capture']);
  } finally { server.close(); }
});

test('remote shutter: clear errors when the address is bad, nothing is listening, it refuses, or it hangs', async () => {
  await assert.rejects(triggerShutter('http://10.0.0.5:5513'), e => e.code === 'invalid_url');
  const closed = createServer(); await new Promise(resolve => closed.listen(0, '127.0.0.1', resolve));
  const port = closed.address().port; await new Promise(resolve => closed.close(resolve));
  await assert.rejects(triggerShutter(`http://127.0.0.1:${port}`), e => e.code === 'not_running');
  await assert.rejects(triggerShutter(DEFAULT_SHUTTER_URL, async () => ({ ok: false, status: 500 })), e => e.code === 'refused');
  const hang = (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const started = Date.now();
  await assert.rejects(triggerShutter(DEFAULT_SHUTTER_URL, (url, init) => { setTimeout(() => init.signal.dispatchEvent(new Event('abort')), 0); return hang(url, init); }), e => ['timeout', 'not_running'].includes(e.code));
  assert.ok(Date.now() - started < 5000);
});
