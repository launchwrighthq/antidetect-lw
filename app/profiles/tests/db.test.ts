import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db.ts";

let dir: string | undefined;

afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("openDatabase", () => {
  it("adds proxy_accounts to an older database, keeps its rows on reopen, and holds one slug per provider", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO settings VALUES ('k', 'v');");
    old.close();

    const db = openDatabase(path);
    const insert = db.prepare("INSERT INTO proxy_accounts (id, provider, slug, label, created_at) VALUES (?, ?, ?, ?, 't')");
    insert.run("a1", "webshare", "team-b", "Team B");
    insert.run("a2", "iproyal", "team-b", "Team B");
    expect(() => insert.run("a3", "webshare", "team-b", "Again")).toThrow(/UNIQUE/);
    db.close();

    const reopened = openDatabase(path);
    expect(reopened.prepare("SELECT id, provider, slug, label FROM proxy_accounts ORDER BY id").all()).toEqual([
      { id: "a1", provider: "webshare", slug: "team-b", label: "Team B" },
      { id: "a2", provider: "iproyal", slug: "team-b", label: "Team B" },
    ]);
    expect(reopened.prepare("SELECT value FROM settings WHERE key = 'k'").get()).toEqual({ value: "v" });
    reopened.close();
  });

  it("adds hide_extensions, default on, to a profile_options table from an older release", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE profile_options (profile_id TEXT PRIMARY KEY, google_services INTEGER NOT NULL DEFAULT 0);" +
        "INSERT INTO profile_options (profile_id) VALUES ('p1');",
    );
    old.close();

    const db = openDatabase(path);
    const row = db.prepare("SELECT hide_extensions FROM profile_options WHERE profile_id = 'p1'").get() as {
      hide_extensions: number;
    };
    expect(row.hide_extensions).toBe(1);
    db.close();

    // A second open finds the column and changes nothing.
    openDatabase(path).close();
  });

  it("adds every column the schema gained, last_latency_ms included, to a proxies table of the first release", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE proxies (id TEXT PRIMARY KEY, type TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL," +
        " username TEXT, credential_ref TEXT, provider TEXT, last_checked_at TEXT, last_exit_ip TEXT," +
        " last_exit_country TEXT, created_at TEXT NOT NULL);" +
        "INSERT INTO proxies (id, type, host, port, created_at) VALUES ('px1', 'HTTP', 'proxy.example', 8080, '2026-01-01T00:00:00Z');",
    );
    old.close();

    const db = openDatabase(path);
    db.prepare("UPDATE proxies SET last_latency_ms = 42 WHERE id = 'px1'").run();
    const row = db.prepare("SELECT host, last_latency_ms, source, last_intel FROM proxies WHERE id = 'px1'").get();
    expect(row).toEqual({ host: "proxy.example", last_latency_ms: 42, source: "static", last_intel: null });
    db.close();
    openDatabase(path).close();
  });

  it("refuses to open a database that lacks a required column the schema gives no default", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec("CREATE TABLE proxies (id TEXT PRIMARY KEY, host TEXT NOT NULL, port INTEGER NOT NULL);");
    old.close();
    expect(() => openDatabase(path)).toThrow(/lacks proxies\.type, which the schema declares/);
  });

  it("adds the proxy source columns to an older proxies table, so each row reads as static", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE proxies (id TEXT PRIMARY KEY, type TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL," +
        " username TEXT, credential_ref TEXT, provider TEXT, last_checked_at TEXT, last_exit_ip TEXT," +
        " last_exit_country TEXT, last_latency_ms INTEGER, created_at TEXT NOT NULL);" +
        "INSERT INTO proxies (id, type, host, port, created_at) VALUES ('px1', 'HTTP', 'proxy.example', 8080, '2026-01-01T00:00:00Z');",
    );
    old.close();

    const db = openDatabase(path);
    const row = db.prepare("SELECT host, source, source_json FROM proxies WHERE id = 'px1'").get();
    expect(row).toEqual({ host: "proxy.example", source: "static", source_json: null });
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
      (table) => table.name,
    );
    expect(tables).toEqual(expect.arrayContaining(["proxy_scripts", "proxy_leases", "proxy_lease_events"]));
    db.close();
    openDatabase(path).close();
  });

  it("adds the cdp switch, off, and cdp human input, on, to a profile_options table from an older release", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE profile_options (profile_id TEXT PRIMARY KEY, google_services INTEGER NOT NULL DEFAULT 0);" +
        "INSERT INTO profile_options (profile_id) VALUES ('p1');",
    );
    old.close();

    const db = openDatabase(path);
    const row = db
      .prepare("SELECT automation_cdp, automation_cdp_human_input FROM profile_options WHERE profile_id = 'p1'")
      .get();
    expect(row).toEqual({ automation_cdp: 0, automation_cdp_human_input: 1 });
    db.close();
  });

  it("adds the locale, the region source and the last proxy intel to tables from an older release", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE profile_options (profile_id TEXT PRIMARY KEY, google_services INTEGER NOT NULL DEFAULT 0);" +
        "INSERT INTO profile_options (profile_id) VALUES ('p1');" +
        "CREATE TABLE proxies (id TEXT PRIMARY KEY, type TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL," +
        " created_at TEXT NOT NULL);" +
        "INSERT INTO proxies (id, type, host, port, created_at) VALUES ('x1', 'HTTP', 'h', 1, 't');",
    );
    old.close();

    const db = openDatabase(path);
    const options = db.prepare("SELECT locale, region_source FROM profile_options WHERE profile_id = 'p1'").get();
    expect(options).toEqual({ locale: null, region_source: "locale" });
    const proxy = db.prepare("SELECT last_intel FROM proxies WHERE id = 'x1'").get();
    expect(proxy).toEqual({ last_intel: null });
    db.close();
  });

  it("reads each script of an older release as a user script and each lease with no gate report", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE proxy_scripts (id TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL, meta_json TEXT NOT NULL," +
        " created_at TEXT NOT NULL, updated_at TEXT NOT NULL);" +
        "INSERT INTO proxy_scripts VALUES ('ps1', 'Mine', 'var meta = {};', '{}', 't', 't');" +
        "CREATE TABLE proxy_leases (profile_id TEXT PRIMARY KEY, source TEXT NOT NULL, type TEXT NOT NULL, host TEXT NOT NULL," +
        " port INTEGER NOT NULL, username TEXT, country TEXT, exit_ip TEXT, acquired_at TEXT NOT NULL, expires_at TEXT," +
        " renewals INTEGER NOT NULL DEFAULT 0, last_fault TEXT);" +
        "INSERT INTO proxy_leases (profile_id, source, type, host, port, acquired_at) VALUES ('p1', 'script', 'HTTP', 'h', 1, 't');",
    );
    old.close();

    const db = openDatabase(path);
    expect(db.prepare("SELECT name, builtin, version FROM proxy_scripts WHERE id = 'ps1'").get()).toEqual({
      name: "Mine",
      builtin: 0,
      version: null,
    });
    expect(db.prepare("SELECT host, gate_json FROM proxy_leases WHERE profile_id = 'p1'").get()).toEqual({ host: "h", gate_json: null });
    db.close();
    openDatabase(path).close();
  });

  it("adds engine_major to a profile_options table of the current release, so every profile reads Latest", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE profile_options (profile_id TEXT PRIMARY KEY, google_services INTEGER NOT NULL DEFAULT 0," +
        " hardware_preset_id TEXT, exit_country TEXT, tor INTEGER NOT NULL DEFAULT 0," +
        " automation_allow_agents INTEGER NOT NULL DEFAULT 0, automation_playwright INTEGER NOT NULL DEFAULT 1," +
        " automation_google INTEGER NOT NULL DEFAULT 0, automation_custom_http INTEGER NOT NULL DEFAULT 0," +
        " advanced_overrides TEXT, hide_extensions INTEGER NOT NULL DEFAULT 1, locale TEXT," +
        " region_source TEXT NOT NULL DEFAULT 'locale');" +
        "INSERT INTO profile_options (profile_id, google_services, exit_country, locale) VALUES ('p1', 1, 'DE', 'de-DE');" +
        "INSERT INTO profile_options (profile_id, tor, region_source) VALUES ('p2', 1, 'proxy');",
    );
    old.close();

    const db = openDatabase(path);
    const rows = db
      .prepare("SELECT profile_id, google_services, exit_country, tor, locale, region_source, engine_major FROM profile_options ORDER BY profile_id")
      .all();
    expect(rows).toEqual([
      { profile_id: "p1", google_services: 1, exit_country: "DE", tor: 0, locale: "de-DE", region_source: "locale", engine_major: null },
      { profile_id: "p2", google_services: 0, exit_country: null, tor: 1, locale: null, region_source: "proxy", engine_major: null },
    ]);
    db.close();
    openDatabase(path).close();
  });

  it("adds ephemeral, default 0, to a profiles table from an older release and keeps its rows", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, group_id TEXT, color TEXT, notes TEXT," +
        " status TEXT NOT NULL DEFAULT 'new', device_profile_id TEXT NOT NULL, proxy_id TEXT, user_data_dir TEXT NOT NULL," +
        " seed_canvas TEXT NOT NULL, seed_audio TEXT NOT NULL, seed_webgl TEXT NOT NULL, seed_rects TEXT NOT NULL," +
        " timezone_override TEXT, geo_override_lat REAL, geo_override_lon REAL, created_at TEXT NOT NULL," +
        " last_launched_at TEXT, last_proxy_check_at TEXT, last_self_test_score INTEGER);" +
        "INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)" +
        " VALUES ('p1', 'Old', 'dev-1', '/tmp/p1', 'c', 'a', 'w', 'r', '2026-01-01T00:00:00Z');",
    );
    old.close();

    const db = openDatabase(path);
    expect(db.prepare("SELECT name, ephemeral FROM profiles WHERE id = 'p1'").get()).toEqual({ name: "Old", ephemeral: 0 });
    db.close();
    openDatabase(path).close();
  });
  it("adds the extension tables to a database of an older release and keeps its profiles", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-db-"));
    const path = join(dir, "app.db");
    const first = openDatabase(path);
    first.exec(
      "DROP TABLE profile_extensions; DROP TABLE group_extensions; DROP TABLE all_profile_extensions; DROP TABLE extensions;",
    );
    first
      .prepare(
        "INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at) VALUES ('p1', 'kept', 'd', '/x', 'a', 'b', 'c', 'd', '2026-11-22')",
      )
      .run();
    first.close();

    const db = openDatabase(path);
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%extensions' ORDER BY name").all() as {
        name: string;
      }[]
    ).map((row) => row.name);
    expect(tables).toEqual(["all_profile_extensions", "extensions", "group_extensions", "profile_extensions"]);
    expect(db.prepare("SELECT name FROM profiles WHERE id = 'p1'").get()).toEqual({ name: "kept" });
    db.close();
  });
});
