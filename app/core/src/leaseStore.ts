// The lease state of a profile proxy or of one proxy rule (spec
// 2026-11-19-programmable-proxy D11, 2.10; tab-and-domain-proxy spec 2.8): one
// proxy_leases row, the proxy_lease_events log, and the lease password in the keychain.
// The password never reaches a table, and no DTO here carries a username or a password.

import type { Db } from "@antidetect/profiles";
import type { ProxyType } from "@antidetect/contracts";
import type { GateReport, KeychainStore, Lease, LeaseEvent, LeaseFault } from "@antidetect/proxy";

export interface LeaseDto {
  source: "provider" | "script";
  type: ProxyType;
  host: string;
  port: number;
  country: string | null;
  exitIp: string | null;
  acquiredAt: string | null;
  expiresAt: string | null;
  renewals: number;
  lastFault: string | null;
  // The last exit gate report of the installed lease (exit gate 2.2).
  gate: GateReport | null;
}

export interface LeaseEventDto {
  at: string;
  fault: string;
  fromExit: string | null;
  toExit: string | null;
  message: string | null;
}

interface LeaseRow {
  profile_id: string;
  source: "provider" | "script";
  type: ProxyType;
  host: string;
  port: number;
  username: string | null;
  country: string | null;
  exit_ip: string | null;
  acquired_at: string;
  expires_at: string | null;
  renewals: number;
  last_fault: string | null;
  gate_json: string | null;
}

interface EventRow {
  at: string;
  fault: string;
  from_exit: string | null;
  to_exit: string | null;
  message: string | null;
}

// Faults that mean the upstream misbehaved. A renewal for one of them leaves the
// profile in the warn state. expired and manual are routine renewals.
const WARN_FAULTS: ReadonlySet<string> = new Set<LeaseFault>([
  "auth_rejected",
  "unavailable",
  "connect_failed",
  "timeout",
  "country_mismatch",
  "reputation",
]);

const EVENT_LIMIT = 100;
// The rule id of the profile proxy itself.
export const PROFILE_LEASE = "";

export function leasePasswordKey(profileId: string, ruleId: string = PROFILE_LEASE): string {
  return ruleId === PROFILE_LEASE ? `proxy-lease/${profileId}/password` : `proxy-lease/${profileId}/${ruleId}/password`;
}

function isoOrNull(epochMs: number | undefined): string | null {
  return epochMs === undefined ? null : new Date(epochMs).toISOString();
}

export class LeaseStore {
  constructor(
    private readonly db: Db,
    private readonly keychain: KeychainStore,
  ) {}

  private row(profileId: string, ruleId: string): LeaseRow | null {
    const row = this.db.prepare("SELECT * FROM proxy_leases WHERE profile_id = ? AND rule_id = ?").get(profileId, ruleId) as
      | LeaseRow
      | undefined;
    return row ?? null;
  }

  // The stored lease with its keychain password, for a launch that reuses it.
  async load(profileId: string, ruleId = PROFILE_LEASE): Promise<Lease | null> {
    const row = this.row(profileId, ruleId);
    if (!row) return null;
    const lease: Lease = { type: row.type, host: row.host, port: row.port, acquiredAt: Date.parse(row.acquired_at) };
    if (row.username !== null) lease.username = row.username;
    if (row.country !== null) lease.country = row.country;
    if (row.expires_at !== null) lease.expiresAt = Date.parse(row.expires_at);
    const password = await this.keychain.get(leasePasswordKey(profileId, ruleId));
    if (password !== null && password.length > 0) lease.password = password;
    return lease;
  }

  // Upsert the lease. A lease other than the stored one counts one renewal.
  async save(
    profileId: string,
    source: "provider" | "script",
    lease: Lease,
    exitIp: string | null,
    gate: GateReport | null,
    ruleId = PROFILE_LEASE,
  ): Promise<void> {
    const previous = this.row(profileId, ruleId);
    const acquiredAt = new Date(lease.acquiredAt).toISOString();
    const same =
      previous !== null &&
      previous.acquired_at === acquiredAt &&
      previous.host === lease.host &&
      previous.port === lease.port &&
      previous.username === (lease.username ?? null);
    const renewals = previous === null ? 0 : previous.renewals + (same ? 0 : 1);
    this.db
      .prepare(
        `INSERT INTO proxy_leases (profile_id, rule_id, source, type, host, port, username, country, exit_ip, acquired_at, expires_at, renewals, last_fault, gate_json)
         VALUES (@profile_id, @rule_id, @source, @type, @host, @port, @username, @country, @exit_ip, @acquired_at, @expires_at, @renewals, @last_fault, @gate_json)
         ON CONFLICT(profile_id, rule_id) DO UPDATE SET source = excluded.source, type = excluded.type, host = excluded.host,
           port = excluded.port, username = excluded.username, country = excluded.country, exit_ip = excluded.exit_ip,
           acquired_at = excluded.acquired_at, expires_at = excluded.expires_at, renewals = excluded.renewals,
           gate_json = excluded.gate_json`,
      )
      .run({
        profile_id: profileId,
        rule_id: ruleId,
        source,
        type: lease.type,
        host: lease.host,
        port: lease.port,
        username: lease.username ?? null,
        country: lease.country ?? null,
        exit_ip: exitIp ?? (same ? previous.exit_ip : null),
        acquired_at: acquiredAt,
        expires_at: isoOrNull(lease.expiresAt),
        renewals,
        last_fault: null,
        gate_json: gate ? JSON.stringify(gate) : null,
      });
    if (lease.password) await this.keychain.set(leasePasswordKey(profileId, ruleId), lease.password);
    else await this.keychain.remove(leasePasswordKey(profileId, ruleId));
  }

