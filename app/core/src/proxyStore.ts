// The proxies table of the app database (spec sections 2.5, 2.11). The core
// owns it: the profiles store references a proxy by id, and app/proxy holds the
// stateless proxy logic. A proxy row never holds the password. The secret goes
// to the OS keychain under the credential ref, and the row keeps only the ref
// name. toProxyConfig reads the password back from the keychain at launch.
// A provider or script row (spec 2026-11-19-programmable-proxy D1) holds no
// endpoint: its settings sit in source_json, and the lease holds the endpoint.

import type { Db } from "@antidetect/profiles";
import type { IpIntel, ProxyConfig, ProxyType } from "@antidetect/contracts";
import type { KeychainStore } from "@antidetect/proxy";
import { newProxyId } from "./ids.ts";
import {
  parseSourceJson,
  type ProxySourceKind,
  type SourceConfig,
  type SourceProxyInput,
} from "./proxySourceConfig.ts";

export type ProxyProvider = "iproyal" | "webshare" | "dataimpulse";
export type ProxyState = "ok" | "warn" | "fail" | "recovering" | "unchecked" | "none";

// Today's shape. An absent source means static.
export interface StaticProxyInput {
  source?: "static";
  type: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
  provider?: ProxyProvider | null;
}

export type ProxyInput = StaticProxyInput | SourceProxyInput;

// What the store writes: a static endpoint, or validated source settings.
export type StoredProxyInput = StaticProxyInput | { source: "provider" | "script"; config: SourceConfig };

export interface ProxyRecord {
  id: string;
  source: ProxySourceKind;
  sourceConfig: SourceConfig | null;
  type: ProxyType;
  host: string;
  port: number;
  username: string | null;
  provider: ProxyProvider | null;
  credentialSet: boolean;
  lastExitIp: string | null;
  lastExitCountry: string | null;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  // The exit IP intel from the last check (spec D42).
  lastIntel: IpIntel | null;
}

interface ProxyRow {
  id: string;
  type: ProxyType;
  host: string;
  port: number;
  username: string | null;
  credential_ref: string | null;
  provider: ProxyProvider | null;
  last_checked_at: string | null;
  last_exit_ip: string | null;
  last_exit_country: string | null;
  last_latency_ms: number | null;
  created_at: string;
  source: ProxySourceKind;
  source_json: string | null;
  last_intel: string | null;
}

const COLUMNS =
  "id, type, host, port, username, credential_ref, provider, last_checked_at, last_exit_ip, last_exit_country, last_latency_ms, created_at, source, source_json, last_intel";

// The row values of a provider or script proxy. The lease holds the endpoint.
const NO_ENDPOINT = { type: "HTTP" as const, host: "", port: 0 };

interface RowValues {
  type: ProxyType;
  host: string;
  port: number;
  username: string | null;
  provider: ProxyProvider | null;
  source: ProxySourceKind;
  source_json: string | null;
}

function rowValues(input: StoredProxyInput): RowValues {
  if ("config" in input) {
    return {
      ...NO_ENDPOINT,
      username: null,
      provider: input.config.provider ?? null,
      source: input.source,
      source_json: JSON.stringify(input.config),
    };
  }
  return {
    type: input.type,
    host: input.host,
    port: input.port,
    username: input.username ?? null,
    provider: input.provider ?? null,
    source: "static",
    source_json: null,
  };
}

function passwordOf(input: StoredProxyInput): string | null {
  if ("config" in input) return null;
  return typeof input.password === "string" && input.password.length > 0 ? input.password : null;
}

// An input with a username and no password keeps the stored secret: the editor
// leaves an unchanged password out. An input with no username has no credential.
function keepsSecret(input: StoredProxyInput): boolean {
  return !("config" in input) && passwordOf(input) === null && (input.username ?? "").length > 0;
}

function credentialRef(id: string): string {
  return `proxy/${id}/password`;
}

export class ProxyStore {
  private readonly db: Db;
  private readonly keychain: KeychainStore;

  constructor(db: Db, keychain: KeychainStore) {
    this.db = db;
    this.keychain = keychain;
  }

