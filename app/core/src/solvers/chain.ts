// The solver chain of captcha-solvers spec 2.5 (D3, D10): walk the chain
// entries in the operator's order (puzzle mode spec D1), skip one that is off,
// lacks the kind, a key or quota, give each usable one its tries within the
// captcha total, and record every try with its mode in solver_events (D8). A
// provider error code picks the next step; the links keep the marks of 2.5
// themselves and answer them in usable().

import {
  solverEntryKey,
  type SolveCaptchaResult,
  type SolverEntryRef,
  type SolverEventInput,
  type SolverOutcome,
  type SolverSettings,
} from "@antidetect/contracts";
import { providerNextStep, RATE_LIMIT_PAUSE_MS } from "./providers/providerErrors.ts";
import type { Challenge, SolveAttempt, Solver, SolverContext, SolverEventsSink, SolverSkipReason } from "./types.ts";

export const SOLVER_ERROR_CODE = "solver_error";
export const STOPPED_ERROR_CODE = "stopped";

// A paid try that a stop ended after it spent money: the chain records its
// cost as a failed try, then rethrows the stop reason.
export class StoppedTryError extends Error {
  constructor(
    readonly costCents: number,
    readonly reason: unknown,
  ) {
    super(`a paid try stopped after ${costCents} cents`);
    this.name = "StoppedTryError";
  }
}

export interface ChainDeps {
  solvers: readonly Solver[];
  events: SolverEventsSink;
  // Paid tries since local midnight, for the daily cap.
  paidTriesToday(): number;
}

export interface ChainHooks {
  // Runs one solver try; the watcher passes the tab input lane (D9).
  lane<T>(task: () => Promise<T>): Promise<T>;
  // True while the challenge is still on the page.
  stillThere(): Promise<boolean>;
}

export interface SolverChain {
  run(challenge: Challenge, ctx: SolverContext, hooks: ChainHooks): Promise<SolveCaptchaResult>;
  // The usable entries of a challenge in chain order, with no try.
  coverage(challenge: Challenge, ctx: SolverContext): Promise<SolverEntryRef[]>;
  // Records one row with no try, such as a skipped or gone challenge.
  note(challenge: Challenge, ctx: SolverContext, outcome: SolverOutcome, errorCode: string | null, entry?: SolverEntryRef | null, attempt?: number): SolveCaptchaResult;
}

// The setting gates that hold for every caller: excluded hosts and kinds that are off.
export function gateChallenge(challenge: Challenge, settings: SolverSettings): "excluded" | "kind-off" | null {
  const host = challenge.host.toLowerCase();
  if (settings.excludedHosts.some((entry) => host === entry || host.endsWith(`.${entry}`))) return "excluded";
  return settings.kinds[challenge.kind] ? null : "kind-off";
}

// A tab holds one challenge per kind and frame (2.3 step 4).
export function challengeKey(challenge: Pick<Challenge, "kind" | "frameId">): string {
  return `${challenge.kind}|${challenge.frameId ?? "top"}`;
}

type NextStep = "retry" | "pause" | "next-solver";

// Codes that no further try of the same entry can fix (puzzle mode spec 2.7, A2).
const NEXT_SOLVER_CODES = new Set(["google_blocked", "unsupported_prompt", "image_grid"]);

function result(outcome: SolverOutcome, challenge: Challenge, entry: SolverEntryRef | null, attempts: number, errorCode: string | null): SolveCaptchaResult {
  return { outcome, kind: challenge.kind, solverId: entry?.id ?? null, mode: entry?.mode ?? null, attempts, errorCode };
}

function refOf(solver: Solver): SolverEntryRef {
  return { id: solver.id, mode: solver.mode };
}

