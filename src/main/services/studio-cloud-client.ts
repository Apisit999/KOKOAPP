import { createHash, randomBytes, randomUUID } from 'node:crypto';
export type StudioAlbum = { clientEventId: string; name: string; date: string | null; photoCount: number; createdAt: string };
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isGif } from '../../shared/gif-encoder.ts';

/** Calls the KOKO MEMORY website. The license runtime adds device id, product id and the signed entitlement. */
export type StudioCloudApi = { call(route: string, payload: Record<string, unknown>): Promise<unknown> };
export type StudioUpload = (url: string, bytes: Uint8Array, contentType: string) => Promise<void>;
/** kind 'gif': an animated GIF / Boomerang clip, uploaded to the same album as the photos. */
export type StudioCloudPhoto = { id: string; bytes: Uint8Array; kind?: 'gif' };
/**
 * token / registered: a link made on this PC (works offline). The server learns it on the next upload of the session.
 * shortCode / eventUrl: printed under the QR for guests who cannot scan; known only after registration.
 */
export type StudioShare = { url: string; expiresAt: string; revoked: boolean; token?: string; registered?: boolean; shortCode?: string; eventUrl?: string;
  /** Prints made for this round on this booth, and how many of them the account already knows about. */
  prints?: number; printsSent?: number;
  /** The guest's form answers waiting to reach the account (removed once sent). No signature picture, only whether one was given. */
  answers?: StudioBoothAnswers; answersSent?: boolean;
  /** Addresses guests typed at the booth, waiting to be emailed the link (each removed once sent or refused), and how many went out. */
  emails?: { to: string; lang: 'th' | 'en' }[]; emailsSent?: number };
export type StudioBoothAnswers = { accepted: boolean; agreement: string; fields: { label: string; value: string }[]; signed: boolean; at: string };
/** cloudReady: this booth has reached the customer's cloud at least once, so links made offline will work. */
type Index = { schemaVersion: 1; events: Record<string, string>; uploaded: string[]; shares: Record<string, StudioShare>; cloudReady?: boolean };
const SESSION_LINK_DAYS = 30;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const MAX_CLOUD_PHOTO_BYTES = 25 * 1024 * 1024;
/** Photos uploaded at the same time per round. The server allows 60 requests a minute per route per booth, so 3 keeps well under it. */
const UPLOAD_CONCURRENCY = 3;
const HEX32 = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Server answers that retrying cannot fix; the caller should stop and show a message instead of looping. */
/** Same rule as the server: one address, no spaces or angle brackets, a dotted domain. */
const GUEST_EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
export function normalizeGuestEmail(value: unknown): string | null {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return v.length <= 254 && GUEST_EMAIL.test(v) ? v : null;
}
/** Email answers that sending again cannot fix: the address is dropped from the queue. */
const DROP_EMAIL_CODES = ['invalid_email', 'email_limit', 'link_expired', 'not_found', 'revoked', 'session_conflict'];
const MAX_QUEUED_EMAILS = 5;
export const PERMANENT_CLOUD_CODES = ['quota_exceeded', 'cloud_unavailable', 'account_link_required', 'revoked', 'expired', 'device_limit', 'event_archived', 'photo_conflict', 'session_conflict'];
export class StudioCloudError extends Error {
  readonly code: string;
  readonly permanent: boolean;
  constructor(code: string, permanent: boolean) { super(code); this.code = code; this.permanent = permanent; }
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
/** Guest links must be https; plain http is accepted only for a local development website. */
function safeLink(value: string) {
  if (value.length > 2048) return false;
  try { const url = new URL(value); return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)); } catch { return false; }
}

/**
 * Sends captured photos to the customer's account: one event per booth event, photos deduplicated by id.
 * Photos always stay on this PC first; a failed upload is safe to repeat and never counts twice on the server.
 */
