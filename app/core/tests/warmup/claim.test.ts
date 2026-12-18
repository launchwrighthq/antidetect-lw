// D2: two schedulers with different owners on one database file and one fake
// clock run each due session once, and the session of a core that stops
// renewing becomes interrupted, then due or missed by the 5-minute rule.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WARMUP_PLAN_DEFAULTS, type WarmupSession } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { createFakeClock, type FakeClock } from "../../src/warmup/clock.ts";
import { WarmupEventStore } from "../../src/warmup/eventStore.ts";
import { WarmupPlanStore } from "../../src/warmup/planStore.ts";
import { CLAIM_MS, TICK_MS, WarmupScheduler } from "../../src/warmup/scheduler.ts";
import { WarmupSessionStore } from "../../src/warmup/sessionStore.ts";

const T0 = new Date("2026-11-23T10:00:00.000Z");
const PROFILES = ["p1", "p2", "p3", "p4", "p5", "p6"];

function seedProfiles(db: Db, ids: string[]): void {
  const insert = db.prepare(
    `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
     VALUES (?, ?, 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
  );
  for (const id of ids) insert.run(id, id);
}

// A store whose due() answers from a list read before the other core claimed,
// so this core races the other core for the same rows.
class StaleDueStore extends WarmupSessionStore {
  stale: WarmupSession[] | null = null;
  lostClaims = 0;
  override due(now: Date, limit: number): WarmupSession[] {
    return this.stale ?? super.due(now, limit);
  }
  override claim(id: string, owner: string, expiresAt: string): boolean {
    const won = super.claim(id, owner, expiresAt);
    if (!won) this.lostClaims += 1;
    return won;
  }
}

interface Core {
  db: Db;
  sessions: StaleDueStore;
  scheduler: WarmupScheduler;
  runs: string[];
}

describe("warm-up claims across two cores", () => {
  let dir: string;
  let clock: FakeClock;
  let cores: Core[];

  function core(owner: string, finishRuns: boolean): Core {
    const db = openDatabase(join(dir, "app.db"));
    const sessions = new StaleDueStore(db);
    const runs: string[] = [];
    const runSession = async (session: WarmupSession): Promise<void> => {
      runs.push(session.id);
      if (!finishRuns) return new Promise<void>(() => undefined);
      sessions.finish(session.id, { state: "done", stopReason: null, spentMs: 1000, pages: 1, hosts: [], cookieCount: 0, endedAt: clock.now().toISOString() });
    };
    const scheduler = new WarmupScheduler({ sessions, plans: new WarmupPlanStore(db), events: new WarmupEventStore(db), clock, owner, concurrency: () => 4, isProfileBusy: () => false, runSession });
    return { db, sessions, scheduler, runs };
  }

  function addSessions(db: Db, windowMinutes: number[]): void {
    new WarmupSessionStore(db).insertMany(
      windowMinutes.map((minutes, index) => ({
        id: `s${index + 1}`,
        planId: "plan-1",
        profileId: PROFILES[index] as string,
        day: 1,
        dueAt: T0.toISOString(),
        windowEndAt: new Date(T0.getTime() + minutes * 60_000).toISOString(),
        budgetMs: 1_200_000,
      })),
    );
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-warmup-claim-"));
    clock = createFakeClock(T0);
    const setup = openDatabase(join(dir, "app.db"));
    seedProfiles(setup, PROFILES);
    new WarmupPlanStore(setup).insert({ id: "plan-1", createdAt: T0.toISOString(), state: "active", settings: { ...WARMUP_PLAN_DEFAULTS }, siteListIds: [], profileIds: PROFILES });
    addSessions(setup, [120, 120, 120, 120, 120, 120]);
    setup.close();
    cores = [];
  });

  afterEach(async () => {
    for (const { scheduler, db } of cores) {
      scheduler.stop();
      db.close();
    }
    await rm(dir, { recursive: true, force: true });
  });

  it("runs each due session on exactly one core, also when both read the same due list", async () => {
    const a = core("core-a", true);
    const b = core("core-b", true);
    cores.push(a, b);
    b.sessions.stale = b.sessions.due(clock.now(), 50);
    await a.scheduler.tick();
    await b.scheduler.tick();
    b.sessions.stale = null;
    for (let round = 0; round < 3; round += 1) {
      clock.advance(TICK_MS);
      await a.scheduler.tick();
      await b.scheduler.tick();
    }
    await Promise.all([a.scheduler.whenIdle(), b.scheduler.whenIdle()]);
    const all = [...a.runs, ...b.runs].sort();
    expect(all).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
    expect(a.runs).toEqual(["s1", "s2", "s3", "s4"]);
    expect(b.runs).toEqual(["s5", "s6"]);
    expect(b.sessions.lostClaims).toBe(4);
    expect(new WarmupSessionStore(a.db).forPlan("plan-1").every((session) => session.state === "done")).toBe(true);
  });

  it("recovers the sessions of a core that stops renewing: due when 5 minutes remain, else missed", async () => {
    const dead = core("core-dead", false);
    cores.push(dead);
    dead.db.prepare("UPDATE warmup_sessions SET window_end_at = ? WHERE id IN ('s2', 's4', 's6')").run(new Date(T0.getTime() + 6 * 60_000).toISOString());
    await dead.scheduler.tick();
    expect(dead.runs).toEqual(["s1", "s2", "s3", "s4"]);
    dead.scheduler.stop();

    const live = core("core-live", true);
    cores.push(live);
    clock.advance(TICK_MS);
    await live.scheduler.tick();
    expect(live.runs).toEqual(["s5", "s6"]);

    clock.advance(CLAIM_MS);
    const before = new WarmupSessionStore(live.db);
    expect(before.get("s1")?.state).toBe("running");
    await live.scheduler.tick();
    await live.scheduler.whenIdle();
    const after = new WarmupSessionStore(live.db);
    expect(after.get("s2")?.state).toBe("missed");
    expect(after.get("s4")?.state).toBe("missed");
    expect(live.runs).toEqual(["s5", "s6", "s1", "s3"]);
    expect(after.get("s1")).toMatchObject({ state: "done", budgetMs: 1_200_000 - CLAIM_MS, spentMs: CLAIM_MS + 1000 });
    expect(after.get("s3")?.state).toBe("done");
    expect(after.activeCount("core-dead")).toBe(0);
  });
});
