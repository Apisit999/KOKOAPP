import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { CameraUsbStatus } from './camera-usb-import';

/**
 * USB camera on a Mac through gphoto2 (free, `brew install gphoto2`; Canon, Nikon, Sony, Fujifilm and more).
 * One gphoto2 run at a time, because a camera takes only one connection:
 * - idle: short `--wait-event-and-download` runs pick up photos shot with the camera's own shutter;
 * - capture(): the idle run is interrupted and `--capture-image-and-download` presses the shutter.
 * Files land in a hidden staging folder first and move into the inbox only after gphoto2 has exited,
 * so the folder watcher never sees a half-written photo. Photos stay on the card (--keep).
 */
const CANDIDATES = ['/opt/homebrew/bin/gphoto2', '/usr/local/bin/gphoto2', '/opt/local/bin/gphoto2'];
const WAIT_EVENT_SECONDS = 2;
const SEARCH_INTERVAL_MS = 2000;
const CAPTURE_TIMEOUT_MS = 30_000;
const STAGING = '.incoming';

export function findGphoto2(exists: (file: string) => boolean = existsSync): string | null {
  return CANDIDATES.find(file => exists(file)) ?? null;
}

/** Camera model from `gphoto2 --auto-detect` (first camera below the dashed header), or null. */
export function parseAutoDetect(output: string): string | null {
  const lines = output.split(/\r?\n/);
  const header = lines.findIndex(line => /^-{5,}/.test(line.trim()));
  for (const line of lines.slice(header + 1)) {
    const match = /^(.+?)\s{2,}(usb:\S*)\s*$/.exec(line.trim());
    if (match) return match[1].trim();
  }
  return null;
}

/** macOS's own camera daemon holds the camera, so gphoto2 cannot open it. */
export const isClaimError = (text: string) => /could not claim the usb device|ptpcamera/i.test(text);
const isNoCamera = (text: string) => /no camera found|could not detect any camera|unknown model/i.test(text);

export class CaptureError extends Error {
  readonly code: 'not_running' | 'timeout' | 'refused';
  constructor(code: CaptureError['code'], message: string) { super(message); this.code = code; }
}

type Run = { code: number | null; output: string };
type Waiter = { resolve: () => void; reject: (error: Error) => void };
export type GphotoOptions = {
  command?: string;
  /** Arguments put before gphoto2's own (tests run a fake gphoto2 through node). */
  prefixArgs?: string[];
  /** Frees the camera from macOS's PTPCamera daemon. */
  releaseCamera?: () => void;
  onChange?: (status: CameraUsbStatus) => void;
};

export class GphotoCamera {
  private current: CameraUsbStatus = { enabled: false, camera: null, state: 'off', importedCount: 0, lastError: null };
  private child: ChildProcess | null = null;
  private running = false;
  private generation = 0;
  private pending: Waiter[] = [];
  private wake: (() => void) | null = null;
  private lastRelease = 0;
  private interrupted = false;
  private inbox = '';
  private readonly options: GphotoOptions;

  constructor(options: GphotoOptions = {}) { this.options = options; }

  start(inbox: string) {
    if (!path.isAbsolute(inbox)) throw new Error('Inbox folder must be an absolute path.');
    this.stop();
    const command = this.options.command ?? findGphoto2();
    if (!command) {
      this.update({ enabled: true, camera: null, state: 'missing', lastError: null });
      return this.status();
    }
    this.inbox = inbox;
    mkdirSync(path.join(inbox, STAGING), { recursive: true });
    this.running = true;
    const generation = ++this.generation;
    this.update({ enabled: true, camera: null, state: 'searching', lastError: null });
    void this.loop(command, generation);
    return this.status();
  }

  stop() {
    this.running = false;
    this.generation++;
    this.interrupt();
    this.failPending(new CaptureError('not_running', 'The USB camera was stopped.'));
    this.wake?.();
    if (this.current.enabled) this.update({ enabled: false, camera: null, state: 'off' });
    return this.status();
  }

  status(): CameraUsbStatus { return { ...this.current }; }

