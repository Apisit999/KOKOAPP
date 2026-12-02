// Run on macOS CI after `brew install gphoto2`: the real gphoto2 is found where KOKO looks, and its
// --auto-detect output (no camera on the runner) parses as "no camera" instead of a bogus model.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { findGphoto2, parseAutoDetect } = require('../src/main/services/camera-gphoto.ts');

const command = findGphoto2();
assert.ok(command, 'gphoto2 not found in /opt/homebrew/bin, /usr/local/bin or /opt/local/bin');
const output = execFileSync(command, ['--auto-detect'], { encoding: 'utf8', env: { ...process.env, LANG: 'C', LC_ALL: 'C' } });
console.log(`${command}\n${output}`);
assert.match(output, /^-{5,}/m, 'auto-detect header changed');
assert.equal(parseAutoDetect(output), null);
console.log('gphoto2 smoke OK');
