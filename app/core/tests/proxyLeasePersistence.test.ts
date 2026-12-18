// Lease state across a daemon restart and the migration of an older database (spec
// 2026-11-19-programmable-proxy D11, R2). A second core over the same database and
// file keychain reuses the stored lease, and no table or file byte holds a password.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDatabase, SqliteProfileStore } from "@antidetect/profiles";
import { createInMemoryKeychain, openFileKeychain } from "@antidetect/proxy";
import type { IpIntel } from "@antidetect/contracts";
import { LeaseStore, ProxyStore, withIpIntel } from "../src/index.ts";
import { seedDesktopDevice, startHarness, stubLeaseChecker } from "./support/proxyHarness.ts";

const IPROYAL_USER = "iproyal-user-SECRET-4410";
const IPROYAL_BASE = "iproyal-base-SECRET-8823";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-lease-db-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function readDbFiles(): string {
  return readdirSync(dir)
    .filter((name) => name.startsWith("app.db"))
    .map((name) => readFileSync(join(dir, name)).toString("latin1"))
    .join("\n");
}

describe("lease persistence", () => {
  it("reuses the stored lease after a restart, and keeps the password out of the database", async () => {
    const keychainPath = join(dir, "secrets.json");
    const first = startHarness({ dir, keychain: await openFileKeychain(keychainPath) });
    await first.request("PUT", "/api/proxy-secrets/iproyal.username", { value: IPROYAL_USER });
    await first.request("PUT", "/api/proxy-secrets/iproyal.password", { value: IPROYAL_BASE });
    const created = await first.request("POST", "/api/profiles", {
      name: "Restart",
      deviceProfileId: "dev-desktop",
      proxy: { source: "provider", provider: "iproyal", country: "US" },
    });
    const id = (created.body as { id: string }).id;
    await first.request("POST", `/api/profiles/${id}/launch`);
    const firstLease = first.relayManagers[0]!.current()!;
    const password = firstLease.password!;
    expect(password).toMatch(new RegExp(`^${IPROYAL_BASE}_country-us_session-`));
    await first.request("POST", `/api/profiles/${id}/stop`);
    await first.close();

    const tables = new Database(join(dir, "app.db"), { readonly: true });
    const rows = (tables.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .flatMap((table) => tables.prepare(`SELECT * FROM "${table.name}"`).all())
      .map((row) => JSON.stringify(row))
      .join("\n");
    tables.close();
    // Spec 2.10 keeps the lease username in proxy_leases, as a static row keeps its own.
    for (const secret of [password, IPROYAL_BASE]) {
      expect(rows).not.toContain(secret);
      expect(readDbFiles()).not.toContain(secret);
    }

    const second = startHarness({ dir, keychain: await openFileKeychain(keychainPath) });
    await second.request("POST", `/api/profiles/${id}/launch`);
    const reused = second.relayManagers[0]!.current()!;
    expect(reused).toMatchObject({ host: firstLease.host, port: firstLease.port, password, acquiredAt: firstLease.acquiredAt });
    const faults = ((await second.request("GET", `/api/profiles/${id}/proxy/events`)).body as { fault: string }[]).map((e) => e.fault);
    expect(faults).toEqual(["reused", "acquired"]);
    expect((await second.request("GET", `/api/profiles/${id}/proxy/lease`)).body).toMatchObject({ renewals: 0 });
    await second.close();
  });

  it("acquires a fresh lease at launch when the policy says fresh", async () => {
    const keychain = createInMemoryKeychain({
      "proxy-secret/iproyal.username": IPROYAL_USER,
      "proxy-secret/iproyal.password": IPROYAL_BASE,
    });
    const harness = startHarness({ dir, keychain });
    const created = await harness.request("POST", "/api/profiles", {
      name: "Fresh",
      deviceProfileId: "dev-desktop",
      proxy: { source: "provider", provider: "iproyal", country: "US", policy: { onLaunch: "fresh" } },
    });
    const id = (created.body as { id: string }).id;
    await harness.request("POST", `/api/profiles/${id}/launch`);
    await harness.request("POST", `/api/profiles/${id}/stop`);
    await harness.request("POST", `/api/profiles/${id}/launch`);
    const [one, two] = harness.relayManagers;
    expect(two!.current()!.password).not.toBe(one!.current()?.password ?? "stopped");
    const faults = ((await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body as { fault: string }[]).map((e) => e.fault);
    expect(faults).toEqual(["acquired", "acquired"]);
    await harness.close();
  });

  it("records the exit of the lease check for the profile tile", async () => {
    const keychain = createInMemoryKeychain({
      "proxy-secret/iproyal.username": IPROYAL_USER,
      "proxy-secret/iproyal.password": IPROYAL_BASE,
    });
    const harness = startHarness({ dir, keychain, checker: stubLeaseChecker("US") });
    const created = await harness.request("POST", "/api/profiles", {
      name: "Tile",
      deviceProfileId: "dev-desktop",
      proxy: { source: "provider", provider: "iproyal", country: "US" },
    });
    const id = (created.body as { id: string }).id;
    await harness.request("POST", `/api/profiles/${id}/launch`);
    const summary = ((await harness.request("GET", "/api/profiles")).body as { proxyState: string; exitCountry: string }[])[0]!;
    expect(summary).toMatchObject({ proxyState: "ok", exitCountry: "US" });
    await harness.close();
  });

  it("records the IP intel of the lease exit on the proxy (spec D42)", async () => {
    const keychain = createInMemoryKeychain({
      "proxy-secret/iproyal.username": IPROYAL_USER,
      "proxy-secret/iproyal.password": IPROYAL_BASE,
    });
    const base = stubLeaseChecker("US");
    const intelFor = async (ip: string): Promise<IpIntel> => ({
      ip,
      country: "US",
      region: null,
      city: "Chicago",
      isp: null,
      org: null,
      asn: null,
      connection: "residential",
      vpn: null,
      proxy: false,
      tor: null,
      hosting: false,
      geo: { lat: 41.88, lon: -87.63 },
      sources: [{ name: "ip-api.com", ok: true }],
      checkedAt: "t",
    });
    const checker = Object.assign(withIpIntel(base, intelFor), { configs: base.configs });
    const harness = startHarness({ dir, keychain, checker });
    const created = await harness.request("POST", "/api/profiles", {
      name: "Intel",
      deviceProfileId: "dev-desktop",
      proxy: { source: "provider", provider: "iproyal", country: "US" },
    });
    const id = (created.body as { id: string }).id;
    await harness.request("POST", `/api/profiles/${id}/launch`);
    const detail = (await harness.request("GET", `/api/profiles/${id}`)).body as { proxy: { lastIntel: IpIntel | null } };
    expect(detail.proxy.lastIntel).toMatchObject({ ip: "203.0.113.1", city: "Chicago" });
    await harness.close();
  });
});

describe("lease state", () => {
  it("reads ok, then warn after a renewal for an upstream fault, then ok after a routine renewal", async () => {
    seedDesktopDevice(join(dir, "devices.db"));
    const db = openDatabase(join(dir, "app.db"));
    const profile = await new SqliteProfileStore({ db, dataRoot: dir }).create({ name: "S", deviceProfileId: "dev-desktop" });
    const store = new LeaseStore(db, createInMemoryKeychain());
    expect(store.state(profile.id)).toBe("unchecked");
    const lease = { type: "HTTP" as const, host: "gw.example", port: 1, acquiredAt: 1_000 };
    await store.save(profile.id, "provider", lease, "203.0.113.9", null);
    store.recordEvent(profile.id, { at: 1_000, fault: "acquired", fromExit: null, toExit: "203.0.113.9" });
    expect(store.state(profile.id)).toBe("ok");
    await store.save(profile.id, "provider", { ...lease, acquiredAt: 2_000 }, "203.0.113.10", null);
    store.recordEvent(profile.id, { at: 2_000, fault: "auth_rejected", fromExit: "203.0.113.9", toExit: "203.0.113.10" });
    expect(store.state(profile.id)).toBe("warn");
    expect(store.dto(profile.id)).toMatchObject({ lastFault: "auth_rejected", renewals: 1 });
    store.recordEvent(profile.id, { at: 3_000, fault: "expired", fromExit: "203.0.113.10", toExit: "203.0.113.10" });
    expect(store.state(profile.id)).toBe("ok");
    expect(store.recentExits(profile.id, 5)).toEqual(["203.0.113.10", "203.0.113.9"]);
    db.close();
  });
});

describe("migration of a database from before proxy sources", () => {
  it("reads every existing proxy row as static and launches it with the same config", async () => {
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      `CREATE TABLE proxies (id TEXT PRIMARY KEY, type TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL,
        username TEXT, credential_ref TEXT, provider TEXT, last_checked_at TEXT, last_exit_ip TEXT,
        last_exit_country TEXT, last_latency_ms INTEGER, created_at TEXT NOT NULL);
       INSERT INTO proxies (id, type, host, port, username, credential_ref, provider, created_at)
        VALUES ('proxy-old', 'SOCKS5', 'old.example', 1080, 'u', 'proxy/proxy-old/password', 'webshare', '2026-01-01T00:00:00Z');`,
    );
    old.close();

    const db = openDatabase(path);
    const store = new ProxyStore(db, createInMemoryKeychain({ "proxy/proxy-old/password": "old-pw" }));
    expect(store.record("proxy-old")).toMatchObject({
      source: "static",
      sourceConfig: null,
      type: "SOCKS5",
      host: "old.example",
      port: 1080,
      username: "u",
      provider: "webshare",
      credentialSet: true,
    });
    expect(await store.toProxyConfig("proxy-old")).toEqual({
      type: "SOCKS5",
      host: "old.example",
      port: 1080,
      username: "u",
      password: "old-pw",
    });
    expect(store.state("proxy-old")).toBe("unchecked");
    db.close();
  });
});
