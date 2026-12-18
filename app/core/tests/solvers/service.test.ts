// D1, D9, D13, D14 and 2.12: the service reads the profile mode against the
// master switch, waits the delay before an automatic run, pauses a page after
// a failed captcha, joins a run in flight, runs tries on the agents' tab lane,
// and serves the view, events, Test and key calls with no key value. Puzzle
// mode spec D8 and D9: one view per chain entry, and both entries of a service
// share its key, balance, Test and unavailable mark.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SolverBalance, SolverMode, TabId, TabInfo } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import { createToolDispatcher, type ControllerResolver } from "@antidetect/mcp";
import { openDatabase, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import type { LaunchedSession } from "../../src/sessionManager.ts";
import { ProviderError } from "../../src/solvers/providers/providerErrors.ts";
import { SolverEventsStore } from "../../src/solvers/solverEventsStore.ts";
import { createServiceState, type ServiceState } from "../../src/solvers/serviceState.ts";
import { SolverKeys } from "../../src/solvers/solverKeys.ts";
import { createSolverService, type ProviderLink, type SolverServiceDeps } from "../../src/solvers/solverService.ts";
import { SolverSettingsStore } from "../../src/solvers/solverSettingsStore.ts";
import type { Challenge, DetectFn, Solver, SolverContext } from "../../src/solvers/types.ts";
import { challengeOf, fakeSolver, instantClock, type FakeSolver, type InstantClock } from "./chainFixtures.ts";

const FAKE_KEY = "CAP-test-1111111111111111111111111111";
const TAB: TabInfo = { id: "tab-1", url: "https://shop.example/login", title: "Login", windowId: "w1", active: true, default: true };

function seedProfile(db: Db, id: string): void {
  db.prepare(
    `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
     VALUES (?, ?, 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
  ).run(id, id);
}

function sessionOf(overrides: Partial<LaunchedSession> = {}): LaunchedSession {
  const automation = { listTabs: async () => [TAB] } as unknown as AutomationClient;
  return { profileId: "p1", sessionId: "s1", automation, userAgent: "Mozilla/5.0 test", fixedProxy: null, ...overrides } as LaunchedSession;
}

function providerLink(solver: FakeSolver, balance: () => Promise<SolverBalance>): ProviderLink {
  return Object.assign(solver, { testBalance: balance, unavailableCode: () => null });
}

interface World {
  db: Db;
  clock: InstantClock;
  onPage: Challenge[];
  mode: SolverMode;
  session: LaunchedSession;
  builtin: FakeSolver;
  capsolver: FakeSolver;
  keys: SolverKeys;
  events: SolverEventsStore;
  settings: SolverSettingsStore;
  service: ReturnType<typeof createSolverService>;
}

function world(overrides: Partial<SolverServiceDeps> = {}, builtinScript: Parameters<typeof fakeSolver>[1] = [{ outcome: "solved" }]): World {
  const db = openDatabase(":memory:");
  seedProfile(db, "p1");
  const clock = instantClock();
  const builtin = fakeSolver("builtin", builtinScript);
  const capsolver = fakeSolver("capsolver", [{ errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }]);
  const balance: SolverBalance = { amount: 4.2, currency: "USD", checkedAt: "2026-12-02T10:00:00.000Z" };
  const w = { db, clock, onPage: [challengeOf()], mode: "inherit" as SolverMode, session: sessionOf(), builtin, capsolver } as World;
  w.keys = new SolverKeys(createInMemoryKeychain());
  w.events = new SolverEventsStore(db);
  w.settings = new SolverSettingsStore(db);
  const detect: DetectFn = async () => [...w.onPage];
  w.service = createSolverService({
    settings: w.settings,
    keys: w.keys,
    events: w.events,
    builtin,
    providers: [providerLink(capsolver, async () => balance)],
    detect,
    sessions: { get: (profileId) => (profileId === "p1" ? w.session : undefined) },
    lane: (_profileId, _tabId, task) => task(),
    modeOf: () => w.mode,
    clock,
    random: () => 0.5,
    log: { info: () => undefined, warn: () => undefined },
    ...overrides,
  });
  return w;
}

describe("solver service", () => {
  let w: World;

  beforeEach(() => {
    w = world();
  });

  afterEach(() => w.db.close());

  it("reads the profile mode against the master switch (3.3 Profile mode)", async () => {
    w.mode = "off";
    expect(await w.service.solvingOn("p1")).toBe(false);
    w.mode = "on";
    w.service.updateSettings({ enabled: false });
    expect(await w.service.solvingOn("p1")).toBe(true);
    w.mode = "inherit";
    expect(await w.service.solvingOn("p1")).toBe(false);
    w.service.updateSettings({ enabled: true });
    expect(await w.service.solvingOn("p1")).toBe(true);
  });

  it("waits the configured delay before the first action of an automatic run (D13)", async () => {
    const result = await w.service.startAutomatic(w.session, challengeOf(), new AbortController().signal);
    expect(result?.outcome).toBe("solved");
    expect(w.clock.sleeps[0]).toBe(2_750);
    for (const random of [0, 0.999]) {
      const other = world({ random: () => random });
      await other.service.startAutomatic(other.session, challengeOf(), new AbortController().signal);
      expect(other.clock.sleeps[0]).toBeGreaterThanOrEqual(1_500);
      expect(other.clock.sleeps[0]).toBeLessThanOrEqual(4_000);
      other.db.close();
    }
  });

  it("records gone when the challenge leaves during the delay, with no try", async () => {
    w.onPage = [];
    const result = await w.service.startAutomatic(w.session, challengeOf(), new AbortController().signal);
    expect(result).toMatchObject({ outcome: "gone", attempts: 0 });
    expect(w.builtin.calls).toBe(0);
  });

  it("pauses a page for the retry pause after every attempt failed (D14)", async () => {
    const failing = world({}, [{ errorCode: "check_failed" }]);
    const signal = new AbortController().signal;
    expect((await failing.service.startAutomatic(failing.session, challengeOf(), signal))?.outcome).toBe("failed");
    const calls = failing.builtin.calls;
    const again = await failing.service.startAutomatic(failing.session, challengeOf({ pageUrl: "https://shop.example/login?step=2" }), signal);
    expect(again).toMatchObject({ outcome: "skipped", errorCode: "paused" });
    expect(failing.builtin.calls).toBe(calls);
    await failing.clock.sleep(10 * 60_000);
    expect((await failing.service.startAutomatic(failing.session, challengeOf(), signal))?.outcome).toBe("failed");
    expect(failing.builtin.calls).toBeGreaterThan(calls);
    failing.db.close();
  });

  it("joins a run in flight: the watcher gets null and solveNow gets the same result", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: Solver = { ...fakeSolver("builtin", []), attempt: async () => (await gate, { outcome: "solved", solverId: "builtin" }) };
    const joined = world({ builtin: slow });
    const first = joined.service.startAutomatic(joined.session, challengeOf(), new AbortController().signal);
    expect(joined.service.startAutomatic(joined.session, challengeOf(), new AbortController().signal)).toBeNull();
    const agent = joined.service.solveNow("p1", "tab-1", 60_000);
    release();
    expect(await agent).toEqual(await first);
    joined.db.close();
  });

  it("answers solveNow on a tab with no challenge, a profile that is not running, and a solvable kind first", async () => {
    w.onPage = [];
    expect(await w.service.solveNow("p1", "tab-1", 60_000)).toEqual({ outcome: "gone", kind: null, solverId: null, mode: null, attempts: 0, errorCode: "no_challenge" });
    await expect(w.service.solveNow("p2", "tab-1", 60_000)).rejects.toMatchObject({ statusCode: 409, code: "not_running" });
    w.onPage = [challengeOf({ kind: "hcaptcha", frameId: "h" }), challengeOf()];
    expect(await w.service.solveNow("p1", "tab-1", 60_000)).toMatchObject({ outcome: "solved", kind: "turnstile", solverId: "builtin" });
    expect(w.clock.sleeps).toEqual([]);
  });

  it("ends solveNow at its timeout with a failed outcome", async () => {
    const stuck: Solver = { ...fakeSolver("builtin", []), attempt: (_challenge, ctx) => new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason as Error))) };
    const timed = world({ builtin: stuck });
    expect(await timed.service.solveNow("p1", "tab-1", 20)).toEqual({ outcome: "failed", kind: "turnstile", solverId: null, mode: null, attempts: 0, errorCode: "timeout" });
    timed.db.close();
  });

  it("solves on the default tab for the warm-up, with the delay", async () => {
    const result = await w.service.solveForWarmup("p1", 60_000);
    expect(result).toMatchObject({ outcome: "solved", solverId: "builtin" });
    expect(w.clock.sleeps[0]).toBe(2_750);
  });

  it("passes a fixed upstream proxy and the user agent to the solver context (D5)", async () => {
    const seen: SolverContext[] = [];
    const recording: Solver = { ...fakeSolver("builtin", []), attempt: async (_challenge, ctx) => (seen.push(ctx), { outcome: "solved", solverId: "builtin" }) };
    const proxied = world({ builtin: recording });
    proxied.session = sessionOf({ fixedProxy: { type: "HTTP", host: "203.0.113.9", port: 8080, username: "user", password: "pw-secret" } });
    await proxied.service.solveNow("p1", "tab-1", 60_000);
    expect(seen[0]?.proxy).toEqual({ scheme: "http", host: "203.0.113.9", port: 8080, login: "user", password: "pw-secret" });
    expect(seen[0]?.userAgent).toBe("Mozilla/5.0 test");
    proxied.db.close();
  });

  it("lists the challenges of a tab with their covering solvers", async () => {
    w.onPage = [challengeOf(), challengeOf({ kind: "hcaptcha", frameId: "h" })];
    const state = await w.service.state("p1", "tab-1");
    expect(state.map((entry) => [entry.kind, entry.coveredBy])).toEqual([
      ["turnstile", ["builtin", "capsolver"]],
      ["hcaptcha", []],
    ]);
    expect(state.map((entry) => entry.covering)).toEqual([
      [
        { id: "builtin", mode: "puzzle" },
        { id: "capsolver", mode: "token" },
      ],
      [],
    ]);
  });

  it("serves the view with key state and the last balance, and never a key value", async () => {
    await w.service.setKey("capsolver", FAKE_KEY);
    expect(await w.service.testProvider("capsolver")).toEqual({ ok: true, balance: { amount: 4.2, currency: "USD", checkedAt: "2026-12-02T10:00:00.000Z" } });
    w.service.setEndpointGaps(() => ["p9"]);
    const view = await w.service.view();
    expect(view.solvers.map((solver) => `${solver.id}:${solver.mode}`)).toEqual([
      "builtin:puzzle",
      "claude-vision:puzzle",
      "openai-vision:puzzle",
      "capsolver:puzzle",
      "2captcha:puzzle",
      "anticaptcha:puzzle",
      "capsolver:token",
      "capzy:token",
      "2captcha:token",
      "anticaptcha:token",
    ]);
    expect(view.solvers[0]).toMatchObject({ label: "Built-in", paid: false, keySet: false, lastBalance: null });
    expect(view.solvers[6]).toMatchObject({ label: "CapSolver", paid: true, keySet: true, lastBalance: { amount: 4.2 }, unavailable: null });
    expect(view.solvers[3]).toMatchObject({ label: "CapSolver", paid: true, keySet: true, lastBalance: { amount: 4.2 }, kinds: [] });
    expect(view.solvers[7]).toMatchObject({ keySet: false, kinds: [] });
    expect(view.noEndpointProfileIds).toEqual(["p9"]);
    expect(JSON.stringify(view)).not.toContain(FAKE_KEY);
    expect(await w.service.keyState()).toContainEqual({ id: "capsolver", set: true });
    await w.service.removeKey("capsolver");
    const removed = (await w.service.view()).solvers.filter((solver) => solver.id === "capsolver");
    expect(removed.map((solver) => [solver.keySet, solver.lastBalance])).toEqual([
      [false, null],
      [false, null],
    ]);
  });

  it("returns the provider error code of a failed Test", async () => {
    const failing = world({
      providers: [providerLink(fakeSolver("capsolver", []), async () => Promise.reject(new ProviderError("ERROR_KEY_DENIED_ACCESS", "capsolver /getBalance: denied")))],
    });
    expect(await failing.service.testProvider("capsolver")).toEqual({ ok: false, errorCode: "ERROR_KEY_DENIED_ACCESS", message: "capsolver /getBalance: denied" });
    failing.db.close();
  });

  it("returns the newest events with today's counts and the cap", async () => {
    w.service.updateSettings({ paidSolvesPerDay: 100 });
    await w.service.solveNow("p1", "tab-1", 60_000);
    const page = w.service.events(50);
    expect(page.events).toHaveLength(1);
    expect(page.today).toMatchObject({ solved: 1, failed: 0, paidCap: 100 });
    expect(() => w.service.events(0)).toThrow(/limit/);
  });

  it("tells listeners about a settings change and refuses a bad patch with its field", () => {
    const seen: boolean[] = [];
    w.service.onSettingsChanged((settings) => seen.push(settings.enabled));
    w.service.updateSettings({ enabled: false });
    expect(seen).toEqual([false]);
    expect(() => w.service.updateSettings({ delayMinSeconds: 40 })).toThrow(expect.objectContaining({ field: "delayMinSeconds" }) as Error);
  });
});

describe("service state shared by the token and puzzle entries (puzzle mode 3.3 Shared key state, D9)", () => {
  const SERVICE_KEY = "service-key";

  // A link that reads and writes the shared service state, as the real token and puzzle links do.
  function sharedLink(state: ServiceState, mode: "token" | "puzzle", script: Parameters<typeof fakeSolver>[1], tests: string[]): FakeSolver & ProviderLink {
    const solver = fakeSolver("capsolver", script, { mode, kinds: ["recaptcha-v2"] });
    const attempt = solver.attempt.bind(solver);
    solver.usable = async (_challenge, ctx) => (state.blocked(SERVICE_KEY, ctx.clock.now().getTime()) ? "unavailable" : true);
    solver.attempt = async (challenge, ctx) => {
      const tried = await attempt(challenge, ctx);
      if (tried.errorCode) state.noteError(tried.errorCode, SERVICE_KEY, ctx.clock.now().getTime());
      return tried;
    };
    const testBalance = async (): Promise<SolverBalance> => {
      tests.push(mode);
      state.clear();
      return { amount: 1, currency: "USD", checkedAt: "2026-12-02T10:00:00.000Z" };
    };
    return Object.assign(solver, { testBalance, unavailableCode: () => state.unavailableCode() });
  }

  it("marks capsolver token unavailable after a key error of capsolver puzzle, and Test clears both", async () => {
    const state = createServiceState("capsolver");
    const tests: string[] = [];
    const puzzle = sharedLink(state, "puzzle", [{ errorCode: "ERROR_KEY_DENIED_ACCESS" }], tests);
    const token = sharedLink(state, "token", [{ outcome: "solved" }], tests);
    const shared = world({ builtin: fakeSolver("builtin", [], { kinds: ["turnstile"] }), providers: [token, puzzle] });
    shared.onPage = [challengeOf({ kind: "recaptcha-v2" })];
    const result = await shared.service.solveNow("p1", "tab-1", 60_000);
    expect(result).toMatchObject({ outcome: "failed", solverId: "capsolver", mode: "puzzle", errorCode: "ERROR_KEY_DENIED_ACCESS", attempts: 1 });
    expect(token.calls).toBe(0);
    const rows = (await shared.service.view()).solvers.filter((solver) => solver.id === "capsolver");
    expect(rows.map((row) => [row.mode, row.unavailable])).toEqual([
      ["puzzle", "ERROR_KEY_DENIED_ACCESS"],
      ["token", "ERROR_KEY_DENIED_ACCESS"],
    ]);
    expect((await shared.service.state("p1", "tab-1"))[0]).toMatchObject({ coveredBy: [], covering: [] });
    expect(await shared.service.testProvider("capsolver")).toMatchObject({ ok: true });
    expect(tests).toEqual(["token"]);
    const cleared = (await shared.service.view()).solvers.filter((solver) => solver.id === "capsolver");
    expect(cleared.map((row) => row.unavailable)).toEqual([null, null]);
    expect((await shared.service.state("p1", "tab-1"))[0]).toMatchObject({
      coveredBy: ["capsolver"],
      covering: [
        { id: "capsolver", mode: "puzzle" },
        { id: "capsolver", mode: "token" },
      ],
    });
    shared.db.close();
  });

  it("writes the mode of the entry that solved to solver_events", async () => {
    const state = createServiceState("capsolver");
    const puzzle = sharedLink(state, "puzzle", [{ outcome: "solved", costCents: 2 }], []);
    const shared = world({ builtin: fakeSolver("builtin", [], { kinds: ["turnstile"] }), providers: [puzzle] });
    shared.onPage = [challengeOf({ kind: "recaptcha-v2" })];
    expect(await shared.service.solveNow("p1", "tab-1", 60_000)).toMatchObject({ outcome: "solved", solverId: "capsolver", mode: "puzzle" });
    expect(shared.service.events(10).events[0]).toMatchObject({ solverId: "capsolver", mode: "puzzle", costCents: 2 });
    shared.db.close();
  });
});

describe("agent lane (3.3 Agent lane, D9)", () => {
  it("never interleaves a watcher try with an agent gesture on the same tab", async () => {
    const dispatcher = createToolDispatcher({} as ControllerResolver);
    const log: string[] = [];
    const gesture = (name: string) => async () => {
      log.push(`${name} start`);
      await new Promise((resolve) => setTimeout(resolve, 15));
      log.push(`${name} end`);
      return { outcome: "solved" as const, solverId: "builtin" as const };
    };
    const watcherSolver: Solver = { ...fakeSolver("builtin", []), attempt: gesture("watcher") };
    const laned = world({ builtin: watcherSolver, lane: <T>(profileId: string, tabId: TabId, task: () => Promise<T>) => dispatcher.runOnTab(profileId, tabId, task) });
    const agent = dispatcher.runOnTab("p1", "tab-1", gesture("agent"));
    const watcher = laned.service.startAutomatic(laned.session, challengeOf(), new AbortController().signal);
    await Promise.all([agent, watcher]);
    expect(log).toEqual(["agent start", "agent end", "watcher start", "watcher end"]);
    laned.db.close();
  });
});
