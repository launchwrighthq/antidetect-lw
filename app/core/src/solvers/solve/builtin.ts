// The built-in solver (2.6, D4). It needs no key and costs nothing. It waits
// for a Turnstile widget to pass alone, else clicks its checkbox once with
// in-engine human input. It clicks a reCAPTCHA v2 checkbox once, and an image
// grid after that click is a failure, so the chain moves on.

import type { Box, FrameInfo, SolverKind } from "@antidetect/contracts";
import { EngineCallError } from "@antidetect/engine-host";
import type { Challenge, SolveAttempt, Solver, SolverContext } from "../types.ts";
import { bringIntoView, clearClickPoint } from "./clickTarget.ts";
import { SOLVE_ERRORS, type SolveErrorCode } from "./errors.ts";
import { checkboxPoint, humanClick, pollUntil, type Point } from "./humanSteps.ts";
import {
  cfClearance,
  hostFrameId,
  imageGridVisible,
  leftChallenge,
  listFrames,
  navigatedSince,
  readFlag,
  readLoadState,
} from "./pageReads.ts";
import { RECAPTCHA_CHECKED_SCRIPT, RECAPTCHA_FILLED_SCRIPT, TURNSTILE_FILLED_SCRIPT } from "./readScripts.ts";
import { frameShown } from "../../warmup/pageChecks.ts";

export const BUILTIN_KINDS: readonly SolverKind[] = ["turnstile", "cloudflare-challenge", "recaptcha-v2"];

export const BUILTIN_TIMING = {
  turnstileSettleMs: 8_000,
  turnstileCheckMs: 20_000,
  recaptchaCheckMs: 10_000,
  pollMs: 500,
} as const;

// The checkbox inset from the widget frame's left edge, and the random offset, in CSS px.
export const TURNSTILE_INSET_PX = 28;
export const RECAPTCHA_INSET_PX = 27;
export const CLICK_JITTER_PX = 4;

const TURNSTILE_HOST = "challenges.cloudflare.com";

type Passed = () => Promise<boolean>;

function visibleBox(frames: readonly FrameInfo[], frameId: string): Box | undefined {
  const frame = frames.find((candidate) => candidate.frameId === frameId);
  return frame !== undefined && frameShown(frame, frames) ? frame.box : undefined;
}

// The widget frame box from listFrames; for a challenge with no frame id, the
// Turnstile frame of the challenge page, or the detector's box.
function widgetBox(challenge: Challenge, frames: readonly FrameInfo[]): Box | undefined {
  if (challenge.frameId !== undefined) return visibleBox(frames, challenge.frameId);
  if (challenge.kind === "cloudflare-challenge") {
    const widget = frames.find((frame) => frameShown(frame, frames) && frame.box !== undefined && URL.parse(frame.url)?.hostname === TURNSTILE_HOST);
    return widget?.box;
  }
  return challenge.box;
}

// A widget passes with a filled response field or a navigation of the page.
async function turnstilePassed(challenge: Challenge, ctx: SolverContext): Promise<Passed> {
  const mark = await readLoadState(ctx);
  const fieldFrame = hostFrameId(await listFrames(ctx), challenge.frameId);
  return async () => navigatedSince(mark, await readLoadState(ctx)) || readFlag(ctx, "turnstile response", TURNSTILE_FILLED_SCRIPT, fieldFrame);
}

// A challenge page passes when it leaves the challenge or gets a new cf_clearance.
async function challengePagePassed(challenge: Challenge, ctx: SolverContext): Promise<Passed> {
  const before = await cfClearance(ctx, challenge.pageUrl);
  return async () => {
    const now = await cfClearance(ctx, challenge.pageUrl);
    if (now !== undefined && now !== before) return true;
    return leftChallenge(ctx, challenge);
  };
}

function waitFor(ctx: SolverContext, timeoutMs: number, passed: Passed): Promise<boolean> {
  return pollUntil(ctx, timeoutMs, BUILTIN_TIMING.pollMs, async () => ((await passed()) ? true : undefined)).then((done) => done === true);
}

