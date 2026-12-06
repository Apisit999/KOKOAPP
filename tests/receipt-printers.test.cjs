const assert = require('node:assert/strict');
const { test } = require('node:test');
const { sendToWindowsPrinter, sendToSerialPrinter, listWindowsPrinters, listSerialPorts, sendReceipt } = require('../src/main/services/receipt-printers.ts');

const bytes = new Uint8Array([0x1b, 0x40, 0x41, 0x0a, 0x1d, 0x56, 0x42, 3]);

test('windows printer: name goes in an env var, bytes go through stdin as base64, the script text never contains the name', async () => {
  let call;
  await sendToWindowsPrinter('EPSON TM-T82X "quote"; Remove-Item *', bytes, async (file, args, options) => { call = { file, args, options }; return ''; }, 'win32');
  assert.equal(call.file, 'powershell.exe');
  assert.equal(call.options.env.KOKO_RECEIPT_PRINTER, 'EPSON TM-T82X "quote"; Remove-Item *');
  assert.deepEqual([...Buffer.from(call.options.input, 'base64')], [...bytes]);
  const script = Buffer.from(call.args[call.args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
  assert.ok(script.includes('RAW') && script.includes('WritePrinter'));
  assert.ok(!script.includes('Remove-Item'), 'the printer name is data, not code');
});

test('windows printer: empty or control-character names are refused', async () => {
  const exec = async () => { throw new Error('must not run'); };
  await assert.rejects(sendToWindowsPrinter('', bytes, exec, 'win32'), /Invalid printer name/);
  await assert.rejects(sendToWindowsPrinter('a\nb', bytes, exec, 'win32'), /Invalid printer name/);
});

test('serial printer: only COMn ports and known baud rates; sets the port up, then writes the bytes', async () => {
  const exec = async () => '';
  const write = async () => { throw new Error('must not run'); };
  await assert.rejects(sendToSerialPrinter('C:\\evil', bytes, {}, exec, write, 'win32'), /Invalid COM port/);
  await assert.rejects(sendToSerialPrinter('COM3', bytes, { baud: 1 }, exec, write, 'win32'), /baud/);
  const seen = [];
  await sendToSerialPrinter('COM7', bytes, { baud: 115200 }, async (file, args) => { seen.push([file, ...args]); return ''; }, async (path, data) => { seen.push([path, data.length]); }, 'win32');
  assert.deepEqual(seen[0], ['mode.com', 'COM7', 'BAUD=115200', 'PARITY=n', 'DATA=8', 'STOP=1']);
  assert.deepEqual(seen[1], ['\\\\.\\COM7', bytes.length]);
});

test('lists: one printer (PowerShell prints a bare string) and many both work; junk is dropped', async () => {
  assert.deepEqual(await listWindowsPrinters(async () => '"POS-80"', 'win32'), ['POS-80']);
  assert.deepEqual(await listWindowsPrinters(async () => '["A","B"]', 'win32'), ['A', 'B']);
  assert.deepEqual(await listWindowsPrinters(async () => '', 'win32'), []);
  assert.deepEqual(await listSerialPorts(async () => '["COM10","COM3","evil"]', 'win32'), ['COM3', 'COM10']);
});

test('sendReceipt: unknown printer types are rejected', async () => {
  await assert.rejects(sendReceipt({ kind: 'carrier-pigeon' }, bytes), /Unknown receipt printer type/);
});

test('windows printer (real PowerShell): the raw-print script compiles and fails cleanly for a printer that does not exist', { skip: process.platform !== 'win32' }, async () => {
  await assert.rejects(sendToWindowsPrinter('KOKO-NO-SUCH-PRINTER-9f3', bytes), /Could not open printer/);
});

test('printer status: the three status bytes map to paper out, cover open, offline, low paper or ok; no answer means unknown', () => {
  const { parsePrinterStatus } = require('../src/main/services/receipt-printers.ts');
  assert.equal(parsePrinterStatus(Uint8Array.of(0x12, 0x12, 0x12)).state, 'ok');
  assert.equal(parsePrinterStatus(Uint8Array.of(0x12, 0x12, 0x72)).state, 'paper-out');
  assert.equal(parsePrinterStatus(Uint8Array.of(0x12, 0x12, 0x1e)).state, 'paper-low');
  assert.equal(parsePrinterStatus(Uint8Array.of(0x12, 0x16, 0x12)).state, 'cover-open');
  assert.equal(parsePrinterStatus(Uint8Array.of(0x12, 0x52, 0x12)).state, 'error');
  assert.equal(parsePrinterStatus(Uint8Array.of(0x1a, 0x12, 0x12)).state, 'offline');
  assert.equal(parsePrinterStatus(Uint8Array.of(0x12)).state, 'unknown');
});

test('printer status over a socket: a fake printer that answers, one that stays silent, and one that is not there', async () => {
  const { createServer } = require('node:net');
  const { queryNetworkPrinterStatus } = require('../src/main/services/receipt-printers.ts');
  let asked = Buffer.alloc(0);
  const talker = createServer(socket => socket.on('data', chunk => { asked = Buffer.concat([asked, chunk]); if (asked.length >= 9) socket.write(Buffer.from([0x12, 0x12, 0x72])); }));
  const mute = createServer(() => undefined);
  await Promise.all([new Promise(r => talker.listen(0, '127.0.0.1', r)), new Promise(r => mute.listen(0, '127.0.0.1', r))]);
  try {
    assert.equal((await queryNetworkPrinterStatus('127.0.0.1', { port: talker.address().port })).state, 'paper-out');
    assert.deepEqual([...asked], [0x10, 0x04, 0x01, 0x10, 0x04, 0x02, 0x10, 0x04, 0x04]);
    assert.equal((await queryNetworkPrinterStatus('127.0.0.1', { port: mute.address().port, timeoutMs: 200 })).state, 'unknown');
    const closed = createServer(); await new Promise(r => closed.listen(0, '127.0.0.1', r)); const port = closed.address().port; await new Promise(r => closed.close(r));
    assert.equal((await queryNetworkPrinterStatus('127.0.0.1', { port, timeoutMs: 500 })).state, 'unreachable');
  } finally { talker.close(); mute.close(); }
});

test('macOS: receipts go to CUPS as raw bytes, printers come from lpstat, serial ports from /dev/cu.*', async () => {
  const bytes = Uint8Array.from([0x1b, 0x40, 0x41]);
  const calls = [];
  const exec = async (file, args, options) => { calls.push({ file, args, input: options.input }); return file === 'lpstat' ? 'EPSON_TM_T82X\nXP-58\n' : ''; };
  await sendToWindowsPrinter('EPSON_TM_T82X', bytes, exec, 'darwin');
  assert.deepEqual(calls[0].file, 'lp');
  assert.deepEqual(calls[0].args, ['-d', 'EPSON_TM_T82X', '-o', 'raw', '-t', 'Keepsake receipt'], 'no shell: the name is one argument');
  assert.deepEqual([...calls[0].input], [...bytes], 'the bytes themselves, not base64');
  assert.deepEqual(await listWindowsPrinters(exec, 'darwin'), ['EPSON_TM_T82X', 'XP-58']);
  assert.deepEqual(await listSerialPorts(exec, 'darwin', async () => ['cu.usbserial-1410', 'tty.usbserial-1410', 'cu.debug-console', 'disk0', 'cu.Bluetooth-Incoming-Port']), ['/dev/cu.Bluetooth-Incoming-Port', '/dev/cu.usbserial-1410']);
  const written = [];
  await sendToSerialPrinter('/dev/cu.usbserial-1410', bytes, { baud: 19200 }, exec, async (path, data) => { written.push(path); }, 'darwin');
  assert.deepEqual(calls.at(-1).args, ['-f', '/dev/cu.usbserial-1410', '19200', 'cs8', '-cstopb', '-parenb']);
  assert.deepEqual(written, ['/dev/cu.usbserial-1410']);
  await assert.rejects(sendToSerialPrinter('/etc/passwd', bytes, {}, exec, async () => undefined, 'darwin'), /Invalid serial port/);
  await assert.rejects(sendToSerialPrinter('COM3', bytes, {}, exec, async () => undefined, 'darwin'), /Invalid serial port/);
});
