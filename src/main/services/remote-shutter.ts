/**
 * Remote shutter for a real camera through digiCamControl (free, Windows; Canon, Nikon, Sony).
 * digiCamControl's web server ("Use web server" in its settings, port 5513 by default) takes the picture on
 * GET /?CMD=Capture and saves it to its session folder; Keepsake picks the file up through the existing folder import.
 * Only this computer is allowed (loopback), so a booth never sends commands to another machine on the venue network.
 */
export const DEFAULT_SHUTTER_URL = 'http://127.0.0.1:5513';
const TIMEOUT_MS = 8000;

export type ShutterFetch = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/** Normalised base URL (no path, query or trailing slash), or null when it is not http on this computer. */
export function shutterBase(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 100) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'http:' || url.username || url.password) return null;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return null;
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return null;
  return `http://${url.host}`;
}

export class ShutterError extends Error {
  readonly code: 'invalid_url' | 'not_running' | 'timeout' | 'refused';
  constructor(code: ShutterError['code'], message: string) { super(message); this.code = code; }
}

/** Asks digiCamControl to take one picture. Resolves when it has accepted the command (the file arrives later). */
export async function triggerShutter(baseUrl: unknown, fetchFn: ShutterFetch = (url, init) => fetch(url, { ...init, cache: 'no-store' })): Promise<void> {
  const base = shutterBase(baseUrl);
  if (!base) throw new ShutterError('invalid_url', 'The shutter address must be http on this computer, e.g. http://127.0.0.1:5513');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchFn(`${base}/?CMD=Capture`, { signal: controller.signal });
    if (!response.ok) throw new ShutterError('refused', `digiCamControl answered ${response.status}`);
  } catch (error) {
    if (error instanceof ShutterError) throw error;
    if (controller.signal.aborted) throw new ShutterError('timeout', 'digiCamControl did not answer in time');
    throw new ShutterError('not_running', 'digiCamControl is not running or its web server is off');
  } finally { clearTimeout(timer); }
}
