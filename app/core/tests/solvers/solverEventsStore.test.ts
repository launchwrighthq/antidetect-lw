// D10, 2.9: one row per try, the newest rows first, today's counts and cost
// since local midnight, paid tries for the cap, and the 30-day prune. Puzzle
// mode spec D8: each row keeps the mode of its chain entry.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SolverEventInput } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { EVENTS_LIMIT_MAX, localDayStart, SolverEventsStore } from "../../src/solvers/solverEventsStore.ts";

function seedProfiles(db: Db, ids: string[]): void {
  const insert = db.prepare(
    `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
     VALUES (?, ?, 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
  );
  for (const id of ids) insert.run(id, id);
}

function row(overrides: Partial<SolverEventInput> = {}): SolverEventInput {
  return {
    profileId: "p1",
    tabId: "tab-1",
    at: "2026-12-02T10:00:00.000Z",
    host: "shop.example",
    kind: "turnstile",
    solverId: "capsolver",
    mode: "token",
    attempt: 1,
    outcome: "solved",
    errorCode: null,
    durationMs: 1234.4,
    costCents: 0.12,
    ...overrides,
  };
}

describe("SolverEventsStore", () => {
  let db: Db;
  let events: SolverEventsStore;

  beforeEach(() => {
    db = openDatabase(":memory:");
    seedProfiles(db, ["p1", "p2"]);
    events = new SolverEventsStore(db);
  });

  afterEach(() => db.close());

  it("records a row and reads it back with a number id", () => {
    events.record(row());
    const [event] = events.newest();
    expect(event).toEqual({ ...row(), id: expect.any(Number) as number, durationMs: 1234 });
  });

  it("returns the newest rows first, limited and filtered by profile", () => {
    events.record(row({ at: "2026-12-02T10:00:01.000Z" }));
    events.record(row({ at: "2026-12-02T10:00:02.000Z", profileId: "p2" }));
    events.record(row({ at: "2026-12-02T10:00:03.000Z" }));
    expect(events.newest(2).map((event) => event.at)).toEqual(["2026-12-02T10:00:03.000Z", "2026-12-02T10:00:02.000Z"]);
    expect(events.newest(50, "p2").map((event) => event.profileId)).toEqual(["p2"]);
    expect(() => events.newest(EVENTS_LIMIT_MAX + 1)).toThrow(RangeError);
  });

  it("counts today's solved, failed and paid tries and sums the cost", () => {
    const since = "2026-12-02T00:00:00.000Z";
    events.record(row({ at: "2026-12-01T23:59:59.000Z" }));
    events.record(row());
    events.record(row({ outcome: "failed", errorCode: "ERROR_CAPTCHA_UNSOLVABLE", costCents: 0 }));
    events.record(row({ solverId: "builtin", costCents: 0 }));
    events.record(row({ outcome: "skipped", errorCode: "daily-cap", attempt: 0, costCents: 0 }));
    events.record(row({ solverId: null, mode: null, outcome: "no-solver", kind: "hcaptcha", attempt: 0, costCents: 0 }));
    expect(events.dayCounts(since, 100)).toEqual({ solved: 2, failed: 1, paid: 2, costCents: 0.12, paidCap: 100 });
    expect(events.paidTriesSince(since)).toBe(2);
  });

  it("writes solver_mode and reads it back as mode, null for a row with no solver", () => {
    events.record(row({ mode: "puzzle", kind: "recaptcha-v2" }));
    events.record(row({ solverId: null, mode: null, outcome: "no-solver", attempt: 0, costCents: 0 }));
    const stored = db.prepare("SELECT solver_mode FROM solver_events ORDER BY id").all();
    expect(stored).toEqual([{ solver_mode: "puzzle" }, { solver_mode: null }]);
    expect(events.newest().map((event) => event.mode)).toEqual([null, "puzzle"]);
  });

  it("counts one paid try per puzzle row and per token row of a service", () => {
    const since = "2026-12-02T00:00:00.000Z";
    events.record(row({ mode: "puzzle", kind: "recaptcha-v2", costCents: 0.3 }));
    events.record(row({ mode: "token", kind: "recaptcha-v2", outcome: "failed", errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }));
    events.record(row({ solverId: "claude-vision", mode: "puzzle", kind: "recaptcha-v2", costCents: 0.9 }));
    events.record(row({ solverId: "builtin", mode: "puzzle", kind: "recaptcha-v2", costCents: 0 }));
    expect(events.paidTriesSince(since)).toBe(3);
    const today = events.dayCounts(since, 1);
    expect(today.paid).toBe(3);
    expect(today.costCents).toBeCloseTo(1.32, 6);
  });

  it("deletes rows older than 30 days at startup", () => {
    events.record(row({ at: "2026-10-31T09:00:00.000Z" }));
    events.record(row({ at: "2026-11-03T11:00:00.000Z" }));
    expect(events.pruneAtStartup(new Date("2026-12-02T10:00:00.000Z"))).toBe(1);
    expect(events.newest().map((event) => event.at)).toEqual(["2026-11-03T11:00:00.000Z"]);
  });

  it("starts the day at local midnight", () => {
    const now = new Date(2026, 11, 2, 15, 30);
    expect(localDayStart(now)).toBe(new Date(2026, 11, 2, 0, 0).toISOString());
  });
});
