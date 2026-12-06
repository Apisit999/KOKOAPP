import { randomUUID } from 'node:crypto';
import { machineHash } from './machine-id.ts';
import { PERMANENT_CLOUD_CODES, StudioCloudError } from './studio-cloud-client.ts';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AccountLinkPollResult, AccountLinkStart, LicenseFeature, LicenseSnapshot, LicenseState, Plan } from '../../shared/license-contract';
import { verifyEntitlement } from './license-verifier.ts';

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
type RuntimeOptions = {
  userDataPath: string;
  apiBaseUrl: string;
  productId: string;
  trustedKeys: Readonly<Record<string, string>>;
  fetcher?: Fetcher;
  now?: () => number;
};
export type CloudPhotoFolder = { id: string; ownerKey: string; shareKey: string; label: string; createdAt: string; expiresAt: string };

const FAILED: LicenseSnapshot = { state: 'server_error', checkedAt: null, expiresAt: null, offlineUntil: null, features: [] };
const SERVER_STATES = new Set<LicenseState>(['revoked', 'device_limit', 'expired']);

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export class LicenseRuntime {
  private readonly options: RuntimeOptions;
  private readonly deviceIdPath: string;
  private readonly entitlementPath: string;
  private readonly lastObservedPath: string;
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private deviceIdCache: string | null = null;
  private pendingAccountLink: { authorizationId: string; deviceCode: string; expiresAt: number } | null = null;

  constructor(options: RuntimeOptions) {
    this.options = options;
    this.deviceIdPath = path.join(options.userDataPath, 'license-device.json');
    this.entitlementPath = path.join(options.userDataPath, 'license-entitlement.json');
    this.lastObservedPath = path.join(options.userDataPath, 'license-last-observed.json');
    this.fetcher = options.fetcher ?? ((url, init) => fetch(url, init));
    this.now = options.now ?? Date.now;
  }

  isConfigured() {
    if (!this.options.apiBaseUrl || Object.keys(this.options.trustedKeys).length === 0) return false;
    try {
      const url = new URL(this.options.apiBaseUrl);
      return url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    } catch { return false; }
  }

  async getStatus(): Promise<LicenseSnapshot> {
    if (!this.isConfigured()) return FAILED;
    let token: string;
    try { token = this.readToken(); } catch { return FAILED; }
    if (!token) return { ...FAILED, state: 'unauthenticated', checkedAt: new Date(this.now()).toISOString() };
    let lastObserved: number | null;
    try { lastObserved = this.readLastObserved(); } catch { return FAILED; }
    const currentTime = this.now();
    if (lastObserved !== null && currentTime + 5 * 60_000 < lastObserved) return FAILED;
    const local = this.verifyLocal(token);
    if (local.state === 'expired') {
      try { this.writeLastObserved(Math.max(currentTime, lastObserved ?? currentTime)); } catch { return FAILED; }
      return this.snapshot('expired', local.claims?.features ?? [], local.claims?.expiresAt ?? null, local.claims?.offlineUntil ?? null);
    }
    if (local.state === 'server_error' && local.reason !== 'offline-window-ended') return FAILED;
    try { this.writeLastObserved(Math.max(currentTime, lastObserved ?? currentTime)); } catch { return FAILED; }

    try {
      const response = await this.request('/v1/desktop/leases/refresh', {
        method: 'POST', body: JSON.stringify({ deviceId: this.getDeviceId(), productId: this.options.productId, entitlement: token })
      });
      const body: unknown = await this.readJson(response);
      if (!isObject(body)) return this.fromLocal(local);
      if (typeof body.state === 'string' && SERVER_STATES.has(body.state as LicenseState)) {
        return this.snapshot(body.state as LicenseState, [], local.claims?.expiresAt ?? null, local.claims?.offlineUntil ?? null);
      }
      if (!response.ok) return response.status >= 500 || response.status === 429 ? this.fromLocal(local) : FAILED;
      if (typeof body.entitlement !== 'string') return this.fromLocal(local);
      const refreshed = this.verifyToken(body.entitlement, false);
      if (refreshed.state !== 'active' || !refreshed.claims) return this.fromLocal(local);
      this.writeToken(body.entitlement);
      return this.fromVerification(refreshed);
    } catch { return this.fromLocal(local); }
  }

  async activate(licenseKey: string): Promise<LicenseSnapshot> {
    if (!this.isConfigured()) throw new Error('License service is not configured');
    if (typeof licenseKey !== 'string' || licenseKey.trim().length < 8 || licenseKey.length > 256) throw new Error('Enter a valid license key');
    const response = await this.request('/v1/desktop/licenses/activate', {
      method: 'POST', body: JSON.stringify({
        licenseKey: licenseKey.trim(), deviceId: this.getDeviceId(), productId: this.options.productId, idempotencyKey: randomUUID()
      })
    });
    let body: unknown;
    try { body = await this.readJson(response); } catch { throw new Error('License server returned an invalid response'); }
    if (!isObject(body)) throw new Error('License server returned an invalid response');
    if (body.code === 'device_limit') throw new Error('This license has reached its device limit');
    if (body.code === 'expired') throw new Error('This license has expired');
    if (body.code === 'revoked') throw new Error('This license has been revoked');
    if (!response.ok || typeof body.entitlement !== 'string') throw new Error('License activation could not be verified by the server');
    const result = this.verifyToken(body.entitlement, false);
    if (result.state !== 'active' || !result.claims) throw new Error('Server entitlement signature or device binding is invalid');
    this.writeToken(body.entitlement);
    this.writeLastObserved(this.now());
    return this.fromVerification(result);
  }

  async beginAccountLink(): Promise<{ start: AccountLinkStart; verificationUrl: string }> {
    if (!this.isConfigured()) throw new Error('License service is not configured');
    const status = await this.getStatus();
    if (status.state !== 'active') throw new Error('An online active license is required before linking an account');
    const entitlement = this.readToken();
    if (!entitlement) throw new Error('Claim the Free license before linking an account');
    const response = await this.request('/v1/desktop/device-authorizations', {
      method: 'POST', body: JSON.stringify({
        deviceId: this.getDeviceId(), productId: this.options.productId, entitlement, deviceName: 'Keepsake Studio Desktop'
      })
    });
    const body: unknown = await this.readJson(response);
    if (!response.ok || !isObject(body) || typeof body.authorizationId !== 'string'
      || !/^[A-Za-z0-9_-]{16,128}$/.test(body.authorizationId)
      || typeof body.deviceCode !== 'string' || !/^[A-Za-z0-9_-]{40,100}$/.test(body.deviceCode)
      || typeof body.userCode !== 'string' || !/^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(body.userCode)
      || typeof body.verificationUrl !== 'string' || typeof body.expiresAt !== 'string'
      || !Number.isFinite(Date.parse(body.expiresAt)) || Date.parse(body.expiresAt) <= this.now()) {
      throw new Error('The account-link service returned an invalid response');
    }
    const verificationUrl = new URL(body.verificationUrl);
    const apiUrl = new URL(this.options.apiBaseUrl);
    if (verificationUrl.origin !== apiUrl.origin || verificationUrl.pathname !== '/account/koko-studio/link'
      || verificationUrl.search || verificationUrl.hash
      || (verificationUrl.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(verificationUrl.hostname))) {
      throw new Error('The account verification URL is not trusted');
    }
    this.pendingAccountLink = {
      authorizationId: body.authorizationId, deviceCode: body.deviceCode, expiresAt: Date.parse(body.expiresAt)
    };
    return { start: { userCode: body.userCode, expiresAt: body.expiresAt }, verificationUrl: verificationUrl.toString() };
  }

  async pollAccountLink(): Promise<AccountLinkPollResult> {
    const pending = this.pendingAccountLink;
    if (!pending) throw new Error('There is no account link waiting for approval');
    if (pending.expiresAt <= this.now()) { this.pendingAccountLink = null; throw new Error('The account-link code expired. Start again.'); }
    const response = await this.request('/v1/desktop/device-authorizations/poll', {
      method: 'POST', body: JSON.stringify({ authorizationId: pending.authorizationId, deviceCode: pending.deviceCode })
    });
    const body: unknown = await this.readJson(response);
    if (response.status === 429 || (isObject(body) && body.code === 'rate_limited')) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const retryAfterSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(60, Math.ceil(retryAfter)) : 5;
      return { status: 'pending', retryAfterSeconds };
    }
    if ([408, 425].includes(response.status) || response.status >= 500) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const retryAfterSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(60, Math.ceil(retryAfter)) : 5;
      return { status: 'pending', retryAfterSeconds };
    }
    if (response.ok && isObject(body) && body.status === 'pending') return { status: 'pending' };
    if (!response.ok || !isObject(body) || body.status !== 'approved' || typeof body.entitlement !== 'string') {
      this.pendingAccountLink = null;
      throw new Error('Account linking expired or was denied. Start again.');
    }
    const result = this.verifyToken(body.entitlement, false);
    if (result.state !== 'active' || !result.claims) {
      this.pendingAccountLink = null;
      throw new Error('The approved account entitlement could not be verified');
    }
    this.writeToken(body.entitlement);
    this.writeLastObserved(this.now());
    this.pendingAccountLink = null;
    return { status: 'approved', license: this.fromVerification(result) };
  }

  cancelAccountLink() {
    this.pendingAccountLink = null;
    return true;
  }
  async claimFreeLicense(): Promise<LicenseSnapshot> {
    if (!this.isConfigured()) throw new Error('License service is not configured');
    const machine = machineHash();
    const response = await this.request('/v1/desktop/licenses/free/claim', {
      method: 'POST', body: JSON.stringify({ deviceId: this.getDeviceId(), productId: this.options.productId, ...(machine ? { machineHash: machine } : {}) })
    });
    const body: unknown = await this.readJson(response);
    if (!isObject(body) || !response.ok || typeof body.entitlement !== 'string') {
      const code = isObject(body) && typeof body.code === 'string' ? body.code : '';
      throw new Error(code === 'revoked' ? 'The Free license for this device was revoked' : 'A Free license could not be issued by the service');
    }
    const result = this.verifyToken(body.entitlement, false);
    const expected = ['capture', 'printing', 'templates'];
    if (result.state !== 'active' || !result.claims || result.claims.expiresAt !== null
      || expected.some(feature => !result.claims?.features.includes(feature as LicenseFeature))
      || result.claims.features.some(feature => !expected.includes(feature))) {
      throw new Error('The Free license signature or feature policy is invalid');
    }
    this.writeToken(body.entitlement);
    this.writeLastObserved(this.now());
    return this.fromVerification(result);
  }

  async getPlans(): Promise<Plan[]> {
    if (!this.isConfigured()) return [];
    const response = await this.request('/v1/desktop/plans', { method: 'GET' });
    const body: unknown = await this.readJson(response);
    if (!response.ok || !isObject(body) || !Array.isArray(body.plans)) throw new Error('License plans are unavailable');
    return body.plans.filter((plan): plan is Plan => isObject(plan)
      && typeof plan.id === 'string' && typeof plan.name === 'string'
      && Number.isInteger(plan.version) && ['month', 'year', 'lifetime'].includes(String(plan.billingPeriod))
      && Number.isSafeInteger(plan.amountMinor) && typeof plan.currency === 'string'
      && Number.isSafeInteger(plan.deviceLimit) && Array.isArray(plan.features)
      && (plan.photoRetentionDays === undefined || (typeof plan.photoRetentionDays === 'number' && Number.isInteger(plan.photoRetentionDays) && plan.photoRetentionDays >= 1 && plan.photoRetentionDays <= 3650))
      && (plan.photoStorageQuotaBytes === undefined || (typeof plan.photoStorageQuotaBytes === 'number' && Number.isSafeInteger(plan.photoStorageQuotaBytes) && plan.photoStorageQuotaBytes >= 1048576 && plan.photoStorageQuotaBytes <= 1099511627776))
      && plan.features.every(feature => ['capture', 'printing', 'templates', 'cloud_sync'].includes(String(feature))));
  }

  async createPhotoFolder(label: string): Promise<CloudPhotoFolder> {
    if (!this.isConfigured()) throw new Error('Photo cloud service is not configured');
    const status = await this.getStatus();
    if (status.state !== 'active') throw new Error('An active license is required to create a private photo folder');
    if (!status.features.includes('cloud_sync')) throw new Error('The current plan does not include cloud photo albums');
    const token = this.readToken();
    const response = await this.request('/v1/desktop/photo-folders', {
      method: 'POST', body: JSON.stringify({ deviceId: this.getDeviceId(), productId: this.options.productId, entitlement: token, label })
    });
    const body: unknown = await this.readJson(response);
    if (!response.ok || !isObject(body)
      || typeof body.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.id)
      || typeof body.ownerKey !== 'string' || !/^[A-Za-z0-9_-]{40,128}$/.test(body.ownerKey)
      || typeof body.shareKey !== 'string' || !/^[A-Za-z0-9_-]{40,128}$/.test(body.shareKey)
      || typeof body.label !== 'string' || typeof body.createdAt !== 'string' || !Number.isFinite(Date.parse(body.createdAt))
      || typeof body.expiresAt !== 'string' || !Number.isFinite(Date.parse(body.expiresAt)) || Date.parse(body.expiresAt) <= Date.parse(body.createdAt)) {
      throw new Error('The photo cloud could not create a private folder');
    }
    return { id: body.id, ownerKey: body.ownerKey, shareKey: body.shareKey, label: body.label, createdAt: body.createdAt, expiresAt: body.expiresAt };
  }

  /** Account cloud storage on the KOKO MEMORY website. Adds device, product and the signed entitlement; the server decides ownership and quota. */
  async studioCloudCall(route: string, payload: Record<string, unknown>): Promise<unknown> {
    if (!this.isConfigured()) throw new StudioCloudError('cloud_not_configured', true);
    const status = await this.getStatus();
    if (status.state !== 'active') throw new StudioCloudError('license_inactive', true);
    if (!status.features.includes('cloud_sync')) throw new StudioCloudError('cloud_unavailable', true);
    const entitlement = this.readToken();
    const response = await this.request(route, { method: 'POST', body: JSON.stringify({ ...payload, deviceId: this.getDeviceId(), productId: this.options.productId, entitlement }) });
    const body: unknown = await this.readJson(response);
    if (!response.ok) {
      const code = isObject(body) && typeof body.code === 'string' ? body.code : 'server_error';
      // 4xx answers will not change by retrying; 5xx and 429 are temporary.
      throw new StudioCloudError(code, PERMANENT_CLOUD_CODES.includes(code));
    }
    return body;
  }

  async uploadPhoto(folderId: string, photoId: string, ownerKey: string, jpegBytes: Uint8Array): Promise<void> {
    if (!this.isConfigured()) throw new Error('Photo cloud service is not configured');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(folderId)
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(photoId)
      || typeof ownerKey !== 'string' || ownerKey.length < 40 || ownerKey.length > 128) throw new Error('Invalid private photo upload credentials');
    const response = await this.request(`/v1/desktop/photo-folders/${folderId}/photos/${photoId}`, {
      method: 'PUT', body: Buffer.from(jpegBytes),
      headers: { authorization: `Bearer ${ownerKey}`, 'content-type': 'image/jpeg' }
    });
    const body: unknown = await this.readJson(response);
    if (!response.ok || !isObject(body) || body.id !== photoId) throw new Error('Photo cloud upload failed');
  }

  async uploadVideo(folderId: string, videoId: string, ownerKey: string, webmBytes: Uint8Array): Promise<void> {
    if (!this.isConfigured()) throw new Error('Photo cloud service is not configured');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(folderId)
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(videoId)
      || typeof ownerKey !== 'string' || ownerKey.length < 40 || ownerKey.length > 128) throw new Error('Invalid private video upload credentials');
    if (!(webmBytes instanceof Uint8Array) || webmBytes.byteLength < 4 || webmBytes.byteLength > 100 * 1024 * 1024
      || webmBytes[0] !== 0x1a || webmBytes[1] !== 0x45 || webmBytes[2] !== 0xdf || webmBytes[3] !== 0xa3) throw new Error('Invalid WebM video');
    const response = await this.request(`/v1/desktop/photo-folders/${folderId}/videos/${videoId}`, {
      method: 'PUT', body: Buffer.from(webmBytes),
      headers: { authorization: `Bearer ${ownerKey}`, 'content-type': 'video/webm' }
    });
    const body: unknown = await this.readJson(response);
    if (!response.ok || !isObject(body) || body.id !== videoId) throw new Error('Video cloud upload failed');
  }

  async revokePhotoFolderShare(folderId: string, ownerKey: string): Promise<void> {
    if (!this.isConfigured()) throw new Error('Photo cloud service is not configured');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(folderId)
      || typeof ownerKey !== 'string' || ownerKey.length < 40 || ownerKey.length > 128) throw new Error('Invalid private photo folder credentials');
    const response = await this.request(`/v1/desktop/photo-folders/${folderId}/revoke`, {
      method: 'POST', headers: { authorization: `Bearer ${ownerKey}` }
    });
    const body: unknown = await this.readJson(response);
    if (!response.ok || !isObject(body) || body.ok !== true) throw new Error('Photo cloud could not revoke the private link');
  }

  async deactivate(): Promise<boolean> {
    if (!this.isConfigured()) throw new Error('License service is not configured');
    const token = this.readToken();
    if (!token) return false;
    const response = await this.request('/v1/desktop/licenses/deactivate', {
      method: 'POST', body: JSON.stringify({ deviceId: this.getDeviceId(), productId: this.options.productId, entitlement: token, idempotencyKey: randomUUID() })
    });
    const body: unknown = await this.readJson(response);
    if (!response.ok || !isObject(body) || body.ok !== true) throw new Error('The license server could not deactivate this device');
    try { unlinkSync(this.entitlementPath); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return true;
  }

  async assertFeature(feature: LicenseFeature): Promise<void> {
    const status = await this.getStatus();
    if ((status.state !== 'active' && status.state !== 'offline_grace') || !status.features.includes(feature)) {
      throw new Error(`License does not allow ${feature}`);
    }
  }

  private verifyLocal(token: string) {
    return this.verifyToken(token, true);
  }

  private verifyToken(token: string, offline: boolean) {
    return verifyEntitlement(token, this.options.trustedKeys, {
      deviceId: this.getDeviceId(), productId: this.options.productId, now: this.now(), offline
    });
  }

  private fromLocal(result: ReturnType<typeof verifyEntitlement>): LicenseSnapshot {
    if (result.state !== 'active' && result.state !== 'offline_grace') return FAILED;
    return this.fromVerification(result);
  }

  private fromVerification(result: ReturnType<typeof verifyEntitlement>): LicenseSnapshot {
    if (!result.claims) return FAILED;
    return this.snapshot(result.state, result.claims.features, result.claims.expiresAt, result.claims.offlineUntil);
  }

  private snapshot(state: LicenseState, features: LicenseFeature[], expiresAt: string | null, offlineUntil: string | null): LicenseSnapshot {
    return { state, checkedAt: new Date(this.now()).toISOString(), expiresAt, offlineUntil, features };
  }

  private request(route: string, init: RequestInit) {
    const base = this.options.apiBaseUrl.replace(/\/+$/, '');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    return this.fetcher(`${base}${route}`, {
      ...init, signal: controller.signal,
      headers: { 'content-type': 'application/json', accept: 'application/json', ...init.headers }
    }).finally(() => clearTimeout(timeout));
  }

  private async readJson(response: Response): Promise<unknown> {
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > 24_000) throw new Error('License response is too large');
    if (!response.body) throw new Error('License response is empty');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 24_000) { await reader.cancel(); throw new Error('License response is too large'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  }

  getDeviceId(): string {
    if (this.deviceIdCache) return this.deviceIdCache;
    mkdirSync(this.options.userDataPath, { recursive: true });
    try {
      const value: unknown = JSON.parse(readFileSync(this.deviceIdPath, 'utf8'));
      if (isObject(value) && typeof value.deviceId === 'string' && /^[0-9a-f-]{36}$/i.test(value.deviceId)) {
        this.deviceIdCache = value.deviceId;
        return value.deviceId;
      }
    } catch { /* Create a new device identity when none exists. */ }
    const deviceId = randomUUID();
    const temporary = `${this.deviceIdPath}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify({ deviceId }), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(temporary, this.deviceIdPath);
    this.deviceIdCache = deviceId;
    return deviceId;
  }

  private readToken(): string {
    if (!existsSync(this.entitlementPath)) return '';
    const value: unknown = JSON.parse(readFileSync(this.entitlementPath, 'utf8'));
    if (!isObject(value) || typeof value.token !== 'string' || value.token.length > 16_384) throw new Error('Invalid local entitlement file');
    return value.token;
  }

  private readLastObserved(): number | null {
    if (!existsSync(this.lastObservedPath)) return null;
    const value: unknown = JSON.parse(readFileSync(this.lastObservedPath, 'utf8'));
    if (!isObject(value) || !Number.isSafeInteger(value.timestamp) || (value.timestamp as number) < 0) throw new Error('Invalid license clock watermark');
    return value.timestamp as number;
  }

  private writeLastObserved(timestamp: number) {
    mkdirSync(this.options.userDataPath, { recursive: true });
    const temporary = `${this.lastObservedPath}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify({ timestamp }), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(temporary, this.lastObservedPath);
  }

  private writeToken(token: string) {
    mkdirSync(this.options.userDataPath, { recursive: true });
    const temporary = `${this.entitlementPath}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify({ token }), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(temporary, this.entitlementPath);
  }
}
