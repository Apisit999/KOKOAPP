import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { lanAddress } from './phone-camera-server.ts';

/** preview: optional small JPEG of the real frame (data URL) rendered by the window. */
export type FrameChoice = { id: string; name: string; count: number; title: string; background: string; frame: string; video: boolean; preview?: string };
const PREVIEW_PREFIX = 'data:image/jpeg;base64,';
export const MAX_PREVIEW_CHARS = 600_000;
export const validPreview = (value: unknown): value is string => typeof value === 'string' && value.startsWith(PREVIEW_PREFIX) && value.length <= MAX_PREVIEW_CHARS;
export type TabletFrameStatus = { enabled: boolean; url: string | null; chosenCount: number; lastError: string | null };
export type TabletFrameDeps = {
  list(): FrameChoice[];
  activeId(): string | null;
  /** Returns false when the frame no longer exists. */
  choose(id: string): boolean;
};

const COLOR = /^#[0-9a-fA-F]{3,8}$/;
const safeColor = (value: string, fallback: string) => (COLOR.test(value) ? value : fallback);

const PAGE = `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>Keepsake Frames</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#111;color:#f5efe4;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:28px 20px 40px;-webkit-tap-highlight-color:transparent}
h1{margin:0 0 6px;text-align:center;font-size:clamp(24px,4vw,40px);font-weight:600}p.sub{margin:0 0 24px;text-align:center;color:#c9c0ae;font-size:clamp(15px,2vw,20px)}
#grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:18px;max-width:1100px;margin:0 auto}
.card{border:3px solid transparent;border-radius:18px;padding:0;background:#1b1b1b;color:inherit;font:inherit;cursor:pointer;overflow:hidden;text-align:center;min-height:44px}
.card img.shot{display:block;width:calc(100% - 28px);margin:14px;border-radius:10px;aspect-ratio:3/4;object-fit:contain;background:transparent}
.card .art{aspect-ratio:3/4;margin:14px;border-radius:10px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:14px;border:6px solid}
.card .t{font-size:17px;font-weight:700;line-height:1.25;overflow-wrap:anywhere}.card .c{font-size:14px;opacity:.75}
.card .n{padding:0 12px 16px;font-size:18px;font-weight:600}
.card.on{border-color:#d9c9a3;box-shadow:0 0 0 4px #d9c9a355}.card.on .n::after{content:' ✓';color:#9be3a8}
#msg{text-align:center;margin:18px 0 0;min-height:1.4em;color:#9be3a8;font-size:18px}#msg.bad{color:#ff9d9d}
</style></head><body><h1 id="h"></h1><p class="sub" id="s"></p><div id="grid" role="list"></div><p id="msg" role="status"></p>
<script>
(function(){
var th=(navigator.language||'th').toLowerCase().indexOf('th')===0,base=location.pathname.replace(/\\/$/,'');
var T={h:th?'เลือกกรอบภาพของคุณ':'Choose your frame',s:th?'แตะกรอบที่ชอบ แล้วกลับไปที่ตู้ถ่ายรูปได้เลย':'Tap the frame you like, then step up to the booth.',photos:th?' ภาพ':' photos',photo:th?' ภาพ':' photo',video:th?'วิดีโอ':'Video',ok:th?'เลือกแล้ว':'Selected',bad:th?'เลือกไม่สำเร็จ ลองอีกครั้ง':'Could not select. Try again.',none:th?'ยังไม่มีกรอบ ให้เจ้าหน้าที่สร้างเทมเพลตก่อน':'No frames yet. Ask the attendant to create a template.'};
document.getElementById('h').textContent=T.h;document.getElementById('s').textContent=T.s;
var grid=document.getElementById('grid'),msg=document.getElementById('msg'),sig='';
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
function render(d){
  var key=JSON.stringify(d);if(key===sig)return;sig=key;grid.textContent='';
  if(!d.frames.length){grid.appendChild(el('p','sub',T.none));return;}
  d.frames.forEach(function(f){
    var b=el('button','card'+(f.id===d.activeId?' on':''));b.type='button';b.setAttribute('role','listitem');
    if(f.preview){var im=el('img','shot');im.src=base+'/p/'+f.index+'?v='+f.preview;im.alt='';b.appendChild(im);}
    else{var art=el('div','art');art.style.background=f.background;art.style.borderColor=f.frame;
    art.style.color=/^#(f|e|d|c)/i.test(f.background)?'#222':'#fff';
    art.appendChild(el('div','t',f.title||f.name));art.appendChild(el('div','c',f.video?T.video:f.count+(f.count===1?T.photo:T.photos)));
    b.appendChild(art);}
    b.appendChild(el('div','n',f.name+(f.preview?' · '+(f.video?T.video:f.count+(f.count===1?T.photo:T.photos)):'')));
    b.onclick=function(){fetch(base+'/choose',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:f.id})}).then(function(r){if(!r.ok)throw 0;msg.className='';msg.textContent=T.ok+': '+f.name;load();}).catch(function(){msg.className='bad';msg.textContent=T.bad;});};
    grid.appendChild(b);
  });
}
function load(){fetch(base+'/list',{cache:'no-store'}).then(function(r){return r.json();}).then(render).catch(function(){});}
load();setInterval(load,4000);
})();
</script></body></html>`;