export function createSolverChain(deps: ChainDeps): SolverChain {
  const byEntry = new Map(deps.solvers.map((solver) => [solverEntryKey(solver), solver]));

  function ordered(settings: SolverSettings): Array<{ solver: Solver; enabled: boolean }> {
    return settings.chain.flatMap((entry) => {
      const solver = byEntry.get(solverEntryKey(entry));
      return solver ? [{ solver, enabled: entry.enabled }] : [];
    });
  }

  function capReached(settings: SolverSettings): boolean {
    const cap = settings.paidSolvesPerDay;
    return cap !== null && deps.paidTriesToday() >= cap;
  }

  async function skipReason(solver: Solver, enabled: boolean, challenge: Challenge, ctx: SolverContext): Promise<SolverSkipReason | null> {
    if (!enabled) return "off";
    if (!solver.kinds.includes(challenge.kind)) return "kind";
    if (solver.paid && capReached(ctx.settings)) return "daily-cap";
    const usable = await solver.usable(challenge, ctx);
    return usable === true ? null : usable;
  }

  type Row = Pick<SolverEventInput, "attempt" | "outcome" | "errorCode" | "durationMs" | "costCents">;

  function record(challenge: Challenge, ctx: SolverContext, entry: SolverEntryRef | null, row: Row): void {
    const at = ctx.clock.now().toISOString();
    deps.events.record({ profileId: ctx.profileId, tabId: ctx.tabId, at, host: challenge.host, kind: challenge.kind, solverId: entry?.id ?? null, mode: entry?.mode ?? null, ...row });
  }

  function note(challenge: Challenge, ctx: SolverContext, outcome: SolverOutcome, errorCode: string | null, entry: SolverEntryRef | null = null, attempt = 0): SolveCaptchaResult {
    const ref = entry === null ? null : { id: entry.id, mode: entry.mode };
    record(challenge, ctx, ref, { attempt, outcome, errorCode, durationMs: 0, costCents: 0 });
    return result(outcome, challenge, ref, attempt, errorCode);
  }

  async function tryOnce(solver: Solver, challenge: Challenge, ctx: SolverContext, hooks: ChainHooks, attempt: number): Promise<SolveAttempt> {
    const started = ctx.clock.now().getTime();
    let outcome: SolveAttempt;
    try {
      outcome = await hooks.lane(() => solver.attempt(challenge, ctx));
    } catch (error) {
      if (error instanceof StoppedTryError) {
        const durationMs = ctx.clock.now().getTime() - started;
        record(challenge, ctx, refOf(solver), { attempt, outcome: "failed", errorCode: STOPPED_ERROR_CODE, durationMs, costCents: error.costCents });
        throw error.reason;
      }
      if (ctx.signal.aborted) throw error;
      ctx.log.warn(`solver ${solver.id} try ${attempt} on ${challenge.host} (${challenge.kind}) threw: ${error instanceof Error ? error.message : String(error)}`);
      outcome = { outcome: "failed", errorCode: SOLVER_ERROR_CODE, solverId: solver.id };
    }
    record(challenge, ctx, refOf(solver), {
      attempt,
      outcome: outcome.outcome,
      errorCode: outcome.errorCode ?? null,
      durationMs: ctx.clock.now().getTime() - started,
      costCents: outcome.costCents ?? 0,
    });
    return outcome;
  }

  // The provider error table of 2.5, and the puzzle codes of puzzle mode spec 2.7.
  function nextStep(errorCode: string | undefined): NextStep {
    if (errorCode === undefined) return "retry";
    if (NEXT_SOLVER_CODES.has(errorCode)) return "next-solver";
    const step = providerNextStep(errorCode);
    if (step === "unavailable" || step === "task-refused") return "next-solver";
    return step === "rate-limit" ? "pause" : "retry";
  }

  async function run(challenge: Challenge, ctx: SolverContext, hooks: ChainHooks): Promise<SolveCaptchaResult> {
    const { settings } = ctx;
    const gate = gateChallenge(challenge, settings);
    if (gate !== null) return note(challenge, ctx, "skipped", gate);
    const reasons = new Set<SolverSkipReason>();
    let total = 0;
    let last: { entry: SolverEntryRef; errorCode: string | null } | null = null;
    for (const { solver, enabled } of ordered(settings)) {
      if (total >= settings.attemptsPerCaptcha) break;
      const reason = await skipReason(solver, enabled, challenge, ctx);
      if (reason !== null) {
        reasons.add(reason);
        if (reason === "daily-cap") note(challenge, ctx, "skipped", "daily-cap", solver);
        continue;
      }
      for (let tries = 0; tries < settings.attemptsPerSolver && total < settings.attemptsPerCaptcha; ) {
        if (tries > 0) {
          const again = await skipReason(solver, enabled, challenge, ctx);
          if (again !== null) {
            reasons.add(again);
            if (again === "daily-cap") note(challenge, ctx, "skipped", "daily-cap", solver);
            break;
          }
        }
        tries += 1;
        total += 1;
        const attempt = await tryOnce(solver, challenge, ctx, hooks, total);
        if (attempt.outcome === "solved") return result("solved", challenge, refOf(solver), total, null);
        last = { entry: refOf(solver), errorCode: attempt.errorCode ?? null };
        const step = nextStep(attempt.errorCode);
        if (total >= settings.attemptsPerCaptcha) break;
        const waitMs = settings.waitBetweenAttemptsSeconds * 1000;
        await ctx.clock.sleep(step === "pause" ? Math.max(waitMs, RATE_LIMIT_PAUSE_MS) : waitMs, ctx.signal);
        if (!(await hooks.stillThere())) return note(challenge, ctx, "gone", null, solver, total);
        if (step === "next-solver") break;
      }
    }
    if (last !== null) return result("failed", challenge, last.entry, total, last.errorCode);
    if (reasons.has("daily-cap")) return result("skipped", challenge, null, 0, "daily-cap");
    const why = [...reasons].filter((reason) => reason !== "off" && reason !== "kind");
    return note(challenge, ctx, "no-solver", why.length > 0 ? why.join(",") : null);
  }

  async function coverage(challenge: Challenge, ctx: SolverContext): Promise<SolverEntryRef[]> {
    if (gateChallenge(challenge, ctx.settings) !== null) return [];
    const entries: SolverEntryRef[] = [];
    for (const { solver, enabled } of ordered(ctx.settings)) {
      if ((await skipReason(solver, enabled, challenge, ctx)) === null) entries.push(refOf(solver));
    }
    return entries;
  }

  return { run, coverage, note };
}
