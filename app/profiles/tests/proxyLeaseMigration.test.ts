// The lease step of openDatabase (tab-and-domain-proxy spec 2.8, 3.1, R5): a database from
// before the proxy rules keeps every lease and every lease event under the profile proxy.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, readAppSchemaSql } from "../src/db.ts";
import { migrateProxyLeases } from "../src/proxyLeaseMigration.ts";

const LEASE_COLUMNS = "profile_id, source, type, host, port, username, country, exit_ip, acquired_at, expires_at, renewals, last_fault, gate_json";

let dir: string;
let path: string;

async function writeOldDatabase(): Promise<{ leases: unknown[]; events: unknown[] }> {
  const old = new Database(path);
  old.exec(await readFile(new URL("./fixtures/app-schema-pre-proxy-rules.sql", import.meta.url), "utf8"));
  const profile = old.prepare(
    `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
     VALUES (?, ?, 'dev-1', '/tmp/none', 'c', 'a', 'w', 'r', '2026-12-01T00:00:00.000Z')`,
  );
  const lease = old.prepare(
    `INSERT INTO proxy_leases (${LEASE_COLUMNS}) VALUES (?, 'provider', 'HTTP', ?, 12321, 'user', 'US', '203.0.113.7', ?, NULL, 4, 'timeout', '{"rejected":null}')`,
  );
  const event = old.prepare("INSERT INTO proxy_lease_events (profile_id, at, fault, from_exit, to_exit, message) VALUES (?, ?, ?, NULL, '203.0.113.7', ?)");
  for (const id of ["p1", "p2"]) {
    profile.run(id, id);
    lease.run(id, `${id}.example.com`, `2026-12-01T0${id.slice(1)}:00:00.000Z`);
    for (const fault of ["acquired", "timeout"]) event.run(id, "2026-12-01T00:00:00.000Z", fault, `${fault} of ${id}`);
  }
  const rows = { leases: old.prepare("SELECT * FROM proxy_leases").all(), events: old.prepare("SELECT * FROM proxy_lease_events").all() };
  old.close();
  return rows;
}

function withRule(rows: unknown[]): unknown[] {
  return rows.map((row) => ({ ...(row as object), rule_id: "" }));
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-lease-step-"));
  path = join(dir, "app.db");
});

afterEach(() => rm(dir, { recursive: true, force: true }));

describe("a database from before the proxy rules", () => {
  it("keeps every lease and every event, and a second open changes nothing", async () => {
    const before = await writeOldDatabase();
    for (let open = 0; open < 2; open += 1) {
      const db = openDatabase(path);
      // Columns added after the proxy rules read NULL on a migrated row.
      const leases = withRule(before.leases).map((row) => ({ ...(row as object), recovering_since: null, next_attempt_at: null, exit_region: null }));
      expect(db.prepare("SELECT * FROM proxy_leases").all()).toEqual(leases);
      const events = withRule(before.events).map((row) => ({ ...(row as object), reason: null, recovering: null }));
      expect(db.prepare("SELECT * FROM proxy_lease_events").all()).toEqual(events);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'proxy_leases%'").pluck().all()).toEqual(["proxy_leases"]);
      expect(db.pragma("foreign_key_check")).toEqual([]);
      db.close();
    }
  });

  it("takes a second lease of a profile for a rule, and drops both with the profile", async () => {
    await writeOldDatabase();
    const db = openDatabase(path);
    const insert = db.prepare("INSERT INTO proxy_leases (profile_id, rule_id, source, type, host, port, acquired_at) VALUES ('p1', ?, 'script', 'HTTP', 'h', 1, 't')");
    insert.run("rule-1");
    expect(() => insert.run("rule-1")).toThrow(/UNIQUE/);
    db.prepare("DELETE FROM profiles WHERE id = 'p1'").run();
    expect(db.prepare("SELECT profile_id FROM proxy_leases").pluck().all()).toEqual(["p2"]);
    db.close();
  });

  it("copies the columns that an older lease table has", () => {
    const old = new Database(path);
    old.exec(
      `CREATE TABLE proxy_leases (profile_id TEXT PRIMARY KEY, source TEXT NOT NULL, type TEXT NOT NULL, host TEXT NOT NULL,
         port INTEGER NOT NULL, username TEXT, country TEXT, exit_ip TEXT, acquired_at TEXT NOT NULL, expires_at TEXT,
         renewals INTEGER NOT NULL DEFAULT 0, last_fault TEXT);`,
    );
    // Before the foreign keys of openDatabase, so the row needs no profile.
    old.pragma("foreign_keys = OFF");
    old.exec("INSERT INTO proxy_leases (profile_id, source, type, host, port, acquired_at) VALUES ('p1', 'script', 'HTTP', 'h', 1, 't')");
    migrateProxyLeases(old, readAppSchemaSql());
    expect(old.prepare("SELECT profile_id, rule_id, gate_json FROM proxy_leases").all()).toEqual([{ profile_id: "p1", rule_id: "", gate_json: null }]);
    old.close();
  });

  it("leaves the old table whole when the step fails", async () => {
    const before = await writeOldDatabase();
    const db = new Database(path);
    expect(() => migrateProxyLeases(db, "CREATE TABLE proxy_leases (profile_id TEXT); THIS IS NOT SQL;")).toThrow();
    expect(db.prepare("SELECT * FROM proxy_leases").all()).toEqual(before.leases);
    db.close();
  });
});
