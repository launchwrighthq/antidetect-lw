// D16: one event row per action, no query string or fragment, a PNG only on a
// stop event, and a prune by age.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WARMUP_PLAN_DEFAULTS } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { WarmupEventStore, type NewWarmupEvent } from "../../src/warmup/eventStore.ts";
import { WarmupPlanStore } from "../../src/warmup/planStore.ts";
import { WarmupSessionStore } from "../../src/warmup/sessionStore.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function seedProfiles(db: Db, ids: string[]): void {
  const insert = db.prepare(
    `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
     VALUES (?, ?, 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
  );
  for (const id of ids) insert.run(id, id);
}

describe("WarmupEventStore", () => {
  let db: Db;
  let events: WarmupEventStore;
  const base = (profileId: "p1" | "p2", at: string): Pick<NewWarmupEvent, "planId" | "sessionId" | "profileId" | "at"> => ({
    planId: "plan-1",
    sessionId: profileId === "p1" ? "s1" : "s2",
    profileId,
    at,
  });

  beforeEach(() => {
    db = openDatabase(":memory:");
    seedProfiles(db, ["p1", "p2"]);
    new WarmupPlanStore(db).insert({ id: "plan-1", createdAt: "2026-11-23T10:00:00.000Z", state: "active", settings: { ...WARMUP_PLAN_DEFAULTS }, siteListIds: [], profileIds: ["p1", "p2"] });
    new WarmupSessionStore(db).insertMany([
      { id: "s1", planId: "plan-1", profileId: "p1", day: 1, dueAt: "2026-11-23T10:00:00.000Z", windowEndAt: "2026-11-23T21:00:00.000Z", budgetMs: 1 },
      { id: "s2", planId: "plan-1", profileId: "p2", day: 1, dueAt: "2026-11-23T10:00:00.000Z", windowEndAt: "2026-11-23T21:00:00.000Z", budgetMs: 1 },
    ]);
    events = new WarmupEventStore(db);
  });

  afterEach(() => db.close());

  it("writes one row per append and keeps the host and path with no query or fragment", () => {
    const event = events.append({ ...base("p1", "2026-11-23T10:00:01.000Z"), kind: "navigate", url: "https://www.example.de:8443/news/a?id=7&token=secret#top" });
    expect(event).toMatchObject({ kind: "navigate", host: "www.example.de:8443", path: "/news/a", detail: null, hasScreenshot: false });
    events.append({ ...base("p1", "2026-11-23T10:00:02.000Z"), kind: "search", url: "https://www.google.de/search?q=wetter+berlin", detail: "wetter berlin" });
    events.append({ ...base("p1", "2026-11-23T10:00:03.000Z"), kind: "session_start" });
    const rows = db.prepare("SELECT host, path, detail FROM warmup_events ORDER BY id").all() as Array<{ host: string | null; path: string | null; detail: string | null }>;
    expect(rows).toEqual([
      { host: "www.example.de:8443", path: "/news/a", detail: null },
      { host: "www.google.de", path: "/search", detail: "wetter berlin" },
      { host: null, path: null, detail: null },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/token|secret|#top|\?/);
  });

  it("refuses a URL it cannot parse", () => {
    expect(() => events.append({ ...base("p1", "2026-11-23T10:00:01.000Z"), kind: "navigate", url: "not a url" })).toThrow();
  });

  it("keeps a PNG on a stop event and serves it", () => {
    const stop = events.append({ ...base("p1", "2026-11-23T10:00:01.000Z"), kind: "stop", detail: "captcha", url: "https://challenges.cloudflare.com/x", screenshot: PNG });
    expect(stop.hasScreenshot).toBe(true);
    expect(events.screenshot(stop.id)?.equals(PNG)).toBe(true);
    expect(events.page("plan-1").events[0]?.hasScreenshot).toBe(true);
    const plain = events.append({ ...base("p1", "2026-11-23T10:00:02.000Z"), kind: "session_end" });
    expect(events.screenshot(plain.id)).toBeNull();
    expect(events.screenshot("999")).toBeNull();
    expect(events.screenshot("abc")).toBeNull();
  });

  it("refuses a screenshot on any kind other than stop, and a stop screenshot that is no PNG", () => {
    for (const kind of ["navigate", "click", "login_wall", "session_end"] as const) {
      expect(() => events.append({ ...base("p1", "2026-11-23T10:00:01.000Z"), kind, screenshot: PNG })).toThrow(/only a stop event/);
    }
    expect(() => events.append({ ...base("p1", "2026-11-23T10:00:01.000Z"), kind: "stop", screenshot: Buffer.from("GIF89a") })).toThrow(/PNG/);
    expect(events.page("plan-1").events).toEqual([]);
  });

  it("pages in time order with a cursor and a profile filter", () => {
    for (let index = 0; index < 5; index += 1) {
      events.append({ ...base(index % 2 === 0 ? "p1" : "p2", `2026-11-23T10:00:0${index}.000Z`), kind: "click", url: `https://a.example/${index}` });
    }
    const first = events.page("plan-1", { limit: 2 });
    expect(first.events.map((event) => event.path)).toEqual(["/0", "/1"]);
    const second = events.page("plan-1", { after: first.cursor ?? undefined, limit: 2 });
    expect(second.events.map((event) => event.path)).toEqual(["/2", "/3"]);
    expect(events.page("plan-1", { profileId: "p1" }).events.map((event) => event.path)).toEqual(["/0", "/2", "/4"]);
    const end = events.page("plan-1", { after: events.page("plan-1").cursor ?? undefined });
    expect(end).toEqual({ events: [], cursor: null });
    expect(events.page("plan-2").events).toEqual([]);
  });

  it("caps a page at 500 and defaults to 100", () => {
    for (let index = 0; index < 520; index += 1) events.append({ ...base("p1", "2026-11-23T10:00:00.000Z"), kind: "scroll", detail: "3 steps, 1800 px" });
    expect(events.page("plan-1").events).toHaveLength(100);
    expect(events.page("plan-1", { limit: 9999 }).events).toHaveLength(500);
    expect(() => events.page("plan-1", { limit: 0 })).toThrow(RangeError);
    expect(() => events.page("plan-1", { after: "x" })).toThrow(RangeError);
  });

  it("prunes events older than the cutoff", () => {
    events.append({ ...base("p1", "2026-10-01T10:00:00.000Z"), kind: "navigate", url: "https://old.example/" });
    events.append({ ...base("p1", "2026-11-23T10:00:00.000Z"), kind: "navigate", url: "https://new.example/" });
    expect(events.pruneOlderThan("2026-10-24T10:00:00.000Z")).toBe(1);
    expect(events.pruneOlderThan("2026-10-24T10:00:00.000Z")).toBe(0);
    expect(events.page("plan-1").events.map((event) => event.host)).toEqual(["new.example"]);
  });
});
