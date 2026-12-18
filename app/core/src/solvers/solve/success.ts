// The success check after a provider answer (2.8). Each window of 10 s starts
// when the check starts, right after delivery. The delivery code records the
// page mark and the captcha image source before it acts, so a navigation or a
// new image that comes before the check still counts.

import type { Challenge, SolverContext } from "../types.ts";
import { SOLVE_ERRORS, SolveStepError } from "./errors.ts";
import { pollUntil } from "./humanSteps.ts";
import { frameVisible, hostFrameId, imageGridVisible, leftChallenge, listFrames, navigatedSince, readFlag, readLoadState, type PageMark } from "./pageReads.ts";
import { imageFormScript, RECAPTCHA_CHECKED_SCRIPT, RECAPTCHA_FILLED_SCRIPT, TURNSTILE_ERROR_SCRIPT, TURNSTILE_FILLED_SCRIPT, type ImageForm } from "./readScripts.ts";

export const SUCCESS_WINDOW_MS = 10_000;
export const SUCCESS_POLL_MS = 500;
// A Turnstile token passes only when no error shows for this long after delivery.
export const TURNSTILE_SETTLE_MS = 2_000;
export const RECAPTCHA_SETTLE_MS = 2_000;

const pageMarks = new WeakMap<Challenge, PageMark>();
const imageSources = new WeakMap<Challenge, string>();

export function rememberPageMark(challenge: Challenge, mark: PageMark): void {
  pageMarks.set(challenge, mark);
}

export function rememberImageSource(challenge: Challenge, src: string): void {
  imageSources.set(challenge, src);
}

async function markOf(challenge: Challenge, ctx: SolverContext): Promise<PageMark> {
  const known = pageMarks.get(challenge);
  if (known !== undefined) return known;
  const { navigationCount, url } = await readLoadState(ctx);
  return { navigationCount, url };
}

async function navigated(ctx: SolverContext, mark: PageMark): Promise<boolean> {
  return navigatedSince(mark, await readLoadState(ctx));
}

// A pass, a fail, or undefined to read again.
type Verdict = boolean | undefined;

function poll(ctx: SolverContext, read: () => Promise<Verdict>): Promise<boolean> {
  return pollUntil(ctx, SUCCESS_WINDOW_MS, SUCCESS_POLL_MS, read).then((verdict) => verdict ?? false);
}

function checkTurnstile(challenge: Challenge, ctx: SolverContext, mark: PageMark): Promise<boolean> {
  const start = ctx.clock.now().getTime();
  return poll(ctx, async () => {
    if (await navigated(ctx, mark)) return true;
    const frames = await listFrames(ctx);
    if (challenge.frameId !== undefined && (await readFlag(ctx, "turnstile error", TURNSTILE_ERROR_SCRIPT, challenge.frameId))) return false;
    if (ctx.clock.now().getTime() - start < TURNSTILE_SETTLE_MS) return undefined;
    return (await readFlag(ctx, "turnstile response", TURNSTILE_FILLED_SCRIPT, hostFrameId(frames, challenge.frameId))) || undefined;
  });
}

// A delivered token never ticks the anchor checkbox: on Google's demo page a good
// CapSolver token failed the anchor check. The token passes when
// it stays in the response field with no image grid for the settle time.
function checkRecaptcha(challenge: Challenge, ctx: SolverContext, mark: PageMark): Promise<boolean> {
  const start = ctx.clock.now().getTime();
  return poll(ctx, async () => {
    if (await navigated(ctx, mark)) return true;
    if (challenge.frameId === undefined) return undefined;
    if (await readFlag(ctx, "recaptcha anchor", RECAPTCHA_CHECKED_SCRIPT, challenge.frameId)) return true;
    const frames = await listFrames(ctx);
    if (imageGridVisible(frames)) return undefined;
    if (ctx.clock.now().getTime() - start < RECAPTCHA_SETTLE_MS) return undefined;
    return (await readFlag(ctx, "recaptcha response", RECAPTCHA_FILLED_SCRIPT, hostFrameId(frames, challenge.frameId))) || undefined;
  });
}

function checkChallengePage(challenge: Challenge, ctx: SolverContext): Promise<boolean> {
  return poll(ctx, async () => ((await leftChallenge(ctx, challenge)) ? true : undefined));
}

function checkArkose(challenge: Challenge, ctx: SolverContext, mark: PageMark): Promise<boolean> {
  return poll(ctx, async () => {
    if (await navigated(ctx, mark)) return true;
    return frameVisible(await listFrames(ctx), challenge.frameId) ? undefined : true;
  });
}

// The image form at the challenge box, or null when no image sits there.
export async function readImageForm(challenge: Challenge, ctx: SolverContext): Promise<ImageForm | null> {
  if (challenge.box === undefined) throw new SolveStepError(SOLVE_ERRORS.imageUnreadable, `the ${challenge.kind} challenge on ${challenge.host} has no image box`);
  const result = await ctx.automation.evaluate(imageFormScript(challenge.box), "isolated", { tab: ctx.tabId });
  if (!result.ok) throw new Error(`the image form read on tab ${ctx.tabId} failed: ${result.error ?? "unknown error"}`);
  return (result.json ?? null) as ImageForm | null;
}

// A navigation or a gone image passes; a new image is a wrong answer.
function checkImage(challenge: Challenge, ctx: SolverContext, mark: PageMark): Promise<boolean> {
  let before = imageSources.get(challenge);
  return poll(ctx, async () => {
    if (await navigated(ctx, mark)) return true;
    const form = await readImageForm(challenge, ctx);
    if (form === null) return true;
    before ??= form.src;
    return form.src !== before ? false : undefined;
  });
}

export async function checkSuccess(challenge: Challenge, ctx: SolverContext): Promise<boolean> {
  const mark = await markOf(challenge, ctx);
  switch (challenge.kind) {
    case "turnstile":
      return checkTurnstile(challenge, ctx, mark);
    case "recaptcha-v2":
      return checkRecaptcha(challenge, ctx, mark);
    case "cloudflare-challenge":
      return checkChallengePage(challenge, ctx);
    case "arkose":
      return checkArkose(challenge, ctx, mark);
    case "image-text":
      return checkImage(challenge, ctx, mark);
    default:
      throw new SolveStepError(SOLVE_ERRORS.kindNotDeliverable, `no success check for the ${challenge.kind} kind`);
  }
}
