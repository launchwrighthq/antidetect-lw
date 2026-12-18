// D3, D10, D14 and the 2.5 table: the chain walks the operator's order, skips
// a solver that is off or lacks the kind, a key or quota, keeps the attempt
// limits, records every try, and reads a provider error as its next step.
// Puzzle mode spec D1 and D8: the chain walks entries by id and mode and
// records the mode of every try.

import { describe, expect, it } from "vitest";
import { PROVIDER_IDS, type SolverEventInput, type SolverId } from "@antidetect/contracts";
import { createSolverChain, StoppedTryError, type ChainHooks } from "../../src/solvers/chain.ts";
import type { Solver } from "../../src/solvers/types.ts";
import { challengeOf, contextOf, fakeSolver, instantClock, MemorySink, settingsWith, type FakeSolver } from "./chainFixtures.ts";

const always = (): ChainHooks => ({ lane: (task) => task(), stillThere: async () => true });

function chainOver(solvers: Solver[], sink = new MemorySink()) {
  const paid = (row: SolverEventInput): boolean => (PROVIDER_IDS as readonly (SolverId | null)[]).includes(row.solverId) && (row.outcome === "solved" || row.outcome === "failed");
  const chain = createSolverChain({ solvers, events: sink, paidTriesToday: () => sink.rows.filter(paid).length });
  return { chain, sink };
}

function picked(rows: SolverEventInput[]) {
  return rows.map((row) => ({ solverId: row.solverId, attempt: row.attempt, outcome: row.outcome, errorCode: row.errorCode }));
}

function entriesOf(rows: SolverEventInput[]) {
  return rows.map((row) => `${String(row.solverId)}:${String(row.mode)}`);
}

describe("solver chain order (3.3 Chain order)", () => {
  it("moves on after ERROR_ZERO_BALANCE, the second provider solves, and both rows are kept in order", async () => {
    const first = fakeSolver("capsolver", [{ errorCode: "ERROR_ZERO_BALANCE" }]);
    const second = fakeSolver("capzy", [{ outcome: "solved", costCents: 0.1 }]);
    const { chain, sink } = chainOver([first, second]);
    const result = await chain.run(challengeOf(), contextOf(), always());
    expect(result).toEqual({ outcome: "solved", kind: "turnstile", solverId: "capzy", mode: "token", attempts: 2, errorCode: null });
    expect(first.calls).toBe(1);
    expect(picked(sink.rows)).toEqual([
      { solverId: "capsolver", attempt: 1, outcome: "failed", errorCode: "ERROR_ZERO_BALANCE" },
      { solverId: "capzy", attempt: 2, outcome: "solved", errorCode: null },
    ]);
    expect(sink.rows[1]).toMatchObject({ profileId: "p1", tabId: "tab-1", host: "shop.example", kind: "turnstile", costCents: 0.1 });
  });

  it("follows the operator's order, not the registry order", async () => {
    const builtin = fakeSolver("builtin", [{ outcome: "solved" }]);
    const capzy = fakeSolver("capzy", [{ outcome: "solved" }]);
    const { chain } = chainOver([builtin, capzy]);
    const order = settingsWith().chain;
    const settings = settingsWith({ chain: [...order.filter((entry) => entry.id === "capzy"), ...order.filter((entry) => entry.id !== "capzy")] });
    const result = await chain.run(challengeOf(), contextOf({ settings }), always());
    expect(result.solverId).toBe("capzy");
    expect(builtin.calls).toBe(0);
  });

  it("skips a solver that is off, lacks the kind or lacks a key, with no row", async () => {
    const off = fakeSolver("builtin", [{ outcome: "solved" }]);
    const noKind = fakeSolver("capsolver", [{ outcome: "solved" }], { kinds: ["recaptcha-v2"] });
    const noKey = fakeSolver("capzy", [{ outcome: "solved" }]);
    noKey.usableAnswer = "no-key";
    const solves = fakeSolver("2captcha", [{ outcome: "solved" }]);
    const { chain, sink } = chainOver([off, noKind, noKey, solves]);
    const settings = settingsWith({ chain: settingsWith().chain.map((entry) => ({ ...entry, enabled: entry.id !== "builtin" })) });
    const result = await chain.run(challengeOf(), contextOf({ settings }), always());
    expect(result.solverId).toBe("2captcha");
    expect([off.calls, noKind.calls, noKey.calls]).toEqual([0, 0, 0]);
    expect(picked(sink.rows)).toEqual([{ solverId: "2captcha", attempt: 1, outcome: "solved", errorCode: null }]);
  });

  it("records no-solver for a kind no solver covers, such as GeeTest", async () => {
    const { chain, sink } = chainOver([fakeSolver("builtin", [{ outcome: "solved" }])]);
    const result = await chain.run(challengeOf({ kind: "geetest" }), contextOf(), always());
    expect(result).toEqual({ outcome: "no-solver", kind: "geetest", solverId: null, mode: null, attempts: 0, errorCode: null });
    expect(picked(sink.rows)).toEqual([{ solverId: null, attempt: 0, outcome: "no-solver", errorCode: null }]);
    expect(sink.rows[0]?.mode).toBeNull();
  });

  it("names the skip reasons when every solver of the kind lacks a key", async () => {
    const noKey = fakeSolver("capsolver", [{ outcome: "solved" }]);
    noKey.usableAnswer = "no-key";
    const { chain } = chainOver([noKey]);
    expect(await chain.run(challengeOf(), contextOf(), always())).toMatchObject({ outcome: "no-solver", errorCode: "no-key" });
  });
});

