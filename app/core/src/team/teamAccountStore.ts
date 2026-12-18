// Where the team account of this core lives (team-sharing spec 2.4, 3.1). The
// public part sits in app.db, team_cache key "account". The session token and
// the machine private key sit in the keychain under team/session and
// team/machine-key. Nothing secret goes to app.db.

import type { GroupLevel, TeamRole } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import type { KeychainStore } from "@antidetect/proxy";

export const SESSION_KEYCHAIN_KEY = "team/session";
export const MACHINE_KEYCHAIN_KEY = "team/machine-key";
const ACCOUNT_CACHE_KEY = "account";

// userId null means signed out with the server address kept.
export interface TeamAccountRecord {
  serverUrl: string;
  userId: string | null;
  email: string | null;
  role: TeamRole | null;
  grants: Record<string, GroupLevel>;
  machineId: string | null;
  machineName: string | null;
  machinePublicKey: string | null;
  approved: boolean;
}

export class TeamAccountStore {
  private readonly db: Db;
  private readonly keychain: KeychainStore;
  private readonly now: () => Date;

  constructor(db: Db, keychain: KeychainStore, now: () => Date = () => new Date()) {
    this.db = db;
    this.keychain = keychain;
    this.now = now;
  }

  read(): TeamAccountRecord | null {
    return readCache<TeamAccountRecord>(this.db, ACCOUNT_CACHE_KEY);
  }

  write(record: TeamAccountRecord): void {
    writeCache(this.db, ACCOUNT_CACHE_KEY, record, this.now());
  }

  update(patch: Partial<TeamAccountRecord>): TeamAccountRecord {
    const current = this.read();
    if (!current) throw new Error("no team account is stored; connect to a team server first");
    const next = { ...current, ...patch };
    this.write(next);
    return next;
  }

  sessionToken(): Promise<string | null> {
    return this.keychain.get(SESSION_KEYCHAIN_KEY);
  }

  async setSessionToken(token: string | null): Promise<void> {
    if (token === null) await this.keychain.remove(SESSION_KEYCHAIN_KEY);
    else await this.keychain.set(SESSION_KEYCHAIN_KEY, token);
  }

  machineKey(): Promise<string | null> {
    return this.keychain.get(MACHINE_KEYCHAIN_KEY);
  }

  setMachineKey(privateKey: string): Promise<void> {
    return this.keychain.set(MACHINE_KEYCHAIN_KEY, privateKey);
  }
}

export function readCache<T>(db: Db, key: string): T | null {
  const row = db.prepare("SELECT json FROM team_cache WHERE key = ?").get(key) as { json: string } | undefined;
  return row ? (JSON.parse(row.json) as T) : null;
}

export function writeCache(db: Db, key: string, value: unknown, at: Date): void {
  db.prepare(
    "INSERT INTO team_cache (key, json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
  ).run(key, JSON.stringify(value), at.toISOString());
}
