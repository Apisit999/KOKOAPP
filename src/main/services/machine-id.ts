import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

let cached: string | null | undefined;

/**
 * A stable, non-reversible id for this Windows installation, so a free trial cannot be restarted by reinstalling.
 * Sends only SHA-256("koko-studio-machine:" + MachineGuid); the MachineGuid itself never leaves the computer.
 * Returns null when it cannot be read (non-Windows, locked-down registry): the server then falls back to the device id.
 */
export function machineHash(read: () => string = readMachineGuid): string | null {
  if (cached !== undefined) return cached;
  try {
    const guid = read().trim().toLowerCase();
    cached = /^[0-9a-f-]{36}$/.test(guid) ? createHash('sha256').update(`koko-studio-machine:${guid}`).digest('hex') : null;
  } catch { cached = null; }
  return cached;
}

function readMachineGuid() {
  if (process.platform !== 'win32') return '';
  const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  return /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/.exec(out)?.[1] ?? '';
}

/** For tests only. */
export function resetMachineHashForTests() { cached = undefined; }
