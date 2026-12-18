import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

// The proxy rule tables of tab-and-domain-proxy spec 2.8. The move of an older lease table is
// tested in app/profiles/tests/proxyLeaseMigration.test.ts.
const schema = readFileSync(new URL("../db/app-schema.sql", import.meta.url), "utf8");

function openSchema(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec(schema);
  for (const id of ["p1", "p2"]) {
    db.prepare(
      "INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at) " +
        "VALUES (?, 'p', 'd', '/tmp/p', 'a', 'b', 'c', 'e', '2026-12-16T00:00:00Z')",
    ).run(id);
  }
  db.exec("INSERT INTO proxies (id, type, host, port, created_at) VALUES ('x1', 'HTTP', 'h', 1, 't'), ('x2', 'HTTP', 'h', 1, 't')");
  return db;
}

const rule = (db: DatabaseSync, id: string, profile: string, kind = "domain", proxy = "x1") =>
  db.prepare("INSERT INTO proxy_rules (id, profile_id, kind, proxy_id, created_at, updated_at) VALUES (?, ?, ?, ?, 't', 't')").run(id, profile, kind, proxy);
const domain = (db: DatabaseSync, profile: string, name: string, ruleId: string) =>
  db.prepare("INSERT INTO proxy_rule_domains (profile_id, domain, rule_id) VALUES (?, ?, ?)").run(profile, name, ruleId);
const count = (db: DatabaseSync, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("app schema proxy rules", () => {
  it("lets two profiles hold one rule id, so a restored copy keeps the ids of its tabs", () => {
    const db = openSchema();
    rule(db, "r1", "p1", "tab");
    rule(db, "r1", "p2", "tab", "x2");
    expect(() => rule(db, "r1", "p1", "tab")).toThrow(/UNIQUE/);
    expect(() => rule(db, "r2", "p1", "path")).toThrow(/CHECK/);
    db.close();
  });

  it("holds a domain once per profile, under a rule of that profile", () => {
    const db = openSchema();
    rule(db, "r1", "p1");
    rule(db, "r2", "p1");
    rule(db, "r3", "p2");
    domain(db, "p1", "example.com", "r1");
    domain(db, "p2", "example.com", "r3");
    expect(() => domain(db, "p1", "example.com", "r2")).toThrow(/UNIQUE/);
    expect(() => domain(db, "p1", "example.org", "r3")).toThrow(/FOREIGN KEY/);
    db.close();
  });

  it("drops the domains with their rule, and the rules with their profile", () => {
    const db = openSchema();
    rule(db, "r1", "p1");
    rule(db, "r2", "p1");
    domain(db, "p1", "example.com", "r1");
    domain(db, "p1", "example.org", "r2");
    // A proxies row in use by a rule stays.
    expect(() => db.prepare("DELETE FROM proxies WHERE id = 'x1'").run()).toThrow(/FOREIGN KEY/);
    db.prepare("DELETE FROM proxy_rules WHERE id = 'r1'").run();
    expect(count(db, "proxy_rule_domains")).toBe(1);
    db.prepare("DELETE FROM profiles WHERE id = 'p1'").run();
    expect([count(db, "proxy_rules"), count(db, "proxy_rule_domains")]).toEqual([0, 0]);
    db.prepare("DELETE FROM proxies WHERE id = 'x1'").run();
    db.close();
  });
});