  /** Presses the shutter; resolves once the photo is in the inbox. */
  capture(): Promise<void> {
    if (!this.running || this.current.state !== 'ready') return Promise.reject(new CaptureError('not_running', 'No USB camera is ready.'));
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending = this.pending.filter(item => item !== waiter); reject(new CaptureError('timeout', 'The camera did not take the picture in time.')); }, CAPTURE_TIMEOUT_MS);
      const waiter: Waiter = { resolve: () => { clearTimeout(timer); resolve(); }, reject: error => { clearTimeout(timer); reject(error); } };
      this.pending.push(waiter);
      this.interrupt();
      this.wake?.();
    });
  }

  private async loop(command: string, generation: number) {
    const alive = () => this.running && this.generation === generation;
    while (alive()) {
      try {
        if (this.current.state !== 'ready') {
          const detect = await this.run(command, ['--auto-detect']);
          if (!alive()) break;
          const camera = parseAutoDetect(detect.output);
          if (!camera) {
            this.failPending(new CaptureError('not_running', 'No USB camera is connected.'));
            this.update({ state: 'searching', camera: null });
            await this.sleep(SEARCH_INTERVAL_MS);
            continue;
          }
          this.update({ state: 'ready', camera, lastError: null });
        }
        const waiters = this.pending.splice(0);
        const staging = path.join(this.inbox, STAGING, '%f.%C');
        const args = waiters.length
          ? ['--capture-image-and-download', '--keep', '--force-overwrite', '--filename', staging]
          : [`--wait-event-and-download=${WAIT_EVENT_SECONDS}s`, '--keep', '--force-overwrite', '--filename', staging];
        const result = await this.run(command, args);
        const interrupted = this.interrupted;
        const moved = this.collect();
        if (moved) this.update({ importedCount: this.current.importedCount + moved });
        if (!alive()) { waiters.forEach(waiter => waiter.reject(new CaptureError('not_running', 'The USB camera was stopped.'))); break; }
        if (waiters.length) {
          if (result.code === 0 && moved > 0) waiters.forEach(waiter => waiter.resolve());
          else {
            const error = new CaptureError('refused', lastLine(result.output) || 'The camera could not take the picture.');
            waiters.forEach(waiter => waiter.reject(error));
          }
        }
        // An interrupted idle run (a capture was asked for) is not a camera problem.
        if (result.code !== 0 && !interrupted) { this.problem(result.output); await this.sleep(SEARCH_INTERVAL_MS); }
      } catch (error) {
        this.update({ lastError: error instanceof Error ? error.message.slice(0, 300) : 'USB camera error' });
        await this.sleep(SEARCH_INTERVAL_MS);
      }
    }
  }

  private problem(output: string) {
    if (isClaimError(output)) {
      this.update({ state: 'busy', camera: this.current.camera });
      if (Date.now() - this.lastRelease > 10_000) { this.lastRelease = Date.now(); this.options.releaseCamera?.(); }
    } else if (isNoCamera(output)) {
      this.update({ state: 'searching', camera: null });
    } else {
      this.update({ state: 'searching', lastError: lastLine(output).slice(0, 300) || 'USB camera error' });
    }
  }

  /** Moves finished JPEGs from staging into the inbox under names not taken yet; other files (RAW) are dropped, they stay on the card. */
  private collect() {
    const staging = path.join(this.inbox, STAGING);
    let moved = 0;
    for (const name of readdirSync(staging)) {
      const from = path.join(staging, name);
      if (!/\.jpe?g$/i.test(name)) { rmSync(from, { force: true, recursive: true }); continue; }
      const ext = path.extname(name);
      let target = path.join(this.inbox, name);
      for (let i = 1; existsSync(target); i++) target = path.join(this.inbox, `${path.basename(name, ext)}-${i}${ext}`);
      renameSync(from, target);
      moved++;
    }
    return moved;
  }

  private run(command: string, args: string[]): Promise<Run> {
    return new Promise(resolve => {
      this.interrupted = false;
      const child = spawn(command, [...(this.options.prefixArgs ?? []), ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LANG: 'C', LC_ALL: 'C' } });
      this.child = child;
      let output = '';
      const add = (chunk: Buffer) => { if (output.length < 20_000) output += chunk.toString('utf8'); };
      child.stdout?.on('data', add);
      child.stderr?.on('data', add);
      child.on('error', error => { output += `\n${error.message}`; });
      child.on('close', code => { if (this.child === child) this.child = null; resolve({ code, output }); });
    });
  }

  private interrupt() {
    // SIGINT lets gphoto2 close the camera cleanly.
    if (this.child && this.child.exitCode === null) { this.interrupted = true; this.child.kill('SIGINT'); }
  }

  private sleep(ms: number) {
    return new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); this.wake = null; resolve(); };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }

  private failPending(error: Error) { this.pending.splice(0).forEach(waiter => waiter.reject(error)); }

  private update(patch: Partial<CameraUsbStatus>) {
    this.current = { ...this.current, ...patch };
    this.options.onChange?.(this.status());
  }
}

function lastLine(output: string) {
  const lines = output.split(/\r?\n/).map(line => line.replace(/^\*+\s*/, '').trim()).filter(Boolean);
  return lines.find(line => /^error/i.test(line)) ?? lines[lines.length - 1] ?? '';
}
