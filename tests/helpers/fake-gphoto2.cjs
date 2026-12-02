// Stand-in for gphoto2 in tests. Behaviour comes from the JSON file named by FAKE_GPHOTO_STATE:
// { camera: 'Canon EOS 600D' | null, claim: bool, captureFails: bool, shots: ['IMG_1.JPG', ...] (shot on the camera, picked up by wait-event) }
// Every call is appended to the state's log file (FAKE_GPHOTO_STATE + '.log').
const fs = require('node:fs');
const path = require('node:path');

const stateFile = process.env.FAKE_GPHOTO_STATE;
const read = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(`${stateFile}.log`, `${args[0]}\n`);
const state = read();
const pattern = args[args.indexOf('--filename') + 1];
const save = name => {
  const ext = path.extname(name).slice(1);
  const file = pattern.replace('%f', path.basename(name, path.extname(name))).replace('%C', ext);
  fs.writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]));
  console.log(`Saving file as ${file}`);
};

if (args[0] === '--auto-detect') {
  console.log('Model                          Port');
  console.log('----------------------------------------------------------');
  if (state.camera) console.log(`${state.camera}                usb:020,007`);
  process.exit(0);
}
if (state.claim) {
  console.error('*** Error (-53: \'Could not claim the USB device\') ***');
  process.exit(1);
}
if (args[0] === '--capture-image-and-download') {
  if (state.captureFails) { console.error('*** Error: Out of Focus ***'); process.exit(1); }
  save(`capt${String(Date.now()).slice(-4)}.jpg`);
  if (state.raw) save('capt0001.cr2');
  process.exit(0);
}
if (args[0].startsWith('--wait-event-and-download')) {
  const shots = state.shots ?? [];
  if (shots.length) {
    shots.forEach(save);
    fs.writeFileSync(stateFile, JSON.stringify({ ...state, shots: [] }));
    process.exit(0);
  }
  setTimeout(() => process.exit(0), 300);
  return;
}
console.error(`unknown ${args.join(' ')}`);
process.exit(2);
