/**
 * Lets the owner watch this booth and pause / resume it from their phone (account page "My booths").
 * The booth reports its state to the account every 20 s, or every 3 s while the owner's phone page is open (the server
 * says which in nextInMs); commands waiting there come back in the answer.
 * Nothing here can stop the booth from working: offline or without a cloud plan it simply stays quiet.
 */
export type RemoteCommandKind = 'pause' | 'resume';
/** What the screen knows (sent by the renderer). */
export type RendererRemoteStatus = { guestMode: boolean; paused: boolean; eventName: string; cameraReady: boolean; printsEvent: number; printsLeft: number | null };
export type BoothHeartbeatStatus = RendererRemoteStatus & { roundsToday: number; uploadsWaiting: number; emailsWaiting: number; version: string; platform: 'windows' | 'mac' };

const count = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1_000_000) : 0);
export function parseRendererStatus(value: unknown): RendererRemoteStatus {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    guestMode: v.guestMode === true, paused: v.paused === true, eventName: typeof v.eventName === 'string' ? v.eventName.slice(0, 120) : '',
    cameraReady: v.cameraReady === true, printsEvent: count(v.printsEvent), printsLeft: v.printsLeft === null || v.printsLeft === undefined ? null : count(v.printsLeft)
  };
}
export function parseRemoteCommands(value: unknown): RemoteCommandKind[] {
  const list = value && typeof value === 'object' && Array.isArray((value as { commands?: unknown }).commands) ? (value as { commands: unknown[] }).commands : [];
  return list.map(item => (item && typeof item === 'object' ? (item as { kind?: unknown }).kind : null)).filter((kind): kind is RemoteCommandKind => kind === 'pause' || kind === 'resume');
}
/** Rounds started since local midnight. */
export function roundsToday(sessions: Array<{ createdAt: string }>, now: number) {
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  return sessions.filter(item => Date.parse(item.createdAt) >= midnight.getTime()).length;
}

/** Answers that mean "this account has no remote control": wait long before asking again. */
const QUIET_CODES = ['cloud_unavailable', 'cloud_not_configured', 'license_inactive', 'account_link_required', 'not_found', 'revoked', 'expired', 'device_limit'];

export class BoothRemote {
  private readonly call: (status: BoothHeartbeatStatus) => Promise<unknown>;
  private readonly onCommand: (kind: RemoteCommandKind) => void;
  private readonly now: () => number;
  private quietUntil = 0;
  private running = false;
  /** When to report next, as the server asked (bounded so a bad answer cannot flood or silence it). */
  nextInMs = 20_000;
  constructor(options: { call: (status: BoothHeartbeatStatus) => Promise<unknown>; onCommand: (kind: RemoteCommandKind) => void; now?: () => number }) {
    this.call = options.call; this.onCommand = options.onCommand; this.now = options.now ?? Date.now;
  }
  /** One report. Never throws; returns what happened for logging and tests. */
  async beat(status: BoothHeartbeatStatus): Promise<'sent' | 'skipped' | 'quiet' | 'failed'> {
    if (this.running || this.now() < this.quietUntil) return 'skipped';
    this.running = true;
    try {
      const answer = await this.call(status);
      for (const kind of parseRemoteCommands(answer)) this.onCommand(kind);
      const asked = answer && typeof answer === 'object' ? (answer as { nextInMs?: unknown }).nextInMs : undefined;
      this.nextInMs = typeof asked === 'number' && Number.isFinite(asked) ? Math.min(60_000, Math.max(2_000, asked)) : 20_000;
      return 'sent';
    } catch (error) {
      const code = error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : '';
      this.nextInMs = 20_000;
      if (QUIET_CODES.includes(code)) { this.quietUntil = this.now() + 10 * 60_000; return 'quiet'; }
      return 'failed';
    } finally { this.running = false; }
  }
}