describe("attempt limits (3.3 Attempts)", () => {
  it("calls one always-unsolvable provider exactly attemptsPerSolver times, then records failed", async () => {
    const solver = fakeSolver("capsolver", [{ errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }]);
    const { chain, sink } = chainOver([solver]);
    const clock = instantClock();
    const result = await chain.run(challengeOf(), contextOf({ clock }), always());
    expect(solver.calls).toBe(2);
    expect(result).toEqual({ outcome: "failed", kind: "turnstile", solverId: "capsolver", mode: "token", attempts: 2, errorCode: "ERROR_CAPTCHA_UNSOLVABLE" });
    expect(sink.rows.map((row) => row.outcome)).toEqual(["failed", "failed"]);
    expect(clock.sleeps).toContain(3_000);
  });

  it("stops at attemptsPerCaptcha across the chain", async () => {
    const solvers = (["capsolver", "capzy", "2captcha"] as const).map((id) => fakeSolver(id, [{ errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }]));
    const { chain, sink } = chainOver(solvers);
    const result = await chain.run(challengeOf(), contextOf(), always());
    expect(solvers.map((solver) => solver.calls)).toEqual([2, 2, 0]);
    expect(result.attempts).toBe(4);
    expect(sink.rows.map((row) => row.attempt)).toEqual([1, 2, 3, 4]);
  });

  it("counts a challenge that leaves during the wait as gone, with no further try", async () => {
    const solver = fakeSolver("capsolver", [{ errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }]);
    const { chain, sink } = chainOver([solver]);
    const result = await chain.run(challengeOf(), contextOf(), { lane: (task) => task(), stillThere: async () => false });
    expect(solver.calls).toBe(1);
    expect(result).toMatchObject({ outcome: "gone", solverId: "capsolver", attempts: 1 });
    expect(sink.rows.map((row) => row.outcome)).toEqual(["failed", "gone"]);
  });

  it("moves to the next solver after ERROR_TASK_NOT_SUPPORTED", async () => {
    const refuses = fakeSolver("capsolver", [{ errorCode: "ERROR_TASK_NOT_SUPPORTED" }]);
    const solves = fakeSolver("capzy", [{ outcome: "solved" }]);
    const { chain } = chainOver([refuses, solves]);
    expect((await chain.run(challengeOf(), contextOf(), always())).solverId).toBe("capzy");
    expect(refuses.calls).toBe(1);
  });

  it("waits 10 s after ERROR_RATE_LIMIT before the same solver tries again", async () => {
    const solver = fakeSolver("capsolver", [{ errorCode: "ERROR_RATE_LIMIT" }, { outcome: "solved" }]);
    const { chain } = chainOver([solver]);
    const clock = instantClock();
    const result = await chain.run(challengeOf(), contextOf({ clock }), always());
    expect(result.outcome).toBe("solved");
    expect(clock.sleeps).toEqual([10_000]);
  });

  it("records a solver that throws as a failed try and goes on", async () => {
    const throws = fakeSolver("builtin", [new Error("widget frame vanished")]);
    const solves = fakeSolver("capsolver", [{ outcome: "solved" }]);
    const warnings: string[] = [];
    const { chain, sink } = chainOver([throws, solves]);
    const ctx = contextOf({ log: { info: () => undefined, warn: (line) => warnings.push(line) } });
    expect((await chain.run(challengeOf(), ctx, always())).solverId).toBe("capsolver");
    expect(sink.rows[0]).toMatchObject({ solverId: "builtin", outcome: "failed", errorCode: "solver_error" });
    expect(warnings.join("\n")).toContain("widget frame vanished");
  });

  it("runs every try through the lane hook", async () => {
    const solver = fakeSolver("capsolver", [{ errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }]);
    const { chain } = chainOver([solver]);
    let lanes = 0;
    await chain.run(challengeOf(), contextOf(), { lane: (task) => (lanes++, task()), stillThere: async () => true });
    expect(lanes).toBe(2);
  });

  it("ends a run whose signal aborts during the wait", async () => {
    const controller = new AbortController();
    const solver = fakeSolver("capsolver", [{ errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }]);
    const { chain } = chainOver([solver]);
    const lane: ChainHooks["lane"] = async (task) => {
      const done = await task();
      controller.abort(new Error("watcher stopped"));
      return done;
    };
    await expect(chain.run(challengeOf(), contextOf({ signal: controller.signal }), { lane, stillThere: async () => true })).rejects.toThrow("watcher stopped");
    expect(solver.calls).toBe(1);
  });

  it("records the spent cost of a paid try that a stop ended, then rethrows the stop reason", async () => {
    const stopped: Solver = {
      ...fakeSolver("capsolver", []),
      attempt: async () => {
        throw new StoppedTryError(3, new Error("watcher stopped"));
      },
    };
    const { chain, sink } = chainOver([stopped]);
    await expect(chain.run(challengeOf(), contextOf(), always())).rejects.toThrow("watcher stopped");
    expect(sink.rows).toHaveLength(1);
    expect(sink.rows[0]).toMatchObject({ solverId: "capsolver", attempt: 1, outcome: "failed", errorCode: "stopped", costCents: 3 });
  });
});