export class StudioCloudClient {
  private readonly indexPath: string;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly api: StudioCloudApi;
  private readonly upload: StudioUpload;
  private readonly clock: () => number;
  private readonly webOrigin: string | null;
  /** webOrigin is the website guests open (the license API base URL); without it links always come from the server. */
  constructor(userDataPath: string, api: StudioCloudApi, upload: StudioUpload, clock: () => number = Date.now, webOrigin: string | null = null) {
    this.api = api; this.upload = upload; this.clock = clock;
    this.webOrigin = webOrigin && safeLink(webOrigin) ? webOrigin.replace(/\/+$/, '') : null;
    this.indexPath = path.join(userDataPath, 'studio-cloud-index.json');
  }

  /** Runs sessions one at a time so two triggers for the same session cannot upload the same photo twice. */
  uploadSession(input: { sessionId: string; eventId: string | null; eventName: string; date?: string | null; photos: StudioCloudPhoto[] }): Promise<{ uploaded: number; skipped: number }> {
    const run = this.queue.catch(() => undefined).then(() => this.run(input));
    this.queue = run;
    return run;
  }

  isUploaded(photoId: string) { return this.read().uploaded.includes(photoId.replace(/-/g, '')); }

  /**
   * Sessions that still have work for the cloud: a photo that was never confirmed, or a link made on this PC that the server
   * has not been told about yet. Reads the index once, so it is cheap to ask every minute even with hundreds of sessions.
   */
  pendingSessionIds(sessions: Array<{ id: string; photoIds: string[]; compositionPhotoId?: string; gifIds?: string[] }>): string[] {
    const index = this.read();
    const uploaded = new Set(index.uploaded);
    return sessions.filter(session => {
      const photoIds = [...session.photoIds, ...(session.compositionPhotoId ? [session.compositionPhotoId] : []), ...(session.gifIds ?? [])];
      if (photoIds.some(id => !uploaded.has(id.replace(/-/g, '')))) return true;
      const share = index.shares[session.id];
      return Boolean(share?.token && !share.registered && !share.revoked);
    }).map(session => session.id);
  }

  /** For the status card: how much is still waiting for the cloud. cloudUsed is false for booths that never reached it, so the card stays quiet for them. */
  pendingSummary(sessions: Array<{ id: string; photoIds: string[]; compositionPhotoId?: string }>): { cloudUsed: boolean; sessions: number; photos: number; unregisteredLinks: number } {
    const index = this.read();
    const uploaded = new Set(index.uploaded);
    let waitingSessions = 0, photos = 0, unregisteredLinks = 0;
    for (const session of sessions) {
      const missing = [...session.photoIds, ...(session.compositionPhotoId ? [session.compositionPhotoId] : [])].filter(id => !uploaded.has(id.replace(/-/g, ''))).length;
      const share = index.shares[session.id];
      const link = Boolean(share?.token && !share.registered && !share.revoked);
      if (missing || link) waitingSessions++;
      photos += missing;
      if (link) unregisteredLinks++;
    }
    return { cloudUsed: index.cloudReady === true, sessions: waitingSessions, photos, unregisteredLinks };
  }

  /** The saved guest link of a session, or null. A cancelled link is returned with revoked=true so it is never re-issued silently. */
  getShare(sessionId: string): StudioShare | null { return this.read().shares[sessionId] ?? null; }

