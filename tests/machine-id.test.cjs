const assert = require('node:assert/strict');
const { test } = require('node:test');
const { machineHash, resetMachineHashForTests } = require('../src/main/services/machine-id.ts');

test('machine hash is a salted SHA-256 of the MachineGuid, never the raw id', () => {
  resetMachineHashForTests();
  const guid = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const value = machineHash(() => guid);
  assert.match(value, /^[0-9a-f]{64}$/);
  assert.ok(!value.includes(guid.replace(/-/g, '')));
  resetMachineHashForTests();
  assert.equal(machineHash(() => guid.toUpperCase()), value, 'case does not change the hash');
});

test('an unreadable or malformed MachineGuid gives null instead of a fake id', () => {
  resetMachineHashForTests();
  assert.equal(machineHash(() => { throw new Error('access denied'); }), null);
  resetMachineHashForTests();
  assert.equal(machineHash(() => 'garbage'), null);
});

test('the real registry value can be read on this Windows machine', { skip: process.platform !== 'win32' }, () => {
  resetMachineHashForTests();
  assert.match(machineHash() ?? '', /^[0-9a-f]{64}$/);
});