// The checkbox point in view with nothing over it, or the error code of the try.
async function readyClick(challenge: Challenge, ctx: SolverContext, insetPx: number): Promise<Point | SolveErrorCode> {
  const shown = await bringIntoView(ctx, async () => widgetBox(challenge, await listFrames(ctx)));
  if (shown === undefined) return SOLVE_ERRORS.widgetNotFound;
  const point = checkboxPoint(shown, insetPx, CLICK_JITTER_PX, ctx.random);
  return (await clearClickPoint(ctx, point, shown)) ?? point;
}

async function solveTurnstile(challenge: Challenge, ctx: SolverContext): Promise<string | undefined> {
  const passed = challenge.kind === "cloudflare-challenge" ? await challengePagePassed(challenge, ctx) : await turnstilePassed(challenge, ctx);
  if (await waitFor(ctx, BUILTIN_TIMING.turnstileSettleMs, passed)) return undefined;
  const box = widgetBox(challenge, await listFrames(ctx));
  if (box === undefined) {
    // A challenge page with no widget runs its script alone, so it gets the check time with no click.
    if (challenge.kind === "cloudflare-challenge" && (await waitFor(ctx, BUILTIN_TIMING.turnstileCheckMs, passed))) return undefined;
    return SOLVE_ERRORS.widgetNotFound;
  }
  const target = await readyClick(challenge, ctx, TURNSTILE_INSET_PX);
  if (typeof target === "string") return target;
  await humanClick(ctx, target);
  return (await waitFor(ctx, BUILTIN_TIMING.turnstileCheckMs, passed)) ? undefined : SOLVE_ERRORS.checkFailed;
}

async function solveRecaptcha(challenge: Challenge, ctx: SolverContext): Promise<string | undefined> {
  const frames = await listFrames(ctx);
  const box = widgetBox(challenge, frames);
  if (box === undefined) return SOLVE_ERRORS.widgetNotFound;
  const fieldFrame = hostFrameId(frames, challenge.frameId);
  const target = await readyClick(challenge, ctx, RECAPTCHA_INSET_PX);
  if (typeof target === "string") return target;
  await humanClick(ctx, target);
  const verdict = await pollUntil(ctx, BUILTIN_TIMING.recaptchaCheckMs, BUILTIN_TIMING.pollMs, async () => {
    if (imageGridVisible(await listFrames(ctx))) return "grid";
    if (challenge.frameId !== undefined && (await readFlag(ctx, "recaptcha anchor", RECAPTCHA_CHECKED_SCRIPT, challenge.frameId))) return "passed";
    return (await readFlag(ctx, "recaptcha response", RECAPTCHA_FILLED_SCRIPT, fieldFrame)) ? "passed" : undefined;
  });
  if (verdict === "passed") return undefined;
  return verdict === "grid" ? SOLVE_ERRORS.imageGrid : SOLVE_ERRORS.checkFailed;
}

function result(errorCode: string | undefined): SolveAttempt {
  if (errorCode === undefined) return { outcome: "solved", solverId: "builtin", costCents: 0 };
  return { outcome: "failed", errorCode, solverId: "builtin", costCents: 0 };
}

export function createBuiltinSolver(): Solver {
  return {
    id: "builtin",
    mode: "puzzle",
    paid: false,
    kinds: [...BUILTIN_KINDS],
    async usable(challenge) {
      if (!BUILTIN_KINDS.includes(challenge.kind)) return "kind";
      // The built-in solver clicks a checkbox, and an invisible reCAPTCHA has none.
      return challenge.kind === "recaptcha-v2" && challenge.options.invisible === true ? "kind" : true;
    },
    // An engine refusal, such as a widget scrolled out of the viewport, is a
    // failed try with the engine code. Any other error goes up.
    async attempt(challenge, ctx) {
      if (!BUILTIN_KINDS.includes(challenge.kind)) throw new Error(`the built-in solver cannot take the ${challenge.kind} kind`);
      try {
        return result(challenge.kind === "recaptcha-v2" ? await solveRecaptcha(challenge, ctx) : await solveTurnstile(challenge, ctx));
      } catch (error) {
        if (!(error instanceof EngineCallError)) throw error;
        ctx.log.warn(`the built-in solver failed on ${challenge.host} with ${error.code}: ${error.message}`);
        return result(error.code);
      }
    },
  };
}
