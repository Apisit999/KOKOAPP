const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { FtpReceiver } = require('../src/main/services/ftp-receiver.ts');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koko-ftp-'));
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const file = (name, bytes) => { const p = path.join(tmp, name); fs.writeFileSync(p, bytes); return p; };
// Async on purpose: the server lives in this process, so a blocking spawn would deadlock it.
const curl = (args) => new Promise(resolve => { const p = spawn('curl', ['-sS', '--max-time', '20', ...args]); let stdout = '', stderr = ''; p.stdout.on('data', d => { stdout += d; }); p.stderr.on('data', d => { stderr += d; }); p.on('close', status => resolve({ status, stdout, stderr })); });
const hasCurl = spawnSync('curl', ['--version']).status === 0;

async function withServer(run, importer) {
  const got = [];
  const server = new FtpReceiver(importer ?? (async (bytes, key) => { got.push({ bytes: Buffer.from(bytes), key }); }), 'secretpw');
  const { port } = await server.start([0], '127.0.0.1');
  try { await run(port, got, server); } finally { await server.stop(); }
}

test('a camera upload with the right password reaches the importer exactly once', { skip: !hasCurl }, async () => {
  await withServer(async (port, got, server) => {
    const r = await curl(['-T', file('a.jpg', jpeg), `ftp://koko:secretpw@127.0.0.1:${port}/DCIM/a.jpg`]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(got.length, 1);
    assert.deepEqual(got[0].bytes, jpeg);
    assert.match(got[0].key, /^[0-9a-f]{64}$/);
    assert.equal(server.status().receivedCount, 1);
  });
});

test('wrong password and wrong user are refused and nothing is imported', { skip: !hasCurl }, async () => {
  await withServer(async (port, got) => {
    assert.notEqual((await curl(['-T', file('b.jpg', jpeg), `ftp://koko:nope@127.0.0.1:${port}/b.jpg`])).status, 0);
    assert.notEqual((await curl(['-T', file('b.jpg', jpeg), `ftp://admin:secretpw@127.0.0.1:${port}/b.jpg`])).status, 0);
    assert.equal(got.length, 0);
  });
});

test('non-JPEG data is rejected, importer failures are reported, and listing shows nothing', { skip: !hasCurl }, async () => {
  await withServer(async (port, got) => {
    assert.notEqual((await curl(['-T', file('c.cr2', Buffer.from('RAW DATA NOT JPEG')), `ftp://koko:secretpw@127.0.0.1:${port}/c.cr2`])).status, 0);
    assert.equal(got.length, 0);
    const list = await curl([`ftp://koko:secretpw@127.0.0.1:${port}/`, '--list-only']);
    assert.equal(list.status, 0, list.stderr);
    assert.equal(list.stdout.trim(), '');
  });
  await withServer(async (port) => {
    assert.notEqual((await curl(['-T', file('d.jpg', jpeg), `ftp://koko:secretpw@127.0.0.1:${port}/d.jpg`])).status, 0);
  }, async () => { throw new Error('disk full'); });
});

test('commands before login are refused and the server closes after repeated bad passwords', async () => {
  await withServer(async (port) => {
    const socket = net.connect(port, '127.0.0.1');
    let text = '';
    socket.on('data', d => { text += d.toString(); });
    await new Promise(r => socket.once('connect', r));
    await new Promise(r => setTimeout(r, 100));
    socket.write('PWD\r\n');
    await new Promise(r => setTimeout(r, 150));
    assert.match(text, /530 Please log in/);
    for (let i = 0; i < 3; i++) { socket.write('USER koko\r\nPASS wrong\r\n'); await new Promise(r => setTimeout(r, 1000)); }
    assert.match(text, /421 Too many failed logins/);
    socket.destroy();
  });
});

test('stop() closes the port', async () => {
  const server = new FtpReceiver(async () => undefined, 'x');
  const { port } = await server.start([0], '127.0.0.1');
  await server.stop();
  await assert.rejects(new Promise((resolve, reject) => { const s = net.connect(port, '127.0.0.1', () => resolve(s.destroy())); s.on('error', reject); }));
});
