import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { WARMUP_PLAN_DEFAULTS, WARMUP_THEMES, parseWarmupTime, validateWarmupPlan } from "../src/index.ts";

const SCHEMA = readFileSync(new URL("../db/app-schema.sql", import.meta.url), "utf8");

function columns(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);
}

describe("warm-up tables of the app schema", () => {
  it("loads twice and holds the four tables with their columns", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(SCHEMA);
    db.exec(SCHEMA);
    expect(columns(db, "warmup_site_lists")).toEqual(["id", "name", "country", "language", "search_terms_json", "sites_json", "created_at", "updated_at"]);
    expect(columns(db, "warmup_plans")).toEqual(["id", "created_at", "state", "settings_json", "site_list_ids_json", "profile_ids_json"]);
    expect(columns(db, "warmup_sessions")).toEqual([
      "id", "plan_id", "profile_id", "day", "state", "owner", "claim_expires_at", "due_at", "window_end_at",
      "budget_ms", "spent_ms", "pages", "hosts_json", "cookie_count", "stop_reason", "started_at", "ended_at",
    ]);
    expect(columns(db, "warmup_events")).toEqual(["id", "plan_id", "session_id", "profile_id", "at", "kind", "host", "path", "detail", "screenshot"]);
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_warmup_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
    expect(indexes).toEqual(["idx_warmup_events_at", "idx_warmup_events_plan", "idx_warmup_sessions_due", "idx_warmup_sessions_plan", "idx_warmup_sessions_profile"]);
  });

  it("deletes the sessions and events of a profile with the profile", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(SCHEMA);
    db.exec(`INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
             VALUES ('p1', 'One', 'd1', '/tmp/p1', 'a', 'b', 'c', 'd', '2026-11-23T00:00:00Z')`);
    db.exec(`INSERT INTO warmup_plans VALUES ('w1', '2026-11-23T00:00:00Z', 'active', '{}', '[]', '["p1"]')`);
    db.exec(`INSERT INTO warmup_sessions (id, plan_id, profile_id, day, state, due_at, window_end_at, budget_ms)
             VALUES ('s1', 'w1', 'p1', 1, 'due', '2026-11-23T09:00:00Z', '2026-11-23T22:00:00Z', 1200000)`);
    db.exec(`INSERT INTO warmup_events (plan_id, session_id, profile_id, at, kind) VALUES ('w1', 's1', 'p1', '2026-11-23T09:00:01Z', 'session_start')`);
    expect(db.prepare("SELECT spent_ms, pages, hosts_json FROM warmup_sessions").get()).toEqual({ spent_ms: 0, pages: 0, hosts_json: "[]" });
    db.exec("DELETE FROM profiles WHERE id = 'p1'");
    expect(db.prepare("SELECT count(*) AS n FROM warmup_sessions").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT count(*) AS n FROM warmup_events").get()).toEqual({ n: 0 });
  });
});

describe("validateWarmupPlan", () => {
  it("applies the defaults of spec 2.14 to absent fields", () => {
    expect(validateWarmupPlan({ profileIds: ["p2", "p1"] })).toEqual({
      ok: true,
      profileIds: ["p2", "p1"],
      siteListIds: [],
      settings: {
        siteListIds: [],
        global: true,
        minutesPerDay: 20,
        days: 5,
        window: { start: "09:00", end: "22:00" },
        startNow: true,
        display: "hidden",
        cookieBanners: "mixed",
        search: true,
        video: false,
        themes: [...WARMUP_THEMES],
      },
    });
    expect(WARMUP_PLAN_DEFAULTS.themes).toHaveLength(10);
  });

  it("keeps every given field", () => {
    const result = validateWarmupPlan({
      profileIds: ["p1"], siteListIds: ["builtin:DE", "u1"], global: false, minutesPerDay: 5, days: 30,
      window: { start: "08:00", end: "08:15" }, startNow: false, display: "visible", cookieBanners: "reject",
      search: false, video: true, themes: ["news", "food"],
    });
    expect(result).toMatchObject({
      ok: true,
      siteListIds: ["builtin:DE", "u1"],
      settings: { global: false, minutesPerDay: 5, days: 30, window: { start: "08:00", end: "08:15" }, startNow: false, display: "visible", cookieBanners: "reject", search: false, video: true, themes: ["news", "food"] },
    });
  });

  const refusals: Array<[string, unknown, string]> = [
    ["a body that is no object", [], "body"],
    ["no profileIds", {}, "profileIds"],
    ["empty profileIds", { profileIds: [] }, "profileIds"],
    ["repeated profileIds", { profileIds: ["p1", "p1"] }, "profileIds"],
    ["a non-string profile id", { profileIds: [1] }, "profileIds"],
    ["siteListIds that is no array", { profileIds: ["p1"], siteListIds: "builtin:DE" }, "siteListIds"],
    ["minutesPerDay below 5", { profileIds: ["p1"], minutesPerDay: 4 }, "minutesPerDay"],
    ["minutesPerDay above 120", { profileIds: ["p1"], minutesPerDay: 121 }, "minutesPerDay"],
    ["a fractional minutesPerDay", { profileIds: ["p1"], minutesPerDay: 20.5 }, "minutesPerDay"],
    ["days below 1", { profileIds: ["p1"], days: 0 }, "days"],
    ["days above 30", { profileIds: ["p1"], days: 31 }, "days"],
    ["a window that is no object", { profileIds: ["p1"], window: "09:00-22:00" }, "window"],
    ["a bad window start", { profileIds: ["p1"], window: { start: "9:00", end: "22:00" } }, "window.start"],
    ["a bad window end", { profileIds: ["p1"], window: { start: "09:00", end: "24:00" } }, "window.end"],
    ["a window shorter than the budget plus 10 minutes", { profileIds: ["p1"], minutesPerDay: 30, window: { start: "09:00", end: "09:39" } }, "window"],
    ["a window that ends before it starts", { profileIds: ["p1"], window: { start: "22:00", end: "09:00" } }, "window"],
    ["a non-boolean startNow", { profileIds: ["p1"], startNow: "yes" }, "startNow"],
    ["an unknown display", { profileIds: ["p1"], display: "headless" }, "display"],
    ["an unknown cookieBanners", { profileIds: ["p1"], cookieBanners: "ignore" }, "cookieBanners"],
    ["a non-boolean search", { profileIds: ["p1"], search: 1 }, "search"],
    ["a non-boolean video", { profileIds: ["p1"], video: null }, "video"],
    ["a non-boolean global", { profileIds: ["p1"], global: "true" }, "global"],
    ["an unknown theme", { profileIds: ["p1"], themes: ["news", "gaming"] }, "themes"],
    ["no theme", { profileIds: ["p1"], themes: [] }, "themes"],
  ];

  it.each(refusals)("refuses %s and names the field", (_name, body, field) => {
    const result = validateWarmupPlan(body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.field).toBe(field);
      expect(result.message).toContain(field.split(".")[0]);
    }
  });

  it("accepts a window exactly minutesPerDay plus 10 minutes long", () => {
    expect(validateWarmupPlan({ profileIds: ["p1"], minutesPerDay: 30, window: { start: "09:00", end: "09:40" } }).ok).toBe(true);
  });
});

describe("parseWarmupTime", () => {
  it("reads HH:MM as minutes since midnight", () => {
    expect(parseWarmupTime("00:00")).toBe(0);
    expect(parseWarmupTime("23:59")).toBe(23 * 60 + 59);
    expect(parseWarmupTime("12:60")).toBeUndefined();
    expect(parseWarmupTime(900)).toBeUndefined();
  });
});
