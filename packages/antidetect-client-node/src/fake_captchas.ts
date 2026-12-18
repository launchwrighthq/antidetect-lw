// The captcha tools of a fake page (captcha-solvers spec 2.11). addCaptcha puts a challenge on the
// tab's page. captcha_state lists the challenges. solve_captcha takes the first one: with no entry
// in covering it answers no-solver, else the first entry solves it in one attempt and the
// challenge leaves the page. With no challenge it answers gone. answer(tool, result) overrides
// either tool, for a failed run or a provider error code.

import type { Handler } from "./fake_answers.ts";
import type { CaptchaStateEntry, SolveCaptchaResult, SolverEntryRef, SolverId, SolverKind, SolverOutcome } from "./types/results.ts";

// The solvers whose only chain entry is puzzle (captcha puzzle mode spec 2.2).
const PUZZLE_ONLY: readonly SolverId[] = ["builtin", "claude-vision", "openai-vision"];

/** The covering of a scripted captcha: the given entries, else one entry per id in its default mode. */
export function scriptedCovering(coveredBy: readonly SolverId[], covering?: readonly SolverEntryRef[]): SolverEntryRef[] {
  if (covering !== undefined) return covering.map(({ id, mode }) => ({ id, mode }));
  return coveredBy.map((id) => ({ id, mode: PUZZLE_ONLY.includes(id) ? "puzzle" : "token" }));
}

/** The ids of the entries, each once, in order. */
export function coveredIds(covering: readonly SolverEntryRef[]): SolverId[] {
  return [...new Set(covering.map((entry) => entry.id))];
}

export class FakeCaptchas {
  readonly challenges: CaptchaStateEntry[] = [];

  tools(): Record<string, Handler> {
    return {
      captcha_state: () => ({
        challenges: this.challenges.map((challenge) => ({
          ...challenge,
          coveredBy: [...challenge.coveredBy],
          covering: challenge.covering.map((entry) => ({ ...entry })),
        })),
      }),
      solve_captcha: () => this.#solve(),
    };
  }

  #solve(): SolveCaptchaResult {
    const challenge = this.challenges[0];
    if (challenge === undefined) return result("gone", null, null, 0);
    const solver = challenge.covering[0];
    if (solver === undefined) return result("no-solver", challenge.kind, null, 0);
    this.challenges.shift();
    return result("solved", challenge.kind, solver, 1);
  }
}

function result(outcome: SolverOutcome, kind: SolverKind | null, entry: SolverEntryRef | null, attempts: number): SolveCaptchaResult {
  return { outcome, kind, solverId: entry?.id ?? null, mode: entry?.mode ?? null, attempts, errorCode: null };
}