describe("daily cap (3.3 Daily cap, A4)", () => {
  const failing = () => fakeSolver("capsolver", [{ errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }]);
  const generous = { attemptsPerSolver: 5, attemptsPerCaptcha: 10 };

  it("lets paid tries go on with no cap", async () => {
    const solver = failing();
    const { chain } = chainOver([solver]);
    await chain.run(challengeOf(), contextOf({ settings: settingsWith({ ...generous, paidSolvesPerDay: null }) }), always());
    expect(solver.calls).toBe(5);
  });

  it("skips the third paid try of the day with cap 2, with no provider call", async () => {
    const solver = failing();
    const { chain, sink } = chainOver([solver]);
    const settings = settingsWith({ ...generous, paidSolvesPerDay: 2 });
    await chain.run(challengeOf(), contextOf({ settings }), always());
    expect(solver.calls).toBe(2);
    expect(picked(sink.rows).at(-1)).toEqual({ solverId: "capsolver", attempt: 0, outcome: "skipped", errorCode: "daily-cap" });
    const next = await chain.run(challengeOf({ frameId: "frame-2" }), contextOf({ settings }), always());
    expect(next).toMatchObject({ outcome: "skipped", errorCode: "daily-cap", attempts: 0 });
    expect(solver.calls).toBe(2);
  });

  it("turns paid solving off with cap 0 and keeps the free built-in solver", async () => {
    const builtin = fakeSolver("builtin", [{ errorCode: "check_failed" }, { outcome: "solved" }]);
    const paid = failing();
    const { chain } = chainOver([builtin, paid]);
    const result = await chain.run(challengeOf(), contextOf({ settings: settingsWith({ paidSolvesPerDay: 0 }) }), always());
    expect(result).toMatchObject({ outcome: "solved", solverId: "builtin" });
    expect(paid.calls).toBe(0);
  });
});

