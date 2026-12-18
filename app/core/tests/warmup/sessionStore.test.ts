// The warmup_sessions table over the real app schema (spec 2.3, 2.12).

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WARMUP_PLAN_DEFAULTS } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { WarmupPlanStore } from "../../src/warmup/planStore.ts";
import { WarmupSessionStore, type NewSessionRow } from "../../src/warmup/sessionStore.ts";

const T0 = Date.parse("2026-11-23T10:00:00.000Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000);
const iso = (minutes: number) => at(minutes).toISOString();

function seedProfiles(db: Db, ids: string[]): void {
  const insert = db.prepare(
    `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
     VALUES (?, ?, 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
  );
  for (const id of ids) insert.run(id, id);
}

function row(id: string, profileId: string, day: number, dueMinutes: number, endMinutes = dueMinutes + 120): NewSessionRow {
  return { id, planId: "plan-1", profileId, day, dueAt: iso(dueMinutes), windowEndAt: iso(endMinutes), budgetMs: 20 * 60_000 };
}

describe("WarmupSessionStore", () => {
  let dir: string;
  let db: Db;
  let sessions: WarmupSessionStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-warmup-sessions-"));
    db = openDatabase(join(dir, "app.db"));
    seedProfiles(db, ["p1", "p2"]);
    new WarmupPlanStore(db).insert({ id: "plan-1", createdAt: iso(0), state: "active", settings: { ...WARMUP_PLAN_DEFAULTS }, siteListIds: [], profileIds: ["p2", "p1"] });
    sessions = new WarmupSessionStore(db);
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("inserts due rows and reads them by plan and profile", () => {
    sessions.insertMany([row("s1", "p1", 1, 0), row("s2", "p1", 2, 1440), row("s3", "p2", 1, 5)]);
    expect(sessions.get("s1")).toMatchObject({ state: "due", day: 1, budgetMs: 1_200_000, spentMs: 0, pages: 0, hosts: [], cookieCount: null });
    expect(sessions.forPlan("plan-1").map((s) => s.id)).toEqual(["s1", "s3", "s2"]);
    expect(sessions.forProfile("p1").map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(sessions.get("nope")).toBeNull();
  });

  it("claims a due row once, in one statement", () => {
    sessions.insertMany([row("s1", "p1", 1, 0)]);
    expect(sessions.claim("s1", "core-a", iso(2))).toBe(true);
    expect(sessions.claim("s1", "core-b", iso(2))).toBe(false);
    expect(sessions.activeCount("core-a")).toBe(1);
    expect(sessions.markRunning("s1", iso(0))).toBe(true);
    expect(sessions.markRunning("s1", iso(1))).toBe(false);
    expect(sessions.get("s1")).toMatchObject({ state: "running", startedAt: iso(0) });
  });

  it("lists due rows by due time and leaves out a profile that already runs one", () => {
    sessions.insertMany([row("s1", "p1", 1, 0), row("s2", "p1", 2, 1), row("s3", "p2", 1, 2), row("s4", "p2", 2, 60)]);
    expect(sessions.due(at(10), 10).map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    sessions.claim("s1", "core-a", iso(12));
    expect(sessions.due(at(10), 10).map((s) => s.id)).toEqual(["s3"]);
    expect(sessions.due(at(10), 0)).toEqual([]);
  });

  it("releases a claim back to due", () => {
    sessions.insertMany([row("s1", "p1", 1, 0)]);
    sessions.claim("s1", "core-a", iso(2));
    expect(sessions.release("s1")).toBe(true);
    expect(sessions.get("s1")).toMatchObject({ state: "due" });
    expect(sessions.activeCount("core-a")).toBe(0);
  });

  it("renews only the claims of its owner", () => {
    sessions.insertMany([row("s1", "p1", 1, 0), row("s2", "p2", 1, 0)]);
    sessions.claim("s1", "core-a", iso(1));
    sessions.claim("s2", "core-b", iso(1));
    expect(sessions.renewClaims("core-a", iso(5))).toBe(1);
    expect(sessions.recoverExpired(at(3))).toBe(1);
    expect(sessions.get("s1")?.state).toBe("claimed");
    expect(sessions.get("s2")?.state).toBe("due");
  });

  it("recovers an expired run as due with the rest of its budget, or missed near the window end", () => {
    sessions.insertMany([row("s1", "p1", 1, 0, 60), row("s2", "p2", 1, 0, 14)]);
    for (const id of ["s1", "s2"]) {
      sessions.claim(id, "core-a", iso(1.5));
      sessions.markRunning(id, iso(0));
    }
    sessions.renewClaims("core-a", iso(8));
    expect(sessions.recoverExpired(at(9.5))).toBe(2);
    expect(sessions.get("s1")).toMatchObject({ state: "due", spentMs: 8 * 60_000, budgetMs: 12 * 60_000, startedAt: iso(0) });
    expect(sessions.get("s2")).toMatchObject({ state: "missed", spentMs: 8 * 60_000 });
    expect(sessions.activeCount("core-a")).toBe(0);
    expect(sessions.recoverExpired(at(20))).toBe(0);
  });

  it("misses a due session whose window ended", () => {
    sessions.insertMany([row("s1", "p1", 1, 0, 30), row("s2", "p1", 2, 0, 90)]);
    expect(sessions.missEnded(at(30))).toBe(1);
    expect(sessions.get("s1")?.state).toBe("missed");
    expect(sessions.get("s2")?.state).toBe("due");
  });

  it("finishes a run with its counters and keeps a state that a stop wrote first", () => {
    sessions.insertMany([row("s1", "p1", 1, 0), row("s2", "p2", 1, 0)]);
    for (const id of ["s1", "s2"]) {
      sessions.claim(id, "core-a", iso(2));
      sessions.markRunning(id, iso(0));
    }
    sessions.finish("s1", { state: "done", stopReason: null, spentMs: 60_000, pages: 7, hosts: ["a.example", "b.example", "a.example"], cookieCount: 12, endedAt: iso(20) });
    expect(sessions.get("s1")).toMatchObject({ state: "done", spentMs: 60_000, pages: 7, hosts: ["a.example", "b.example"], cookieCount: 12, endedAt: iso(20) });
    expect(sessions.stopPending("plan-1", "p2", "stopped_by_user")).toBe(1);
    sessions.finish("s2", { state: "done", stopReason: null, spentMs: 30_000, pages: 2, hosts: ["c.example"], cookieCount: 3, endedAt: iso(5) });
    expect(sessions.get("s2")).toMatchObject({ state: "stopped", stopReason: "stopped_by_user", pages: 2, cookieCount: 3 });
    expect(sessions.activeCount("core-a")).toBe(0);
    expect(() => sessions.finish("nope", { state: "done", stopReason: null, spentMs: 0, pages: 0, hosts: [], cookieCount: null, endedAt: iso(5) })).toThrow(/does not exist/);
  });

  it("pauses and resumes the due sessions of one profile, and misses a paused one whose window ended", () => {
    sessions.insertMany([row("s1", "p1", 1, 0, 30), row("s2", "p1", 2, 1440), row("s3", "p2", 1, 0)]);
    expect(sessions.pauseProfile("plan-1", "p1")).toBe(2);
    expect(sessions.due(at(1440), 10).map((s) => s.id)).toEqual(["s3"]);
    expect(sessions.missEnded(at(40))).toBe(0);
    expect(sessions.resumeProfile("plan-1", "p1", at(40))).toBe(1);
    expect(sessions.get("s1")?.state).toBe("missed");
    expect(sessions.get("s2")?.state).toBe("due");
  });

  it("stops every pending session of a plan with a reason", () => {
    sessions.insertMany([row("s1", "p1", 1, 0), row("s2", "p1", 2, 1440), row("s3", "p2", 1, 0)]);
    sessions.claim("s1", "core-a", iso(2));
    sessions.finish("s1", { state: "done", stopReason: null, spentMs: 0, pages: 0, hosts: [], cookieCount: null, endedAt: iso(1) });
    expect(sessions.stopPending("plan-1", null, "stopped_by_user")).toBe(2);
    expect(sessions.forPlan("plan-1").map((s) => [s.id, s.state, s.stopReason])).toEqual([
      ["s1", "done", null],
      ["s3", "stopped", "stopped_by_user"],
      ["s2", "stopped", "stopped_by_user"],
    ]);
  });

  it("gives the hosts of finished sessions as return-visit URLs", () => {
    sessions.insertMany([row("s1", "p1", 1, 0), row("s2", "p1", 2, 1440), row("s3", "p1", 3, 2880)]);
    for (const [id, host, end] of [["s1", "old.example", 10], ["s2", "new.example", 1450]] as const) {
      sessions.claim(id, "core-a", iso(end));
      sessions.finish(id, { state: "done", stopReason: null, spentMs: 0, pages: 1, hosts: [host, "shared.example"], cookieCount: 1, endedAt: iso(end) });
    }
    expect(sessions.visitedUrls("p1")).toEqual(["https://new.example/", "https://shared.example/", "https://old.example/"]);
    expect(sessions.visitedUrls("p2")).toEqual([]);
  });

  it("reports progress per profile in the plan's order", () => {
    sessions.insertMany([row("s1", "p1", 1, 0), row("s2", "p1", 2, 1440), row("s3", "p2", 1, 0), row("s4", "p2", 2, 1440)]);
    sessions.claim("s1", "core-a", iso(2));
    sessions.finish("s1", { state: "done", stopReason: null, spentMs: 90_000, pages: 4, hosts: ["a.example", "b.example"], cookieCount: 9, endedAt: iso(20) });
    sessions.claim("s3", "core-a", iso(2));
    sessions.finish("s3", { state: "stopped", stopReason: "captcha", spentMs: 30_000, pages: 1, hosts: ["c.example"], cookieCount: 2, endedAt: iso(10) });
    sessions.pauseProfile("plan-1", "p2");
    expect(sessions.progress("plan-1")).toEqual([
      { profileId: "p2", done: 0, total: 2, minutes: 1, distinctHosts: 1, cookieCount: 2, lastStopReason: "captcha", paused: true, nextAt: null },
      { profileId: "p1", done: 1, total: 2, minutes: 2, distinctHosts: 2, cookieCount: 9, lastStopReason: null, paused: false, nextAt: iso(1440) },
    ]);
    expect(() => sessions.progress("plan-x")).toThrow(/does not exist/);
  });

  it("drops the sessions of a deleted profile", () => {
    sessions.insertMany([row("s1", "p1", 1, 0)]);
    db.prepare("DELETE FROM profiles WHERE id = 'p1'").run();
    expect(sessions.get("s1")).toBeNull();
  });

  it("puts a session of a stopping core back to due with the rest of its budget, or missed near the window end", () => {
    sessions.insertMany([row("s1", "p1", 1, 0, 60), row("s2", "p2", 1, 0, 33)]);
    for (const id of ["s1", "s2"]) {
      sessions.claim(id, "core-a", iso(2));
      sessions.markRunning(id, iso(0));
    }
    const run = { spentMs: 5 * 60_000, pages: 3, hosts: ["news.example"], cookieCount: 7, endedAt: iso(30) };
    expect(sessions.interrupt("s1", run, at(30))).toBe(true);
    expect(sessions.interrupt("s2", run, at(30))).toBe(true);
    expect(sessions.get("s1")).toMatchObject({ state: "due", spentMs: 5 * 60_000, budgetMs: 15 * 60_000, pages: 3, hosts: ["news.example"], cookieCount: 7 });
    expect(sessions.get("s2")).toMatchObject({ state: "missed", spentMs: 5 * 60_000 });
    expect(sessions.activeCount("core-a")).toBe(0);
    expect(sessions.interrupt("s1", run, at(31))).toBe(false);
  });
});
