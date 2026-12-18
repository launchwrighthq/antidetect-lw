// The tick of spec 2.3: concurrency (D10), a busy profile waits (D13), a due
// session misses at its window end, old events go, and a failed run ends failed.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WARMUP_PLAN_DEFAULTS, type WarmupSession } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { createFakeClock, type FakeClock } from "../../src/warmup/clock.ts";
import { WarmupEventStore } from "../../src/warmup/eventStore.ts";
import { WarmupPlanStore } from "../../src/warmup/planStore.ts";
import { CLAIM_MS, EVENT_RETENTION_DAYS, TICK_MS, WarmupScheduler } from "../../src/warmup/scheduler.ts";
import { WarmupSessionStore } from "../../src/warmup/sessionStore.ts";

const T0 = new Date("2026-11-23T10:00:00.000Z");
const PROFILES = ["p1", "p2", "p3", "p4"];

function seedProfiles(db: Db, ids: string[]): void {
  const insert = db.prepare(
    `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
     VALUES (?, ?, 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
  );
  for (const id of ids) insert.run(id, id);
}

describe("WarmupScheduler", () => {
  let db: Db;
  let clock: FakeClock;
  let sessions: WarmupSessionStore;
  let events: WarmupEventStore;
  let plans: WarmupPlanStore;
  let busy: Set<string>;
  let running: Map<string, () => void>;
  let maxRunning: number;
  let scheduler: WarmupScheduler;

  // A run stays open until the test ends it, then finishes as done.
  const runSession = (session: WarmupSession) =>
    new Promise<void>((resolve) => {
      running.set(session.id, () => {
        sessions.finish(session.id, { state: "done", stopReason: null, spentMs: 1000, pages: 1, hosts: ["a.example"], cookieCount: 1, endedAt: clock.now().toISOString() });
        running.delete(session.id);
        resolve();
      });
      maxRunning = Math.max(maxRunning, running.size);
    });

  function build(overrides: Partial<ConstructorParameters<typeof WarmupScheduler>[0]> = {}): WarmupScheduler {
    return new WarmupScheduler({ sessions, plans, events, clock, owner: "core-a", concurrency: () => 2, isProfileBusy: (id) => busy.has(id), runSession, ...overrides });
  }

  function addSession(id: string, profileId: string, windowMinutes = 120): void {
    sessions.insertMany([{ id, planId: "plan-1", profileId, day: 1, dueAt: T0.toISOString(), windowEndAt: new Date(T0.getTime() + windowMinutes * 60_000).toISOString(), budgetMs: 600_000 }]);
  }

  beforeEach(() => {
    db = openDatabase(":memory:");
    seedProfiles(db, PROFILES);
    plans = new WarmupPlanStore(db);
    plans.insert({ id: "plan-1", createdAt: T0.toISOString(), state: "active", settings: { ...WARMUP_PLAN_DEFAULTS }, siteListIds: [], profileIds: PROFILES });
    clock = createFakeClock(T0);
    sessions = new WarmupSessionStore(db);
    events = new WarmupEventStore(db);
    busy = new Set();
    running = new Map();
    maxRunning = 0;
    scheduler = build();
  });

  afterEach(() => {
    scheduler.stop();
    db.close();
  });

  it("runs at most warmupConcurrency sessions at once", async () => {
    PROFILES.forEach((profileId, index) => addSession(`s${index + 1}`, profileId));
    await scheduler.tick();
    expect([...running.keys()]).toEqual(["s1", "s2"]);
    expect(sessions.get("s1")?.state).toBe("running");
    clock.advance(TICK_MS);
    await scheduler.tick();
    expect(running.size).toBe(2);
    running.get("s1")?.();
    clock.advance(TICK_MS);
    await scheduler.tick();
    expect([...running.keys()]).toEqual(["s2", "s3"]);
    for (const end of [...running.values()]) end();
    clock.advance(TICK_MS);
    await scheduler.tick();
    running.get("s4")?.();
    await scheduler.whenIdle();
    expect(maxRunning).toBe(2);
    expect(sessions.forPlan("plan-1").map((s) => s.state)).toEqual(["done", "done", "done", "done"]);
  });

  it("reads the concurrency setting at each tick", async () => {
    let limit = 1;
    scheduler = build({ concurrency: () => limit });
    PROFILES.forEach((profileId, index) => addSession(`s${index + 1}`, profileId));
    await scheduler.tick();
    expect(running.size).toBe(1);
    limit = 3;
    await scheduler.tick();
    expect(running.size).toBe(3);
  });

  it("keeps a busy profile's session due and starts it on the tick after the profile is free", async () => {
    addSession("s1", "p1");
    busy.add("p1");
    await scheduler.tick();
    expect(sessions.get("s1")?.state).toBe("due");
    expect(running.size).toBe(0);
    busy.delete("p1");
    clock.advance(TICK_MS);
    await scheduler.tick();
    expect(sessions.get("s1")?.state).toBe("running");
    expect(running.has("s1")).toBe(true);
  });

  it("misses a waiting session when its window ends", async () => {
    addSession("s1", "p1", 1);
    busy.add("p1");
    await scheduler.tick();
    expect(sessions.get("s1")?.state).toBe("due");
    clock.advance(TICK_MS * 2);
    busy.delete("p1");
    await scheduler.tick();
    expect(sessions.get("s1")?.state).toBe("missed");
    expect(running.size).toBe(0);
  });

  it("settles a plan to done when its last open session becomes missed", async () => {
    addSession("s1", "p1", 1);
    addSession("s2", "p2");
    busy.add("p1");
    await scheduler.tick();
    running.get("s2")?.();
    await scheduler.whenIdle();
    expect(plans.get("plan-1")?.state).toBe("active");
    clock.advance(TICK_MS * 2);
    await scheduler.tick();
    expect(sessions.forPlan("plan-1").map((session) => session.state).sort()).toEqual(["done", "missed"]);
    expect(plans.get("plan-1")?.state).toBe("done");
    await build({ owner: "core-b" }).tick();
    expect(plans.get("plan-1")?.state).toBe("done");
  });

  it("keeps a plan active while a session runs, and settles it after a dead core's session is missed", async () => {
    addSession("s1", "p1", 1);
    addSession("s2", "p2", 3);
    busy.add("p1");
    await scheduler.tick();
    clock.advance(TICK_MS * 2);
    await scheduler.tick();
    expect(sessions.get("s1")?.state).toBe("missed");
    expect(sessions.get("s2")?.state).toBe("running");
    expect(plans.get("plan-1")?.state).toBe("active");
    // Core-a stops renewing; core-b recovers s2 with under 5 minutes of window left.
    clock.advance(CLAIM_MS + 1000);
    await build({ owner: "core-b" }).tick();
    expect(sessions.get("s2")?.state).toBe("missed");
    expect(plans.get("plan-1")?.state).toBe("done");
  });

  it("leaves a stopped plan stopped", async () => {
    addSession("s1", "p1", 1);
    sessions.stopPending("plan-1", null, "stopped_by_user");
    plans.setState("plan-1", "stopped");
    await scheduler.tick();
    expect(plans.get("plan-1")?.state).toBe("stopped");
  });

  it("starts nothing before its due time", async () => {
    sessions.insertMany([{ id: "s1", planId: "plan-1", profileId: "p1", day: 2, dueAt: new Date(T0.getTime() + 60_000).toISOString(), windowEndAt: new Date(T0.getTime() + 3_600_000).toISOString(), budgetMs: 1 }]);
    await scheduler.tick();
    expect(running.size).toBe(0);
    clock.advance(60_000);
    await scheduler.tick();
    expect(running.has("s1")).toBe(true);
  });

  it("renews its claims at each tick", async () => {
    addSession("s1", "p1");
    await scheduler.tick();
    clock.advance(CLAIM_MS - 1000);
    await scheduler.tick();
    clock.advance(CLAIM_MS - 1000);
    await scheduler.tick();
    expect(sessions.get("s1")?.state).toBe("running");
  });

  it("prunes events older than 30 days", async () => {
    addSession("s1", "p1");
    const old = new Date(T0.getTime() - (EVENT_RETENTION_DAYS * 86_400_000 + 1000)).toISOString();
    const recent = new Date(T0.getTime() - (EVENT_RETENTION_DAYS * 86_400_000 - 1000)).toISOString();
    for (const at of [old, recent]) events.append({ planId: "plan-1", sessionId: "s1", profileId: "p1", kind: "navigate", url: "https://a.example/", at });
    busy.add("p1");
    await scheduler.tick();
    expect(events.page("plan-1").events.map((event) => event.at)).toEqual([recent]);
  });

  it("logs a rejected run with the session id and finishes the session as failed", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    scheduler = build({ runSession: async () => Promise.reject(new Error("engine exploded")) });
    addSession("s1", "p1");
    await scheduler.tick();
    await scheduler.whenIdle();
    expect(sessions.get("s1")).toMatchObject({ state: "failed", stopReason: null });
    expect(sessions.activeCount("core-a")).toBe(0);
    expect(errors.mock.calls.some((call) => String(call[0]).includes("s1") && String(call[1]).includes("engine exploded"))).toBe(true);
    errors.mockRestore();
  });

  it("fails a session whose run returned without finishing it", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    scheduler = build({ runSession: async () => undefined });
    addSession("s1", "p1");
    await scheduler.tick();
    await scheduler.whenIdle();
    expect(sessions.get("s1")?.state).toBe("failed");
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("s1"));
    errors.mockRestore();
  });

  it("ticks on its timer until stopped", async () => {
    vi.useFakeTimers();
    try {
      const tick = vi.spyOn(scheduler, "tick");
      scheduler.start();
      scheduler.start();
      await vi.advanceTimersByTimeAsync(TICK_MS * 2);
      expect(tick).toHaveBeenCalledTimes(2);
      scheduler.stop();
      await vi.advanceTimersByTimeAsync(TICK_MS * 2);
      expect(tick).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
