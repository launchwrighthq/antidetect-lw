// The warmup_plans table over the real app schema (spec 2.3, 2.8 already_warming).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WARMUP_PLAN_DEFAULTS, type WarmupPlanSettings } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { newWarmupPlanId, WarmupPlanStore, type WarmupPlanRow } from "../../src/warmup/planStore.ts";
import { WarmupSessionStore } from "../../src/warmup/sessionStore.ts";

function seedProfiles(db: Db, ids: string[]): void {
  const insert = db.prepare(
    `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
     VALUES (?, ?, 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
  );
  for (const id of ids) insert.run(id, id);
}

const SETTINGS: WarmupPlanSettings = { ...WARMUP_PLAN_DEFAULTS, siteListIds: ["user-list-1"], minutesPerDay: 30, themes: ["news", "food"] };

function plan(id: string, createdAt: string, profileIds: string[], siteListIds: string[] = []): WarmupPlanRow {
  return { id, createdAt, state: "active", settings: SETTINGS, siteListIds, profileIds };
}

describe("WarmupPlanStore", () => {
  let db: Db;
  let plans: WarmupPlanStore;
  let sessions: WarmupSessionStore;

  beforeEach(() => {
    db = openDatabase(":memory:");
    seedProfiles(db, ["p1", "p2", "p3"]);
    plans = new WarmupPlanStore(db);
    sessions = new WarmupSessionStore(db);
  });

  afterEach(() => db.close());

  it("stores a plan with its settings and profile order", () => {
    plans.insert(plan("plan-a", "2026-11-23T10:00:00.000Z", ["p3", "p1"], ["builtin:DE", "user-list-1"]));
    expect(plans.get("plan-a")).toEqual(plan("plan-a", "2026-11-23T10:00:00.000Z", ["p3", "p1"], ["builtin:DE", "user-list-1"]));
    expect(plans.get("plan-x")).toBeNull();
  });

  it("lists plans newest first and changes a state", () => {
    plans.insert(plan("plan-a", "2026-11-22T10:00:00.000Z", ["p1"]));
    plans.insert(plan("plan-b", "2026-11-23T10:00:00.000Z", ["p2"]));
    plans.setState("plan-a", "stopped");
    expect(plans.list().map((row) => [row.id, row.state])).toEqual([
      ["plan-b", "active"],
      ["plan-a", "stopped"],
    ]);
    expect(() => plans.setState("plan-x", "done")).toThrow(/does not exist/);
  });

  it("names the active plan of a profile while a session of it is not final", () => {
    plans.insert(plan("plan-a", "2026-11-23T10:00:00.000Z", ["p1", "p2"]));
    sessions.insertMany([
      { id: "s1", planId: "plan-a", profileId: "p1", day: 1, dueAt: "2026-11-23T10:00:00.000Z", windowEndAt: "2026-11-23T21:00:00.000Z", budgetMs: 1 },
      { id: "s2", planId: "plan-a", profileId: "p2", day: 1, dueAt: "2026-11-23T10:00:00.000Z", windowEndAt: "2026-11-23T21:00:00.000Z", budgetMs: 1 },
    ]);
    expect(plans.activePlanIdForProfile("p1")).toBe("plan-a");
    expect(plans.activePlanIdForProfile("p3")).toBeNull();
    sessions.stopPending("plan-a", "p1", "stopped_by_user");
    expect(plans.activePlanIdForProfile("p1")).toBeNull();
    expect(plans.activePlanIdForProfile("p2")).toBe("plan-a");
    plans.setState("plan-a", "stopped");
    expect(plans.activePlanIdForProfile("p2")).toBeNull();
  });

  it("collects the site lists of active plans only", () => {
    plans.insert(plan("plan-a", "2026-11-22T10:00:00.000Z", ["p1"], ["builtin:DE", "user-1"]));
    plans.insert(plan("plan-b", "2026-11-23T10:00:00.000Z", ["p2"], ["user-2"]));
    plans.insert(plan("plan-c", "2026-11-23T11:00:00.000Z", ["p3"], ["user-3"]));
    plans.setState("plan-c", "done");
    expect([...plans.activeSiteListIds()].sort()).toEqual(["builtin:DE", "user-1", "user-2"]);
  });

  it("makes a UUID plan id", () => {
    expect(newWarmupPlanId()).toMatch(/^warmup-plan-[0-9a-f-]{36}$/);
    expect(newWarmupPlanId()).not.toBe(newWarmupPlanId());
  });
});