describe("setting gates (3.3 Exclusions)", () => {
  it("logs a captcha on an excluded host or its subdomain as skipped and never solves it", async () => {
    const solver = fakeSolver("builtin", [{ outcome: "solved" }]);
    const { chain, sink } = chainOver([solver]);
    const result = await chain.run(challengeOf({ host: "www.shop.example" }), contextOf({ settings: settingsWith({ excludedHosts: ["shop.example"] }) }), always());
    expect(result).toMatchObject({ outcome: "skipped", errorCode: "excluded" });
    expect(solver.calls).toBe(0);
    expect(picked(sink.rows)).toEqual([{ solverId: null, attempt: 0, outcome: "skipped", errorCode: "excluded" }]);
  });

  it("logs a kind that is off as skipped", async () => {
    const solver = fakeSolver("builtin", [{ outcome: "solved" }]);
    const { chain } = chainOver([solver]);
    const settings = settingsWith({ kinds: { ...settingsWith().kinds, turnstile: false } });
    expect(await chain.run(challengeOf(), contextOf({ settings }), always())).toMatchObject({ outcome: "skipped", errorCode: "kind-off" });
    expect(solver.calls).toBe(0);
  });

  it("lists the usable entries of a challenge in chain order", async () => {
    const noKey = fakeSolver("capsolver", []);
    noKey.usableAnswer = "no-key";
    const { chain } = chainOver([fakeSolver("builtin", []), noKey, fakeSolver("capzy", [])]);
    expect(await chain.coverage(challengeOf(), contextOf())).toEqual([
      { id: "builtin", mode: "puzzle" },
      { id: "capzy", mode: "token" },
    ]);
  });
});

describe("chain entries by id and mode (puzzle mode D1, D8)", () => {
  const puzzle = (id: SolverId, script: Parameters<typeof fakeSolver>[1]) => fakeSolver(id, script, { mode: "puzzle" });

  it("tries capsolver puzzle before capsolver token in the default order and records each mode", async () => {
    const capPuzzle = puzzle("capsolver", [{ errorCode: "check_failed" }]);
    const capToken = fakeSolver("capsolver", [{ outcome: "solved", costCents: 0.08 }]);
    const { chain, sink } = chainOver([capToken, capPuzzle]);
    const result = await chain.run(challengeOf({ kind: "recaptcha-v2" }), contextOf(), always());
    expect(result).toEqual({ outcome: "solved", kind: "recaptcha-v2", solverId: "capsolver", mode: "token", attempts: 3, errorCode: null });
    expect(capPuzzle.calls).toBe(2);
    expect(entriesOf(sink.rows)).toEqual(["capsolver:puzzle", "capsolver:puzzle", "capsolver:token"]);
  });

  it("follows an operator order that puts the token entry of a service before its puzzle entry", async () => {
    const capPuzzle = puzzle("capsolver", [{ outcome: "solved" }]);
    const capToken = fakeSolver("capsolver", [{ outcome: "solved" }]);
    const { chain } = chainOver([capPuzzle, capToken]);
    const order = settingsWith().chain;
    const token = order.find((entry) => entry.id === "capsolver" && entry.mode === "token")!;
    const settings = settingsWith({ chain: [token, ...order.filter((entry) => entry !== token)] });
    expect(await chain.run(challengeOf(), contextOf({ settings }), always())).toMatchObject({ solverId: "capsolver", mode: "token" });
    expect(capPuzzle.calls).toBe(0);
  });

  it("skips an entry that is off while the other entry of the service runs", async () => {
    const capPuzzle = puzzle("capsolver", [{ outcome: "solved" }]);
    const capToken = fakeSolver("capsolver", [{ outcome: "solved" }]);
    const { chain } = chainOver([capPuzzle, capToken]);
    const chainOff = settingsWith().chain.map((entry) => ({ ...entry, enabled: !(entry.id === "capsolver" && entry.mode === "puzzle") }));
    expect(await chain.run(challengeOf(), contextOf({ settings: settingsWith({ chain: chainOff }) }), always())).toMatchObject({ mode: "token" });
    expect(capPuzzle.calls).toBe(0);
  });

  it.each(["google_blocked", "unsupported_prompt", "image_grid"])("moves to the next solver after %s with no second try", async (code) => {
    const blocked = puzzle("claude-vision", [{ errorCode: code }]);
    const solves = puzzle("capsolver", [{ outcome: "solved" }]);
    const { chain, sink } = chainOver([blocked, solves]);
    const result = await chain.run(challengeOf({ kind: "recaptcha-v2" }), contextOf(), always());
    expect(result).toMatchObject({ outcome: "solved", solverId: "capsolver", mode: "puzzle", attempts: 2 });
    expect(blocked.calls).toBe(1);
    expect(sink.rows.map((row) => [row.solverId, row.mode, row.errorCode])).toEqual([
      ["claude-vision", "puzzle", code],
      ["capsolver", "puzzle", null],
    ]);
  });

  it("records the mode on a daily-cap skip and on a gone row", async () => {
    const capPuzzle = puzzle("capsolver", [{ errorCode: "check_failed" }]);
    const { chain, sink } = chainOver([capPuzzle]);
    await chain.run(challengeOf(), contextOf(), { lane: (task) => task(), stillThere: async () => false });
    expect(sink.rows.map((row) => [row.outcome, row.mode])).toEqual([
      ["failed", "puzzle"],
      ["gone", "puzzle"],
    ]);
  });
});

