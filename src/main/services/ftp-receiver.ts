import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import net from 'node:net';

export type FtpReceiverStatus = { enabled: boolean; port: number | null; user: string; password: string; host: string | null; receivedCount: number; lastError: string | null };
type Importer = (bytes: Uint8Array, sourceKey: string) => Promise<void>;

const USER = 'koko';
const MAX_BYTES = 100 * 1024 * 1024;
const MAX_CONNECTIONS = 10;
const PASV_PORTS: [number, number] = [50100, 50199];
const IDLE_MS = 10 * 60_000;
const DATA_WAIT_MS = 30_000;

export function newFtpPassword() { return randomBytes(6).toString('hex'); }
const same = (a: string, b: string) => { const x = createHash('sha256').update(a).digest(); const y = createHash('sha256').update(b).digest(); return timingSafeEqual(x, y); };
const isJpeg = (bytes: Uint8Array) => bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;

/**
 * Minimal FTP server that only RECEIVES JPEG photos from a camera or Lightroom/FTP tool (Canon/Nikon/Sony "FTP transfer").
 * Nothing is ever written to disk by the protocol itself: every upload goes to the importer, and the folder tree is virtual
 * (there is no way to list, read, delete or overwrite files). Login needs the generated password.
 */
export class FtpReceiver {
  private server: net.Server | null = null;
  private portNumber: number | null = null;
  private hostName: string | null = null;
  private received = 0;
  private lastError: string | null = null;
  private readonly connections = new Set<net.Socket>();
  private password: string;
  private readonly importer: Importer;

  constructor(importer: Importer, password: string) { this.importer = importer; this.password = password; }

  setPassword(password: string) { this.password = password; }

  status(host: string | null = this.hostName): FtpReceiverStatus {
    return { enabled: this.server !== null, port: this.portNumber, user: USER, password: this.password, host, receivedCount: this.received, lastError: this.lastError };
  }

  /** Tries the standard FTP port first (cameras often cannot change it), then falls back to the first free alternative. */
  async start(ports: number[] = [21, 2121, 0], host = '0.0.0.0', advertise: string | null = null): Promise<FtpReceiverStatus> {
    await this.stop();
    this.lastError = null; this.hostName = advertise;
    let lastFailure: unknown;
    for (const port of ports) {
      const server = net.createServer(socket => this.accept(socket));
      try {
        await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => { server.off('error', reject); resolve(); }); });
      } catch (error) { lastFailure = error; try { server.close(); } catch { /* not listening */ } continue; }
      server.on('error', error => { this.lastError = error.message; });
      this.server = server; this.portNumber = (server.address() as net.AddressInfo).port;
      return this.status();
    }
    throw lastFailure instanceof Error ? lastFailure : new Error('Could not open an FTP port');
  }

  async stop(): Promise<FtpReceiverStatus> {
    const server = this.server;
    this.server = null; this.portNumber = null;
    for (const socket of this.connections) socket.destroy();
    this.connections.clear();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    return this.status();
  }

  private accept(socket: net.Socket) {
    if (this.connections.size >= MAX_CONNECTIONS) { socket.end('421 Too many connections\r\n'); return; }
    this.connections.add(socket);
    socket.setTimeout(IDLE_MS, () => socket.destroy());
    socket.on('close', () => this.connections.delete(socket));
    socket.on('error', () => socket.destroy());
    void new Session(socket, this).run();
  }

  /** @internal used by Session */
  _checkPassword(value: string) { return same(value, this.password); }
  /** @internal */
  async _import(bytes: Uint8Array) { await this.importer(bytes, createHash('sha256').update(bytes).digest('hex')); this.received++; }
  /** @internal */
  _fail(message: string) { this.lastError = message.slice(0, 200); }
}

class Session {
  private user = ''; private authed = false; private failures = 0;
  private pasv: { server: net.Server; ready: Promise<net.Socket> } | null = null;
  private activeTarget: { host: string; port: number } | null = null;
  private buffer = '';
  private queue: Promise<void> = Promise.resolve();
  private readonly socket: net.Socket;
  private readonly owner: FtpReceiver;

  constructor(socket: net.Socket, owner: FtpReceiver) { this.socket = socket; this.owner = owner; }

  private reply(text: string) { if (!this.socket.destroyed) this.socket.write(`${text}\r\n`); }

