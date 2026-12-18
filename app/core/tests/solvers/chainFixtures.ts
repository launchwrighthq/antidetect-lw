// Fakes of the chain, runs, service and watcher tests: a scripted solver, an
// in-memory event sink, a clock whose sleeps pass at once, and a context.

import {
  defaultSolverSettings,
  legacyEntryMode,
  type SolverEntryMode,
  type SolverEventInput,
  type SolverId,
  type SolverKind,
  type SolverSettings,
} from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import type { WarmupClock } from "../../src/warmup/clock.ts";
import type { Challenge, SolveAttempt, Solver, SolverContext, SolverEventsSink, SolverSkipReason } from "../../src/solvers/types.ts";

export const START = new Date("2026-12-02T10:00:00.000Z");

export interface InstantClock extends WarmupClock {
  sleeps: number[];
}

// Every sleep moves the time forward and resolves at once.
export function instantClock(start: Date = START): InstantClock {
  let nowMs = start.getTime();
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => new Date(nowMs),
    async sleep(ms, signal) {
      signal?.throwIfAborted();
      sleeps.push(ms);
      nowMs += Math.max(0, ms);
    },
  };
}

export type Scripted = Partial<Pick<SolveAttempt, "outcome" | "errorCode" | "costCents">> | Error;

export interface FakeSolver extends Solver {
  calls: number;
  usableAnswer: true | SolverSkipReason;
}

// Answers its tries from script in order; the last entry repeats. The mode
// defaults to puzzle for Built-in and the vision ids, else token.
export function fakeSolver(id: SolverId, script: Scripted[], options: { paid?: boolean; kinds?: SolverKind[]; mode?: SolverEntryMode } = {}): FakeSolver {
  const solver: FakeSolver = {
    id,
    mode: options.mode ?? legacyEntryMode(id),
    paid: options.paid ?? id !== "builtin",
    kinds: options.kinds ?? ["turnstile", "recaptcha-v2"],
    calls: 0,
    usableAnswer: true,
    usable: async () => solver.usableAnswer,
    async attempt() {
      const step = script[Math.min(solver.calls, script.length - 1)] ?? {};
      solver.calls += 1;
      if (step instanceof Error) throw step;
      return { outcome: step.outcome ?? "failed", solverId: id, ...(step.errorCode ? { errorCode: step.errorCode } : {}), ...(step.costCents ? { costCents: step.costCents } : {}) };
    },
  };
  return solver;
}

export class MemorySink implements SolverEventsSink {
  readonly rows: SolverEventInput[] = [];

  record(event: SolverEventInput): void {
    this.rows.push(event);
  }
}

export function challengeOf(overrides: Partial<Challenge> = {}): Challenge {
  return {
    kind: "turnstile",
    tabId: "tab-1",
    frameId: "frame-1",
    host: "shop.example",
    pageUrl: "https://shop.example/login?step=1",
    siteKey: "1x00000000000000000000AA",
    options: {},
    ...overrides,
  };
}

export function settingsWith(patch: Partial<SolverSettings> = {}): SolverSettings {
  return { ...defaultSolverSettings(), ...patch };
}

export function contextOf(overrides: Partial<SolverContext> = {}): SolverContext {
  return {
    automation: {} as AutomationClient,
    tabId: "tab-1",
    profileId: "p1",
    signal: new AbortController().signal,
    clock: instantClock(),
    random: () => 0.5,
    proxy: undefined,
    userAgent: "Mozilla/5.0 test",
    settings: settingsWith(),
    log: { info: () => undefined, warn: () => undefined },
    ...overrides,
  };
}
