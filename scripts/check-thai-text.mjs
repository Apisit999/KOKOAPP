// Lists Thai-mode UI strings (the `th ? '...'` side) that still contain English words, so the Thai screens read as Thai.
// Names people know as-is (QR, PIN, USB, Wi-Fi, brand names, file types) are allowed. Exit code 1 when anything is found.
// Usage: node scripts/check-thai-text.mjs [--all]   (--all also prints every hit, not just the count per file)
import fs from 'node:fs';
import path from 'node:path';

const ALLOWED = new Set(['English', 'Gemini', 'API', 'QR', 'PIN', 'USB', 'LAN', 'Wi-Fi', 'WiFi', 'PNG', 'JPEG', 'JPG', 'GIF', 'MP4', 'WebM', 'ZIP', 'JSON', 'CSV', 'PDF', 'PDPA', 'LINE',
  'Keepsake', 'Studio', 'Box', 'KOKO', 'MEMORY', 'Windows', 'Mac', 'macOS', 'Canon', 'Nikon', 'Sony', 'EOS', 'Webcam', 'Utility', 'digiCamControl', 'Cloudflare',
  'Tunnel', 'Android', 'iPhone', 'iPad', 'Google', 'Epson', 'DNP', 'Facebook', 'Instagram', 'TikTok', 'Boomerang', 'HDMI', 'FTP', 'COM', 'ESC', 'POS', 'Esc',
  'Enter', 'Ctrl', 'Shift', 'Alt', 'Tab', 'Space', 'ID', 'URL', 'IP', 'AI', 'SD', 'RAW', 'LUT', 'Glam', 'mm', 'px', 'fps', 'MB', 'GB', 'KB', 'Free', 'Pro', 'Booth',
  'th-TH', 'json', 'png', 'woff', 'woff2', 'ttf', 'otf', 'WAV', 'OGG', 'MP3', 'SHA-', 'cube', 'Photoshop', 'Lightroom', 'Canva', 'Premiere', 'Homebrew', 'brew', 'install',
  'gphoto', 'gphoto2', 'Terminal', 'Fujifilm', 'gmail', 'com', 'kokomemory', 'Firewall', 'DSLR', 'DaVinci', 'Page', 'Down', 'recovery-quarantine',
  // folder names the app creates on disk (the owner looks for them by this name)
  'Guestbook',
  // labels inside other programs that the text tells the owner to click (digiCamControl, macOS, printer buttons)
  'Settings', 'Webserver', 'Use', 'web', 'server', 'Image', 'Capture', 'Photos', 'Passive', 'Feed']);
const dir = path.resolve(process.argv[1], '../../src/renderer');
const showAll = process.argv.includes('--all');
const thaiSide = /\bth\s*\?\s*(['`])((?:\\.|(?!\1).)*)\1/g;

/** Removes ${...} parts (code, not words), even when they hold nested braces or quotes. */
function stripCode(text) {
  let out = '', depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (depth === 0 && text[i] === '$' && text[i + 1] === '{') { depth = 1; i++; out += ' '; continue; }
    if (depth > 0) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; continue; }
    out += text[i];
  }
  return out;
}
let total = 0;
for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.tsx'))) {
  const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/);
  const hits = [];
  lines.forEach((line, index) => {
    for (const match of line.matchAll(thaiSide)) {
      const text = stripCode(match[2]).replace(/https?:\/\/\S+/g, ' ');
      const words = (text.match(/[A-Za-z][A-Za-z-]{2,}/g) ?? []).filter(word => !ALLOWED.has(word));
      if (words.length) hits.push(`${file}:${index + 1}  ${words.join(', ')}  «${match[2].slice(0, 70)}»`);
    }
  });
  if (!hits.length) continue;
  total += hits.length;
  console.log(`${file}: ${hits.length}`);
  if (showAll) for (const hit of hits) console.log('  ' + hit);
}
console.log(`total: ${total}`);
process.exit(total ? 1 : 0);