  run() {
    this.reply('220 Keepsake Studio photo receiver ready');
    this.socket.on('data', chunk => { 
      this.buffer += chunk.toString('latin1');
      if (this.buffer.length > 4096) { this.socket.destroy(); return; }
      let index: number;
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index).replace(/\r$/, ''); this.buffer = this.buffer.slice(index + 1);
        this.queue = this.queue.then(() => this.command(line)).catch(error => { this.owner._fail(error instanceof Error ? error.message : 'ftp error'); this.reply('451 Local error'); });
      }
    });
    this.socket.on('close', () => this.closePasv());
  }

  private closePasv() { if (this.pasv) { this.pasv.server.close(); this.pasv = null; } this.activeTarget = null; }

  private async openPassive(): Promise<number> {
    this.closePasv();
    const server = net.createServer();
    let resolveSocket!: (value: net.Socket) => void; let rejectSocket!: (reason: Error) => void;
    const ready = new Promise<net.Socket>((resolve, reject) => { resolveSocket = resolve; rejectSocket = reject; });
    ready.catch(() => undefined);
    const timer = setTimeout(() => { server.close(); rejectSocket(new Error('Camera did not open the data connection')); }, DATA_WAIT_MS);
    server.on('connection', data => {
      // Only the client that logged in may attach to the data port.
      if (data.remoteAddress !== this.socket.remoteAddress) { data.destroy(); return; }
      clearTimeout(timer); server.close(); resolveSocket(data);
    });
    for (let port = PASV_PORTS[0]; port <= PASV_PORTS[1]; port++) {
      try { await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '0.0.0.0', () => { server.off('error', reject); resolve(); }); }); this.pasv = { server, ready }; return port; }
      catch { /* port busy: try the next one */ }
    }
    clearTimeout(timer); throw new Error('No free passive FTP port');
  }

  private async dataSocket(): Promise<net.Socket> {
    if (this.pasv) { const pending = this.pasv; this.pasv = null; return pending.ready; }
    if (this.activeTarget) {
      const target = this.activeTarget; this.activeTarget = null;
      return new Promise<net.Socket>((resolve, reject) => { const data = net.connect(target.port, target.host, () => resolve(data)); data.once('error', reject); data.setTimeout(DATA_WAIT_MS, () => data.destroy(new Error('data timeout'))); });
    }
    throw new Error('No data connection prepared');
  }

  private async command(line: string) {
    const space = line.indexOf(' ');
    const verb = (space < 0 ? line : line.slice(0, space)).toUpperCase();
    const arg = space < 0 ? '' : line.slice(space + 1);
    if (verb === 'USER') { this.user = arg; this.authed = false; this.reply('331 Password required'); return; }
    if (verb === 'PASS') {
      if (this.user === USER && this.owner._checkPassword(arg)) { this.authed = true; this.reply('230 Logged in'); return; }
      this.failures++;
      await new Promise(resolve => setTimeout(resolve, 800));
      if (this.failures >= 3) { this.reply('421 Too many failed logins'); this.socket.destroy(); return; }
      this.reply('530 Login incorrect'); return;
    }
    if (verb === 'QUIT') { this.reply('221 Goodbye'); this.socket.end(); return; }
    if (verb === 'NOOP') { this.reply('200 OK'); return; }
    if (verb === 'SYST') { this.reply('215 UNIX Type: L8'); return; }
    if (verb === 'FEAT') { this.reply('211-Features:\r\n EPSV\r\n211 End'); return; }
    if (verb === 'OPTS') { this.reply('200 OK'); return; }
    if (!this.authed) { this.reply('530 Please log in first'); return; }
    switch (verb) {
      case 'PWD': case 'XPWD': this.reply('257 "/" is the current directory'); return;
      case 'CWD': case 'CDUP': case 'TYPE': case 'MODE': case 'STRU': this.reply('200 OK'); return;
      case 'MKD': case 'XMKD': this.reply('257 "/" created'); return;
      case 'SIZE': case 'MDTM': case 'DELE': case 'RMD': case 'RNFR': case 'RNTO': this.reply('550 Not available'); return;
      case 'PASV': {
        const port = await this.openPassive();
        const ip = (this.socket.localAddress ?? '127.0.0.1').replace('::ffff:', '').split('.').join(',');
        this.reply(`227 Entering Passive Mode (${ip},${port >> 8},${port & 255})`); return;
      }
      case 'EPSV': { const port = await this.openPassive(); this.reply(`229 Entering Extended Passive Mode (|||${port}|)`); return; }
      case 'PORT': {
        const parts = arg.split(',').map(Number);
        if (parts.length !== 6 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) { this.reply('501 Bad PORT'); return; }
        const host = parts.slice(0, 4).join('.');
        // Only the camera itself may be the target (blocks FTP bounce attacks).
        if (host !== (this.socket.remoteAddress ?? '').replace('::ffff:', '')) { this.reply('504 Address must match the client'); return; }
        this.closePasv(); this.activeTarget = { host, port: parts[4] * 256 + parts[5] }; this.reply('200 PORT OK'); return;
      }
      case 'LIST': case 'NLST': case 'MLSD': {
        const data = await this.dataSocket(); this.reply('150 Opening data connection'); data.end(); this.reply('226 Done'); return;
      }
      case 'STOR': case 'APPE': {
        if (verb === 'APPE') { this.reply('550 Not available'); return; }
        const data = await this.dataSocket(); this.reply('150 Ready to receive');
        const chunks: Buffer[] = []; let total = 0; let tooBig = false;
        try {
          for await (const chunk of data) { total += (chunk as Buffer).length; if (total > MAX_BYTES) { tooBig = true; break; } chunks.push(chunk as Buffer); }
        } catch { data.destroy(); this.reply('426 Transfer aborted'); return; }
        data.destroy();
        if (tooBig) { this.reply('552 File too large (limit 100 MB)'); return; }
        const bytes = new Uint8Array(Buffer.concat(chunks));
        if (!isJpeg(bytes)) { this.reply('553 Only complete JPEG photos are accepted'); return; }
        try { await this.owner._import(bytes); this.reply('226 Photo received'); }
        catch (error) { this.owner._fail(error instanceof Error ? error.message : 'import failed'); this.reply('451 Could not store the photo'); }
        return;
      }
      default: this.reply('502 Command not implemented');
    }
  }
}