/**
 * LAN page for an iPad/tablet next to the booth: guests tap a frame and the booth switches to it for the next round.
 * Same trust model as the phone camera: a secret token in the URL (shown as a QR code in settings), same Wi-Fi only.
 */
export class TabletFrameServer {
  private server: http.Server | null = null;
  private token = '';
  private url: string | null = null;
  private chosen = 0;
  private lastError: string | null = null;
  private readonly deps: TabletFrameDeps;

  constructor(deps: TabletFrameDeps) { this.deps = deps; }

  async start(port = 0, host = '0.0.0.0', addressOverride?: string | null): Promise<TabletFrameStatus> {
    await this.stop();
    this.token = randomBytes(18).toString('base64url'); this.chosen = 0; this.lastError = null;
    const server = http.createServer((request, response) => { void this.handle(request, response); });
    server.requestTimeout = 15_000;
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => { server.off('error', reject); resolve(); }); });
    server.on('error', error => { this.lastError = error.message; });
    this.server = server;
    const bound = (server.address() as { port: number }).port;
    const address = addressOverride === undefined ? lanAddress() : addressOverride;
    this.url = address ? `http://${address}:${bound}/f/${this.token}` : null;
    if (!this.url) this.lastError = 'No Wi-Fi/LAN address found. Connect this computer to the same network as the tablet.';
    return this.status();
  }

  async stop(): Promise<TabletFrameStatus> {
    const server = this.server;
    this.server = null; this.url = null; this.token = '';
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections?.(); });
    return this.status();
  }

  status(): TabletFrameStatus { return { enabled: this.server !== null, url: this.url, chosenCount: this.chosen, lastError: this.lastError }; }

  private tokenMatches(candidate: string) {
    const a = Buffer.from(candidate); const b = Buffer.from(this.token);
    return a.length === b.length && b.length > 0 && timingSafeEqual(a, b);
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const send = (code: number, body: string, type = 'text/plain; charset=utf-8') => {
      response.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      response.end(body);
    };
    try {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname;
      const match = /^\/f\/([A-Za-z0-9_-]+)(?:\/(list|choose)|\/p\/(\d{1,3}))?\/?$/.exec(path);
      if (!match || !this.tokenMatches(match[1])) { send(404, 'Not found'); return; }
      if (match[3] !== undefined) {
        const frame = this.deps.list()[Number(match[3])];
        if (request.method !== 'GET' || !frame || !validPreview(frame.preview)) { send(404, 'Not found'); return; }
        const bytes = Buffer.from(frame.preview.slice('data:image/jpeg;base64,'.length), 'base64');
        if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) { send(404, 'Not found'); return; }
        response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': String(bytes.length), 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
        response.end(bytes); return;
      }
      if (!match[2]) { if (request.method !== 'GET') { send(405, 'Method not allowed'); return; } send(200, PAGE, 'text/html; charset=utf-8'); return; }
      if (match[2] === 'list') {
        if (request.method !== 'GET') { send(405, 'Method not allowed'); return; }
        // preview here is only a short version tag; the picture itself is fetched from /p/<index>.
        const frames = this.deps.list().map((f, index) => ({ index, preview: validPreview(f.preview) ? String(f.preview.length) + f.preview.slice(-12).replace(/[^A-Za-z0-9]/g, '') : '', id: f.id, name: f.name.slice(0, 80), count: f.count, title: f.title.slice(0, 80), background: safeColor(f.background, '#ffffff'), frame: safeColor(f.frame, '#d6b36a'), video: f.video }));
        send(200, JSON.stringify({ frames, activeId: this.deps.activeId() }), 'application/json'); return;
      }
      if (request.method !== 'POST') { send(405, 'Method not allowed'); return; }
      let total = 0; const chunks: Buffer[] = [];
      for await (const chunk of request) { total += (chunk as Buffer).length; if (total > 2048) { send(413, 'Too large'); request.destroy(); return; } chunks.push(chunk as Buffer); }
      let id: unknown;
      try { id = (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: unknown }).id; } catch { send(400, 'Bad request'); return; }
      if (typeof id !== 'string' || id.length > 100 || !this.deps.choose(id)) { send(404, 'Unknown frame'); return; }
      this.chosen++; this.lastError = null;
      send(200, JSON.stringify({ ok: true }), 'application/json');
    } catch (error) {
      this.lastError = error instanceof Error ? error.message.slice(0, 300) : 'Tablet frame error';
      if (!response.headersSent) send(500, 'Error');
    }
  }
}