  /**
   * Creates (or returns the saved) link a guest scans to see only this session's photos.
   * After the link was cancelled this returns null: the booth never hands out a new link on its own.
   */
  ensureShare(sessionId: string): Promise<StudioShare | null> {
    const run = this.queue.catch(() => undefined).then(async () => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(sessionId)) throw new Error('Invalid capture session ID');
      const saved = this.read().shares[sessionId];
      if (saved?.revoked) return null;
      // A link made here keeps its token for good; the server cannot issue a replacement for it.
      if (saved?.token) return saved;
      if (saved && Date.parse(saved.expiresAt) > this.clock() + 60_000) return saved;
      const index = this.read();
      if (this.webOrigin && index.cloudReady) {
        // Made on this PC with no network: the QR can print straight away, even when the internet is down.
        const token = randomBytes(32).toString('base64url');
        const share: StudioShare = { url: `${this.webOrigin}/s/${token}?openExternalBrowser=1`, expiresAt: new Date(this.clock() + SESSION_LINK_DAYS * 86_400_000).toISOString(), revoked: false, token, registered: false };
        this.write({ ...index, shares: { ...index.shares, [sessionId]: share } });
        return share;
      }
      const made = await this.send('/v1/desktop/cloud/shares', { sessionId });
      if (!isObject(made) || typeof made.url !== 'string' || typeof made.expiresAt !== 'string' || !Number.isFinite(Date.parse(made.expiresAt)) || !safeLink(made.url)) throw new StudioCloudError('bad_response', false);
      const share: StudioShare = { url: made.url, expiresAt: made.expiresAt, revoked: false };
      const current = this.read();
      this.write({ ...current, shares: { ...current.shares, [sessionId]: share } });
      return share;
    });
    this.queue = run;
    return run;
  }

  /** Cancels the guest link on the server first; only then is it marked cancelled here, so a failed call can be retried. */
  revokeShare(sessionId: string): Promise<boolean> {
    const run = this.queue.catch(() => undefined).then(async () => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(sessionId)) throw new Error('Invalid capture session ID');
      const saved = this.read().shares[sessionId];
      if (!saved) return false;
      if (!saved.revoked && !(saved.token && !saved.registered)) await this.send('/v1/desktop/cloud/shares/revoke', { sessionId });
      const current = this.read();
      this.write({ ...current, shares: { ...current.shares, [sessionId]: { ...saved, revoked: true } } });
      return true;
    });
    this.queue = run;
    return run;
  }

  private async run(input: { sessionId: string; eventId: string | null; eventName: string; date?: string | null; photos: StudioCloudPhoto[] }) {
    if (!UUID.test(input.sessionId)) throw new Error('Invalid capture session ID');
    const clientEventId = input.eventId && /^[A-Za-z0-9_-]{8,64}$/.test(input.eventId) ? input.eventId : `session-${input.sessionId}`;
    let index = this.read();
    const pending = input.photos.filter(photo => !index.uploaded.includes(photo.id.replace(/-/g, '')));
    if (!pending.length) {
      // Everything is up already, but a link made here after the upload still has to be registered.
      const known = index.events[clientEventId];
      if (known) await this.registerLocalShare(input.sessionId, known, input.photos.length);
      return { uploaded: 0, skipped: input.photos.length };
    }
    let serverEventId = index.events[clientEventId];
    if (!serverEventId) {
      const created = await this.send('/v1/desktop/cloud/events', { clientEventId, name: (input.eventName || 'Keepsake event').slice(0, 120), date: input.date ?? null });
      if (!isObject(created) || typeof created.eventId !== 'string' || !HEX32.test(created.eventId)) throw new StudioCloudError('bad_response', false);
      serverEventId = created.eventId;
      index = { ...this.read(), events: { ...this.read().events, [clientEventId]: serverEventId } };
      this.write(index);
    }
    if (!index.cloudReady) { index = { ...this.read(), cloudReady: true }; this.write(index); }
    await this.registerLocalShare(input.sessionId, serverEventId, input.photos.length);
    for (const photo of pending) {
      if (!HEX32.test(photo.id.replace(/-/g, '')) || photo.bytes.byteLength < 1 || photo.bytes.byteLength > MAX_CLOUD_PHOTO_BYTES || (photo.kind === 'gif' && !isGif(photo.bytes))) throw new StudioCloudError('invalid_photo', true);
    }
    let uploaded = 0;
    // Several photos at once: one slow upload no longer holds up the rest of the round.
    // The first failure stops new uploads; photos already in flight finish, and the error is rethrown so the retry logic sees it.
    let next = 0; let failure: unknown = null;
    const worker = async () => {
      while (failure === null && next < pending.length) {
        const photo = pending[next++];
        try { await this.uploadOne(photo, serverEventId!, input.sessionId); uploaded += 1; }
        catch (error) { if (failure === null) failure = error; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, pending.length) }, worker));
    if (failure !== null) throw failure;
    return { uploaded, skipped: input.photos.length - pending.length };
  }

  private async uploadOne(photo: StudioCloudPhoto, serverEventId: string, sessionId: string) {
      const photoId = photo.id.replace(/-/g, '');
      const init = await this.send('/v1/desktop/cloud/photos/init', {
        eventId: serverEventId, photoId, size: photo.bytes.byteLength, sha256: createHash('sha256').update(photo.bytes).digest('hex'), sessionId, ...(photo.kind ? { kind: photo.kind } : {})
      });
      if (!isObject(init)) throw new StudioCloudError('bad_response', false);
      if (init.alreadyUploaded !== true) {
        if (typeof init.uploadUrl !== 'string' || !init.uploadUrl.startsWith('https://')) throw new StudioCloudError('bad_response', false);
        await this.upload(init.uploadUrl, photo.bytes, photo.kind === 'gif' ? 'image/gif' : 'image/jpeg');
        await this.send('/v1/desktop/cloud/photos/confirm', { photoId });
      }
      // Recorded only after the server confirmed it, so a crash in between just repeats a harmless init.
      const current = this.read();
      if (!current.uploaded.includes(photoId)) this.write({ ...current, uploaded: [...current.uploaded, photoId] });
  }

  /** Tells the server about a link made on this PC, before its photos, so the guest page can show "uploading 1/4". */
  private async registerLocalShare(sessionId: string, eventId: string, expectedCount: number) {
    const saved = this.read().shares[sessionId];
    if (!saved?.token || saved.registered || saved.revoked) return;
    const made = await this.send('/v1/desktop/cloud/sessions', { sessionId, eventId, token: saved.token, expectedCount: Math.min(expectedCount, 100) });
    if (!isObject(made) || typeof made.shortCode !== 'string' || !/^[2-9A-HJ-NP-Z]{8}$/.test(made.shortCode) || typeof made.expiresAt !== 'string' || !Number.isFinite(Date.parse(made.expiresAt))
      || typeof made.eventUrl !== 'string' || !safeLink(made.eventUrl)) throw new StudioCloudError('bad_response', false);
    const current = this.read();
    const latest = current.shares[sessionId];
    if (!latest || latest.token !== saved.token) return;
    this.write({ ...current, shares: { ...current.shares, [sessionId]: { ...latest, registered: true, shortCode: made.shortCode, eventUrl: made.eventUrl, expiresAt: made.expiresAt } } });
    // Answers given before the round started were waiting for the server to know it.
    if (latest.answers) void this.flushAnswers().catch(() => undefined);
  }

  /** Counts prints of a round that has a cloud link. Returns false when the round is not in the cloud (nothing to report). */
  addPrints(sessionId: string, copies: number) {
    if (!Number.isSafeInteger(copies) || copies < 1 || copies > 100) throw new Error('Invalid print count');
    const current = this.read();
    const share = current.shares[sessionId];
    if (!share) return false;
    this.write({ ...current, shares: { ...current.shares, [sessionId]: { ...share, prints: Math.min(10_000, (share.prints ?? 0) + copies) } } });
    return true;
  }

  /** Sends the print totals the account does not know yet. One failing round does not stop the others; they are retried later. */
  async flushPrints() {
    const pending = Object.entries(this.read().shares).filter(([, share]) => share.registered && !share.revoked && (share.prints ?? 0) > (share.printsSent ?? 0));
    let sent = 0;
    for (const [sessionId, share] of pending) {
      try {
        await this.send('/v1/desktop/cloud/sessions/prints', { sessionId, total: share.prints ?? 0 });
        const current = this.read(); const latest = current.shares[sessionId];
        if (latest) this.write({ ...current, shares: { ...current.shares, [sessionId]: { ...latest, printsSent: Math.max(latest.printsSent ?? 0, share.prints ?? 0) } } });
        sent++;
      } catch { /* offline or the round is gone: the next pass tries again */ }
    }
    return sent;
  }

  /** Keeps a round's form answers to send. Returns false when the round is not in the cloud (they stay on this PC only). */
  setAnswers(sessionId: string, answers: StudioBoothAnswers) {
    const current = this.read();
    const share = current.shares[sessionId];
    if (!share) return false;
    this.write({ ...current, shares: { ...current.shares, [sessionId]: { ...share, answers } } });
    return true;
  }

  /** Answers given before the round had a link (the booth asks before the first photo): queued once the link exists, never twice. */
  adoptAnswers(sessionId: string, answers: StudioBoothAnswers) {
    const share = this.read().shares[sessionId];
    if (!share || share.revoked || share.answers || share.answersSent) return false;
    return this.setAnswers(sessionId, answers);
  }

  /** Sends waiting answers of registered rounds; each is removed from the queue once the account has it. */
  async flushAnswers() {
    const pending = Object.entries(this.read().shares).filter(([, share]) => share.registered && !share.revoked && share.answers);
    let sent = 0;
    for (const [sessionId, share] of pending) {
      try {
        await this.send('/v1/desktop/cloud/sessions/answers', { sessionId, answers: share.answers });
        const current = this.read(); const latest = current.shares[sessionId];
        // Only clear what was sent: answers replaced meanwhile wait for the next pass.
        if (latest?.answers && JSON.stringify(latest.answers) === JSON.stringify(share.answers)) {
          const rest: StudioShare = { ...latest, answersSent: true }; delete rest.answers;
          this.write({ ...current, shares: { ...current.shares, [sessionId]: rest } });
        }
        sent++;
      } catch { /* offline or the round is gone: the next pass tries again */ }
    }
    return sent;
  }

  /**
   * Keeps a guest's address to email the round's link. Works offline: it is sent once the round is in the cloud.
   * Returns 'no_link' when the round has no cloud link (booth-only gallery or no cloud plan), 'invalid' for a bad address.
   */
  queueEmail(sessionId: string, email: unknown, lang: 'th' | 'en'): 'queued' | 'duplicate' | 'full' | 'no_link' | 'invalid' {
    const to = normalizeGuestEmail(email);
    if (!to) return 'invalid';
    const current = this.read();
    const share = current.shares[sessionId];
    if (!share || share.revoked) return 'no_link';
    const emails = share.emails ?? [];
    if (emails.some(item => item.to === to)) return 'duplicate';
    if (emails.length + (share.emailsSent ?? 0) >= MAX_QUEUED_EMAILS) return 'full';
    this.write({ ...current, shares: { ...current.shares, [sessionId]: { ...share, emails: [...emails, { to, lang }] } } });
    return 'queued';
  }

  /** How many addresses still wait to be emailed (for the status card). */
  pendingEmailCount() { return Object.values(this.read().shares).reduce((sum, share) => sum + (share.revoked ? 0 : share.emails?.length ?? 0), 0); }

  /**
   * Emails waiting links. A round is sent only once the server knows its link and `ready` says its photos are up,
   * so the guest never opens an empty page. Offline or a mail hiccup: the address stays for the next pass.
   */
  async flushEmails(ready: (sessionId: string) => boolean) {
    const pending = Object.entries(this.read().shares).filter(([id, share]) => share.emails?.length && !share.revoked && (!share.token || share.registered) && ready(id));
    let sent = 0;
    for (const [sessionId, share] of pending) {
      for (const item of share.emails ?? []) {
        let drop = false;
        try {
          await this.send('/v1/desktop/cloud/sessions/email', { sessionId, email: item.to, lang: item.lang, ...(share.token ? { token: share.token } : {}) });
          sent++; drop = true;
        } catch (error) {
          if (error instanceof StudioCloudError && DROP_EMAIL_CODES.includes(error.code)) drop = true;
          else return sent; // offline or the mail service is down: try the rest later
        }
        if (drop) {
          const current = this.read(); const latest = current.shares[sessionId];
          if (latest) this.write({ ...current, shares: { ...current.shares, [sessionId]: { ...latest, emails: (latest.emails ?? []).filter(e => e.to !== item.to), emailsSent: (latest.emailsSent ?? 0) + 1 } } });
        }
      }
    }
    return sent;
  }

  /** A link made here is dropped when the account turns out to have no cloud; it was never shown as working. */
  forgetUnregisteredShare(sessionId: string) {
    const current = this.read();
    const saved = current.shares[sessionId];
    if (!saved?.token || saved.registered) return;
    const shares = { ...current.shares }; delete shares[sessionId];
    this.write({ ...current, shares, cloudReady: false });
  }

  /** Albums of the linked account (made on the web or by another booth) that this booth can shoot into. */
  async listAlbums(): Promise<StudioAlbum[]> {
    const result = await this.send('/v1/desktop/cloud/albums', {});
    if (!isObject(result) || !Array.isArray(result.albums)) throw new StudioCloudError('bad_response', false);
    return result.albums.filter((item): item is StudioAlbum => isObject(item) && typeof item.clientEventId === 'string' && UUID.test(item.clientEventId)
      && typeof item.name === 'string' && item.name.length > 0 && item.name.length <= 80
      && (item.date === null || (typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date)))
      && Number.isSafeInteger(item.photoCount) && typeof item.createdAt === 'string')
      .map(item => ({ clientEventId: item.clientEventId.toLowerCase(), name: item.name, date: item.date, photoCount: item.photoCount, createdAt: item.createdAt }));
  }

  private async send(route: string, payload: Record<string, unknown>) {
    try { return await this.api.call(route, payload); }
    catch (error) {
      if (error instanceof StudioCloudError) throw error;
      throw new StudioCloudError(error instanceof Error ? error.message : 'network_error', false);
    }
  }

  private read(): Index {
    if (!existsSync(this.indexPath)) return { schemaVersion: 1, events: {}, uploaded: [], shares: {} };
    let value: unknown;
    try { value = JSON.parse(readFileSync(this.indexPath, 'utf8')); } catch { throw new Error('Cloud upload index is damaged; existing data was preserved.'); }
    if (!isObject(value) || value.schemaVersion !== 1 || !isObject(value.events) || !Array.isArray(value.uploaded)
      || !value.uploaded.every(id => typeof id === 'string' && HEX32.test(id))
      || !Object.values(value.events).every(id => typeof id === 'string' && HEX32.test(id))) throw new Error('Cloud upload index is invalid; existing data was preserved.');
    // Index files written before share links existed have no "shares" yet.
    const shares = value.shares === undefined ? {} : value.shares;
    if (!isObject(shares) || !Object.values(shares).every(entry => isObject(entry) && typeof entry.url === 'string' && safeLink(entry.url) && typeof entry.expiresAt === 'string' && typeof entry.revoked === 'boolean'
      && (entry.token === undefined || (typeof entry.token === 'string' && TOKEN.test(entry.token))))) throw new Error('Cloud upload index is invalid; existing data was preserved.');
    return { schemaVersion: 1, events: value.events as Record<string, string>, uploaded: value.uploaded as string[], shares: shares as Record<string, StudioShare>, cloudReady: value.cloudReady === true };
  }
  private write(index: Index) {
    mkdirSync(path.dirname(this.indexPath), { recursive: true });
    const temporary = `${this.indexPath}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(index), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(temporary, this.indexPath);
  }
}