  getRow(id: string): ProxyRow | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM proxies WHERE id = ?`).get(id) as ProxyRow | undefined;
    return row ?? null;
  }

  async create(input: StoredProxyInput): Promise<string> {
    const id = newProxyId();
    const password = passwordOf(input);
    this.db
      .prepare(
        `INSERT INTO proxies (id, type, host, port, username, credential_ref, provider, created_at, source, source_json)
         VALUES (@id, @type, @host, @port, @username, @credential_ref, @provider, @created_at, @source, @source_json)`,
      )
      .run({
        id,
        ...rowValues(input),
        credential_ref: password !== null ? credentialRef(id) : null,
        created_at: new Date().toISOString(),
      });
    if (password !== null) await this.keychain.set(credentialRef(id), password);
    return id;
  }

  // Update the host, port, username and provider in place, and replace the
  // stored password when the input carries one. An absent password keeps the
  // stored secret under keepsSecret, else the secret goes. A provider or script
  // source has no endpoint of its own, so it never keeps one.
  async update(id: string, input: StoredProxyInput): Promise<void> {
    const password = passwordOf(input);
    const values = rowValues(input);
    const existingRef = this.getRow(id)?.credential_ref ?? null;
    const keepRef = keepsSecret(input) ? existingRef : null;
    this.db
      .prepare(
        `UPDATE proxies SET type = @type, host = @host, port = @port, username = @username,
         credential_ref = @credential_ref, provider = @provider, source = @source,
         source_json = @source_json WHERE id = @id`,
      )
      .run({ id, ...values, credential_ref: password !== null ? credentialRef(id) : keepRef });
    if (password !== null) await this.keychain.set(credentialRef(id), password);
    else if (existingRef !== null && keepRef === null) await this.keychain.remove(existingRef);
  }

  // A clone shares its source's proxy row until one of them gets its own. A proxy rule of
  // any profile counts too (tab-and-domain-proxy D10).
  usedByOtherProfile(id: string, profileId: string): boolean {
    return (
      this.db.prepare("SELECT 1 FROM profiles WHERE proxy_id = ? AND id != ?").get(id, profileId) !== undefined ||
      this.db.prepare("SELECT 1 FROM proxy_rules WHERE proxy_id = ?").get(id) !== undefined
    );
  }

  // The row as an input with its secret, or null for no row.
  async storedInput(id: string): Promise<StoredProxyInput | null> {
    const row = this.getRow(id);
    if (!row) return null;
    if (row.source !== "static") return { source: row.source, config: parseSourceJson(row.source_json)! };
    const { type, host, port, username, password } = (await this.toProxyConfig(id))!;
    return {
      type,
      host,
      port,
      ...(username === undefined ? {} : { username }),
      ...(password === undefined ? {} : { password }),
      ...(row.provider === null ? {} : { provider: row.provider }),
    };
  }

  // A new row for a profile that leaves a shared row (bulk-actions spec 2.7 rule 4).
  // The new row copies the shared row's secret under keepsSecret, as update keeps it.
  async createFromShared(sharedId: string, input: StoredProxyInput): Promise<string> {
    const sharedRef = this.getRow(sharedId)?.credential_ref ?? null;
    if ("config" in input || !keepsSecret(input) || sharedRef === null) return this.create(input);
    const secret = await this.keychain.get(sharedRef);
    return this.create(secret !== null && secret.length > 0 ? { ...input, password: secret } : input);
  }

  // Delete the proxy of a deleted profile with its keychain entry. A row another
  // profile still uses stays.
  async removeUnshared(id: string, profileId: string): Promise<void> {
    const row = this.getRow(id);
    if (!row) return;
    if (this.usedByOtherProfile(id, profileId)) return;
    if (row.credential_ref !== null) await this.keychain.remove(row.credential_ref);
    this.db.prepare("DELETE FROM proxies WHERE id = ?").run(id);
  }

  recordCheck(
    id: string,
    exitIp: string | null,
    country: string | null,
    latencyMs: number | null,
    checkedAt: string,
    intel: IpIntel | null,
  ): void {
    this.db
      .prepare(
        `UPDATE proxies SET last_checked_at = @checked_at, last_exit_ip = @exit_ip,
         last_exit_country = @country, last_latency_ms = @latency_ms, last_intel = @intel WHERE id = @id`,
      )
      .run({
        id,
        checked_at: checkedAt,
        exit_ip: exitIp,
        country,
        latency_ms: latencyMs,
        intel: intel ? JSON.stringify(intel) : null,
      });
  }

  // The launch config, with the password read from the keychain. A proxy with a
  // credential ref but no stored secret launches without one, never with a blank.
  async toProxyConfig(id: string): Promise<ProxyConfig | null> {
    const row = this.getRow(id);
    if (!row) return null;
    const config: ProxyConfig = { type: row.type, host: row.host, port: row.port };
    if (row.username) config.username = row.username;
    if (row.credential_ref) {
      const password = await this.keychain.get(row.credential_ref);
      if (password !== null && password.length > 0) config.password = password;
    }
    return config;
  }

  record(id: string): ProxyRecord | null {
    const row = this.getRow(id);
    return row ? this.toRecord(row) : null;
  }

  toRecord(row: ProxyRow): ProxyRecord {
    return {
      id: row.id,
      source: row.source,
      sourceConfig: parseSourceJson(row.source_json),
      type: row.type,
      host: row.host,
      port: row.port,
      username: row.username,
      provider: row.provider,
      credentialSet: row.credential_ref !== null,
      lastExitIp: row.last_exit_ip,
      lastExitCountry: row.last_exit_country,
      lastLatencyMs: row.last_latency_ms,
      lastCheckedAt: row.last_checked_at,
      lastIntel: row.last_intel ? (JSON.parse(row.last_intel) as IpIntel) : null,
    };
  }

  state(proxyId: string | undefined): ProxyState {
    if (!proxyId) return "none";
    const row = this.getRow(proxyId);
    if (!row) return "none";
    return row.last_checked_at ? "ok" : "unchecked";
  }
}