describe("puzzle cost and the daily cap (puzzle mode 3.3 Cost and cap, D8)", () => {
  // A puzzle link sums the fractional cents of its asks and rounds the sum up once per try.
  function twoAskPuzzle(): FakeSolver {
    const solver = fakeSolver("capsolver", [], { mode: "puzzle" });
    solver.attempt = async () => {
      solver.calls += 1;
      const asks = [0.6, 0.7];
      return { outcome: "solved", solverId: "capsolver", costCents: Math.ceil(asks.reduce((sum, cents) => sum + cents, 0)) };
    };
    return solver;
  }

  it("writes one row with the summed cost of a puzzle try with two asks", async () => {
    const { chain, sink } = chainOver([twoAskPuzzle()]);
    await chain.run(challengeOf({ kind: "recaptcha-v2" }), contextOf(), always());
    expect(sink.rows).toHaveLength(1);
    expect(sink.rows[0]).toMatchObject({ solverId: "capsolver", mode: "puzzle", outcome: "solved", costCents: 2 });
  });

  it("counts a puzzle try once against cap 1, so the second captcha skips every paid entry", async () => {
    const capPuzzle = twoAskPuzzle();
    const capToken = fakeSolver("capsolver", [{ outcome: "solved" }]);
    const { chain, sink } = chainOver([capPuzzle, capToken]);
    const settings = settingsWith({ paidSolvesPerDay: 1 });
    expect(await chain.run(challengeOf({ kind: "recaptcha-v2" }), contextOf({ settings }), always())).toMatchObject({ outcome: "solved", mode: "puzzle" });
    const second = await chain.run(challengeOf({ kind: "recaptcha-v2", frameId: "frame-2" }), contextOf({ settings }), always());
    expect(second).toMatchObject({ outcome: "skipped", errorCode: "daily-cap", attempts: 0 });
    expect([capPuzzle.calls, capToken.calls]).toEqual([1, 0]);
    expect(sink.rows.slice(1).map((row) => [row.solverId, row.mode, row.errorCode])).toEqual([
      ["capsolver", "puzzle", "daily-cap"],
      ["capsolver", "token", "daily-cap"],
    ]);
  });
});
