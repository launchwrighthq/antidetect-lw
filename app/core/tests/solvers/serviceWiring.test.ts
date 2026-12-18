// 2.9, 2.12, 3.1: buildSolvers prunes old solver_events at startup, puts
// Built-in, the puzzle links and the token links in the view (puzzle mode spec
// D1), and a settings change starts or stops the watchers at once.

import { describe, expect, it } from "vitest";
import type { TabInfo } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import { openDatabase } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import type { LaunchedSession } from "../../src/sessionManager.ts";
import { buildSolvers } from "../../src/solvers/buildSolvers.ts";
import { SolverEventsStore } from "../../src/solvers/solverEventsStore.ts";

const quiet = { info: () => undefined, warn: () => undefined };

describe("buildSolvers", () => {
  it("prunes old events, lists every solver and reacts to the master switch", async () => {
    const db = openDatabase(":memory:");
    db.prepare(
      `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
       VALUES ('p1', 'p1', 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
    ).run();
    const old = { profileId: "p1", tabId: "t1", host: "a.example", kind: "turnstile", solverId: "builtin", mode: "puzzle", attempt: 1, outcome: "solved", errorCode: null, durationMs: 1, costCents: 0 } as const;
    new SolverEventsStore(db).record({ ...old, at: "2026-10-01T00:00:00.000Z" });
    const tabs: TabInfo[] = [];
    const session = { profileId: "p1", sessionId: "s1", automation: { listTabs: async () => tabs } as unknown as AutomationClient } as LaunchedSession;
    const solvers = buildSolvers({
      db,
      keychain: createInMemoryKeychain(),
      sessions: { get: () => session, listActive: () => [session] },
      lane: (_profileId, _tabId, task) => task(),
      modeOf: () => "inherit",
      isSyncFollower: () => false,
      now: () => new Date("2026-12-02T10:00:00.000Z"),
      log: quiet,
    });
    expect(solvers.service.events(50).events).toEqual([]);
    const view = await solvers.service.view();
    expect(view.solvers.map((solver) => [solver.id, solver.mode, solver.paid])).toEqual([
      ["builtin", "puzzle", false],
      ["claude-vision", "puzzle", true],
      ["openai-vision", "puzzle", true],
      ["capsolver", "puzzle", true],
      ["2captcha", "puzzle", true],
      ["anticaptcha", "puzzle", true],
      ["capsolver", "token", true],
      ["capzy", "token", true],
      ["2captcha", "token", true],
      ["anticaptcha", "token", true],
    ]);
    expect(view.solvers[0]?.kinds).toContain("turnstile");
    expect(view.solvers.filter((solver) => solver.id !== "builtin").every((solver) => solver.kinds.length > 0)).toBe(true);
    await solvers.watchers.tick();
    expect(solvers.watchers.watchedProfileIds()).toEqual(["p1"]);
    solvers.service.updateSettings({ enabled: false });
    await solvers.watchers.tick();
    expect(solvers.watchers.watchedProfileIds()).toEqual([]);
    await solvers.watchers.stop();
    db.close();
  });
});
