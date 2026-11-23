import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseAccountSettings, type AccountSettings } from '../../shared/account-settings.ts';

export type AccountSettingsResult = { settings: AccountSettings | null; source: 'server' | 'cache' | 'none' };

/**
 * Pulls the booth settings of the linked account. The last good reply is kept on this computer, so a booth that is
 * offline (or whose plan has no account link) keeps using what it had. A bad or partial reply is ignored.
 */
export class AccountSettingsSync {
  private readonly file: string;
  private readonly fetchSettings: () => Promise<unknown>;
  constructor(userDataPath: string, fetchSettings: () => Promise<unknown>) { this.fetchSettings = fetchSettings; this.file = path.join(userDataPath, 'account-settings.json'); }

  private readCache(): AccountSettings | null {
    try { return parseAccountSettings(JSON.parse(readFileSync(this.file, 'utf8'))); } catch { return null; }
  }
  private writeCache(settings: AccountSettings) {
    const temporary = `${this.file}.tmp`;
    try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(temporary, JSON.stringify(settings), { encoding: 'utf8', mode: 0o600 }); renameSync(temporary, this.file); }
    catch { try { unlinkSync(temporary); } catch { /* nothing to clean */ } }
  }
  /** Never throws: the booth must keep working whatever the network does. */
  async refresh(): Promise<AccountSettingsResult> {
    try {
      const incoming = parseAccountSettings(await this.fetchSettings());
      if (incoming) {
        const cached = this.readCache();
        // An older reply (a slow or cached response) never replaces a newer one.
        if (!cached || incoming.revision >= cached.revision) { this.writeCache(incoming); return { settings: incoming, source: 'server' }; }
        return { settings: cached, source: 'cache' };
      }
    } catch { /* offline, not linked, or no cloud plan: fall through to the saved copy */ }
    const cached = this.readCache();
    return cached ? { settings: cached, source: 'cache' } : { settings: null, source: 'none' };
  }
}
