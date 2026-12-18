// One chain run per tab at a time (captcha-solvers spec 2.3, 2.5): the setting
// gates, the page pause after a failed captcha (D14), the delay before solving
// (D13), the check that the challenge is still there, and the chain on the tab
// input lane (D9). A second caller on a busy tab joins the run in flight.
// The engine sessions are children of this process, so the maps are process-local.

import type { SolveCaptchaResult, TabId } from "@antidetect/contracts";
import { challengeKey, gateChallenge, type SolverChain } from "./chain.ts";
import type { Challenge, DetectFn, SolverContext } from "./types.ts";

export interface RunPolicy {
  // Wait the random delay of the settings before the first action.
  delay: boolean;
  // Skip a page in its pause after a failed captcha.
  respectPause: boolean;
}

export interface SolverRunsDeps {
  chain: SolverChain;
  detect: DetectFn;
  lane<T>(profileId: string, tabId: TabId, task: () => Promise<T>): Promise<T>;
}

export interface SolverRuns {
  // The run in flight on the tab, if any.
  inFlight(profileId: string, tabId: TabId): Promise<SolveCaptchaResult> | undefined;
  // Runs task as the tab's run; the caller checks inFlight first.
  claim(profileId: string, tabId: TabId, task: () => Promise<SolveCaptchaResult>): Promise<SolveCaptchaResult>;
  // The gates, the pause, the delay and the chain for one challenge.
  solve(ctx: SolverContext, challenge: Challenge, policy: RunPolicy): Promise<SolveCaptchaResult>;
  stillThere(ctx: SolverContext, challenge: Challenge): Promise<boolean>;
}

function tabKey(profileId: string, tabId: TabId): string {
  return JSON.stringify([profileId, tabId]);
}

// The pause holds for the page: origin and path, with no query, since a
// Cloudflare challenge URL changes its query on every load.
function pageKey(profileId: string, challenge: Challenge): string {
  let page = challenge.host;
  if (URL.canParse(challenge.pageUrl)) {
    const url = new URL(challenge.pageUrl);
    page = `${url.origin}${url.pathname}`;
  }
  return JSON.stringify([profileId, page]);
}

export function createSolverRuns(deps: SolverRunsDeps): SolverRuns {
  const running = new Map<string, Promise<SolveCaptchaResult>>();
  const pausedUntil = new Map<string, number>();

  function claim(profileId: string, tabId: TabId, task: () => Promise<SolveCaptchaResult>): Promise<SolveCaptchaResult> {
    const key = tabKey(profileId, tabId);
    const run = task();
    running.set(key, run);
    const release = (): void => {
      if (running.get(key) === run) running.delete(key);
    };
    run.then(release, release);
    return run;
  }

  async function stillThere(ctx: SolverContext, challenge: Challenge): Promise<boolean> {
    const key = challengeKey(challenge);
    const now = await deps.detect({ automation: ctx.automation, tabId: ctx.tabId, signal: ctx.signal });
    return now.some((found) => challengeKey(found) === key);
  }

  function paused(key: string, nowMs: number): boolean {
    const until = pausedUntil.get(key);
    if (until === undefined) return false;
    if (until > nowMs) return true;
    pausedUntil.delete(key);
    return false;
  }

  async function solve(ctx: SolverContext, challenge: Challenge, policy: RunPolicy): Promise<SolveCaptchaResult> {
    const { settings, clock } = ctx;
    const gate = gateChallenge(challenge, settings);
    if (gate !== null) return deps.chain.note(challenge, ctx, "skipped", gate);
    const page = pageKey(ctx.profileId, challenge);
    if (policy.respectPause && paused(page, clock.now().getTime())) return deps.chain.note(challenge, ctx, "skipped", "paused");
    if (policy.delay) {
      const spread = settings.delayMaxSeconds - settings.delayMinSeconds;
      await clock.sleep((settings.delayMinSeconds + spread * ctx.random()) * 1000, ctx.signal);
      if (!(await stillThere(ctx, challenge))) return deps.chain.note(challenge, ctx, "gone", null);
    }
    const result = await deps.chain.run(challenge, ctx, {
      lane: (task) => deps.lane(ctx.profileId, ctx.tabId, task),
      stillThere: () => stillThere(ctx, challenge),
    });
    if (result.outcome === "failed") pausedUntil.set(page, clock.now().getTime() + settings.retryPauseMinutes * 60_000);
    return result;
  }

  return {
    inFlight: (profileId, tabId) => running.get(tabKey(profileId, tabId)),
    claim,
    solve,
    stillThere,
  };
}