  // Log an event. A successful renewal sets or clears last_fault (WARN_FAULTS).
  recordEvent(profileId: string, event: LeaseEvent, ruleId = PROFILE_LEASE): void {
    this.db
      .prepare(
        "INSERT INTO proxy_lease_events (profile_id, at, fault, from_exit, to_exit, message, rule_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(profileId, new Date(event.at).toISOString(), event.fault, event.fromExit, event.toExit, event.message ?? null, ruleId);
    // exit_changed comes before the reuse decides, so it leaves last_fault to the event after it.
    if (event.fault === "reused" || event.fault === "exit_changed") return;
    const lastFault = WARN_FAULTS.has(event.fault) ? event.fault : null;
    this.db.prepare("UPDATE proxy_leases SET last_fault = ? WHERE profile_id = ? AND rule_id = ?").run(lastFault, profileId, ruleId);
  }

  // Drop the lease row and its password. The events stay unless asked.
  async clear(profileId: string, withEvents = false, ruleId = PROFILE_LEASE): Promise<void> {
    this.db.prepare("DELETE FROM proxy_leases WHERE profile_id = ? AND rule_id = ?").run(profileId, ruleId);
    if (withEvents) this.db.prepare("DELETE FROM proxy_lease_events WHERE profile_id = ? AND rule_id = ?").run(profileId, ruleId);
    await this.keychain.remove(leasePasswordKey(profileId, ruleId));
  }

  // Gives the lease, the events and the password of one rule to another, which loses its own.
  async move(profileId: string, fromRule: string, toRule: string): Promise<void> {
    const password = await this.keychain.get(leasePasswordKey(profileId, fromRule));
    await this.clear(profileId, true, toRule);
    this.db.transaction(() => {
      for (const table of ["proxy_leases", "proxy_lease_events"]) {
        this.db.prepare(`UPDATE ${table} SET rule_id = ? WHERE profile_id = ? AND rule_id = ?`).run(toRule, profileId, fromRule);
      }
    })();
    if (password !== null && password.length > 0) await this.keychain.set(leasePasswordKey(profileId, toRule), password);
    await this.keychain.remove(leasePasswordKey(profileId, fromRule));
  }

  dto(profileId: string, ruleId = PROFILE_LEASE): LeaseDto | null {
    const row = this.row(profileId, ruleId);
    if (!row) return null;
    return {
      source: row.source,
      type: row.type,
      host: row.host,
      port: row.port,
      country: row.country,
      exitIp: row.exit_ip,
      acquiredAt: row.acquired_at,
      expiresAt: row.expires_at,
      renewals: row.renewals,
      lastFault: row.last_fault,
      gate: row.gate_json === null ? null : (JSON.parse(row.gate_json) as GateReport),
    };
  }

  events(profileId: string, limit = EVENT_LIMIT, ruleId = PROFILE_LEASE): LeaseEventDto[] {
    const rows = this.db
      .prepare(
        "SELECT at, fault, from_exit, to_exit, message FROM proxy_lease_events WHERE profile_id = ? AND rule_id = ? ORDER BY id DESC LIMIT ?",
      )
      .all(profileId, ruleId, limit) as EventRow[];
    return rows.map((row) => ({
      at: row.at,
      fault: row.fault,
      fromExit: row.from_exit,
      toExit: row.to_exit,
      message: row.message,
    }));
  }

  // The last distinct exits of a profile, newest first, then the exit of each current lease.
  // Webshare skips them, so two rules of a profile get two addresses (tab-and-domain-proxy D10).
  recentExits(profileId: string, count: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT to_exit FROM proxy_lease_events WHERE profile_id = ? AND to_exit IS NOT NULL
         GROUP BY to_exit ORDER BY MAX(id) DESC LIMIT ?`,
      )
      .all(profileId, count) as { to_exit: string }[];
    const held = this.db.prepare("SELECT exit_ip FROM proxy_leases WHERE profile_id = ? AND exit_ip IS NOT NULL").all(profileId) as {
      exit_ip: string;
    }[];
    return [...new Set([...rows.map((row) => row.to_exit), ...held.map((row) => row.exit_ip)])];
  }

  // ok with a clean lease, warn with a lease after a fault, fail when the last
  // event is a renewal that left no lease, else unchecked.
  state(profileId: string, ruleId = PROFILE_LEASE): "ok" | "warn" | "fail" | "unchecked" {
    const row = this.row(profileId, ruleId);
    if (row) return row.last_fault === null ? "ok" : "warn";
    const last = this.db
      .prepare("SELECT fault FROM proxy_lease_events WHERE profile_id = ? AND rule_id = ? ORDER BY id DESC LIMIT 1")
      .get(profileId, ruleId) as { fault: string } | undefined;
    if (last && last.fault !== "acquired" && last.fault !== "reused") return "fail";
    return "unchecked";
  }
}
