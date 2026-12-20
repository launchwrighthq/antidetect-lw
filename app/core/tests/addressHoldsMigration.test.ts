// An app database from before address holds and lease recovery: the core start seeds one
// hold per Webshare lease row, profile and rule rows alike, from its acquired_at, changes
// no lease row, and leaves no row recovering.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDatabase, SqliteProfileStore } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { createProxyControl, ProxyStore } from "../src/index.ts";
import { sourceConfigFromInput, type SourceProxyInput } from "../src/proxySourceConfig.ts";
import { stubLeaseChecker } from "./support/proxyHarness.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-holds-migration-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const LEASE_COLUMNS = "profile_id, rule_id, source, type, host, port, username, country, exit_ip, acquired_at, expires_at, renewals, last_fault, gate_json";

describe("the address holds migration", () => {
  it("seeds a hold per Webshare lease row and leaves every lease row as it was", async () => {
    const path = join(dir, "app.db");
    const keychain = createInMemoryKeychain();
    const db = openDatabase(path);
    const proxyStore = new ProxyStore(db, keychain);
    const proxyOf = (input: SourceProxyInput) => proxyStore.create({ source: input.source, config: sourceConfigFromInput(input) });
    const webshare = await proxyOf({ source: "provider", provider: "webshare", country: "US" });
    const ruleProxy = await proxyOf({ source: "provider", provider: "webshare", country: "DE" });
    const iproyal = await proxyOf({ source: "provider", provider: "iproyal", country: "US" });
    const profiles = new SqliteProfileStore({ db, dataRoot: dir });
    const one = (await profiles.create({ name: "One", deviceProfileId: "dev", proxyId: webshare })).id;
    const two = (await profiles.create({ name: "Two", deviceProfileId: "dev", proxyId: iproyal })).id;
    const now = "2026-01-01T00:00:00.000Z";
    db.prepare("INSERT INTO proxy_rules (id, profile_id, kind, proxy_id, created_at, updated_at) VALUES (?, ?, 'domain', ?, ?, ?)").run(
      "rule-1",
      one,
      ruleProxy,
      now,
      now,
    );
    const lease = db.prepare(`INSERT INTO proxy_leases (${LEASE_COLUMNS}) VALUES (?, ?, 'provider', 'HTTP', ?, ?, 'u', ?, ?, ?, NULL, 2, NULL, NULL)`);
    lease.run(one, "", "198.51.100.1", 6000, "US", "203.0.113.1", "2026-01-02T00:00:00.000Z");
    lease.run(one, "rule-1", "198.51.100.7", 6001, "DE", "203.0.113.7", "2026-01-03T00:00:00.000Z");
    lease.run(two, "", "geo.iproyal.com", 12321, "US", "203.0.113.9", "2026-01-04T00:00:00.000Z");
    db.close();

    // The database of the release before: no holds table and no recovery or reason columns.
    const old = new Database(path);
    old.exec(`DROP TABLE proxy_address_holds;
      ALTER TABLE proxy_leases DROP COLUMN recovering_since;
      ALTER TABLE proxy_leases DROP COLUMN next_attempt_at;
      ALTER TABLE proxy_lease_events DROP COLUMN reason;`);
    const before = old.prepare(`SELECT ${LEASE_COLUMNS} FROM proxy_leases ORDER BY profile_id, rule_id`).all();
    old.close();

    const migrated = openDatabase(path);
    migrated.prepare("UPDATE proxy_leases SET recovering_since = ?, next_attempt_at = ? WHERE profile_id = ? AND rule_id = ''").run(now, now, one);
    const control = createProxyControl({
      db: migrated,
      keychain,
      proxyStore: new ProxyStore(migrated, keychain),
      checker: stubLeaseChecker(),
      identityFor: async () => ({ userAgent: "Mozilla/5.0 Test", acceptLanguage: "en-US" }),
    });

    const holds = migrated.prepare("SELECT profile_id, rule_id, host, port, claimed_at FROM proxy_address_holds ORDER BY rule_id").all();
    expect(holds).toEqual([
      { profile_id: one, rule_id: "", host: "198.51.100.1", port: 6000, claimed_at: "2026-01-02T00:00:00.000Z" },
      { profile_id: one, rule_id: "rule-1", host: "198.51.100.7", port: 6001, claimed_at: "2026-01-03T00:00:00.000Z" },
    ]);
    expect(migrated.prepare(`SELECT ${LEASE_COLUMNS} FROM proxy_leases ORDER BY profile_id, rule_id`).all()).toEqual(before);
    expect(migrated.prepare("SELECT COUNT(*) FROM proxy_leases WHERE recovering_since IS NOT NULL OR next_attempt_at IS NOT NULL").pluck().get()).toBe(0);
    expect(control.proxyLeases.state(one)).toBe("ok");
    expect(control.addressHolds.holderCounts()).toEqual(new Map([["198.51.100.1:6000", 1], ["198.51.100.7:6001", 1]]));

    // A second start changes nothing.
    createProxyControl({
      db: migrated,
      keychain,
      proxyStore: new ProxyStore(migrated, keychain),
      checker: stubLeaseChecker(),
      identityFor: async () => ({ userAgent: "Mozilla/5.0 Test", acceptLanguage: "en-US" }),
    });
    expect(migrated.prepare("SELECT profile_id, rule_id, host, port, claimed_at FROM proxy_address_holds ORDER BY rule_id").all()).toEqual(holds);
    migrated.close();
  });

  it("keeps a hold whose lease row is gone, as a restore leaves one", async () => {
    const keychain = createInMemoryKeychain();
    const db = openDatabase(join(dir, "app.db"));
    const profileId = (await new SqliteProfileStore({ db, dataRoot: dir }).create({ name: "Orphan", deviceProfileId: "dev" })).id;
    db.prepare("INSERT INTO proxy_address_holds (profile_id, rule_id, host, port, claimed_at) VALUES (?, '', '198.51.100.4', 6000, ?)").run(
      profileId,
      "2026-01-01T00:00:00.000Z",
    );
    const control = createProxyControl({
      db,
      keychain,
      proxyStore: new ProxyStore(db, keychain),
      checker: stubLeaseChecker(),
      identityFor: async () => ({ userAgent: "Mozilla/5.0 Test", acceptLanguage: "en-US" }),
    });
    expect(control.addressHolds.holderCounts().get("198.51.100.4:6000")).toBe(1);
    db.close();
  });
});
