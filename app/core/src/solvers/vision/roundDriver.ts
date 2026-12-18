// The round driver of a vision solver on an hCaptcha challenge (vision captcha
// solver spec 2.4, D3, D4): open the challenge, then per round settle, take two
// screenshots, ask the model, act with human input, submit and read the result.
// Every wait runs on ctx.clock and every jitter on ctx.random. The round loop,
// the shot, the bounded ask, the input and the verdict are exported for the
// coordinate round of puzzle/hcaptchaPoints.ts (captcha puzzle mode spec 2.6).

import type { Box, FrameInfo } from "@antidetect/contracts";
import { SOLVE_ERRORS } from "../solve/errors.ts";
import { checkboxPoint, humanClick, pollUntil, type Point } from "../solve/humanSteps.ts";
import { hostFrameId, listFrames, navigatedSince, readFlag, readLoadState, type PageMark } from "../solve/pageReads.ts";
import { askWithin } from "../puzzle/answerDeadline.ts";
import type { Challenge, SolverContext } from "../types.ts";
import { challengeFrame, HCAPTCHA_FILLED_SCRIPT, insideBox, shotMap, toPage, viewportOf, visibleBox, type ShotMap } from "./hcaptchaFrames.ts";
import { callCents, MODEL_CALL_TIMEOUT_MS, type VisionAnswer, type VisionModel, type VisionRequest, type VisionSolverId } from "./visionModel.ts";

export const VISION_TIMING = {
  checkboxWaitMs: 8_000,
  settleMs: 1_200,
  shotGapMs: 700,
  pauseMinMs: 300,
  pauseSpanMs: 400,
  verdictMs: 6_000,
  // A challenge frame still shown this long after the submit holds the next round.
  newRoundMs: 1_500,
  // An OAuth authorize page can clear the response field when it takes the
  // token and leave about 4 s after the frame closes.
  closedGraceMs: 8_000,
  pollMs: 500,
  maxRounds: 6,
} as const;

export const VISION_ERRORS = {
  badAnswer: "bad_answer",
  modelRefused: "model_refused",
  answerTimeout: "answer_timeout",
  tooManyRounds: "too_many_rounds",
  outOfViewport: "out_of_viewport",
  noChallengeFrame: "no_challenge_frame",
  checkFailed: SOLVE_ERRORS.checkFailed,
} as const;

// The checkbox of the hCaptcha widget sits about 30 px from the frame's left edge.
const CHECKBOX_INSET_PX = 30;
const CLICK_JITTER_PX = 4;
const PROMPT_LOG_CHARS = 160;

export interface RoundDeps {
  solverId: VisionSolverId;
  model: VisionModel;
  key: string;
}

/** The fractional cents of the model calls of one try. */
export interface CostTally {
  cents: number;
}

export type RoundOutcome = { step: "solved" } | { step: "next" } | { step: "failed"; code: string };
export type Step = { kind: "click"; at: Point } | { kind: "drag"; from: Point; to: Point };

/** One screenshot of the challenge frame and the map of its pixels to page points. */
export interface FrameShot {
  frame: FrameInfo & { box: Box };
  map: ShotMap;
  viewport: Box;
  picture: string;
  width: number;
  height: number;
}

interface Capture {
  map: ShotMap;
  viewport: Box;
  request: VisionRequest;
}

/** One round after the shared head: the frame shows, the field is empty and time is left. */
export type PlayRound = (round: number, deadlineMs: number) => Promise<RoundOutcome>;

type Outcome = RoundOutcome;
const SOLVED: Outcome = { step: "solved" };
const NEXT: Outcome = { step: "next" };
const CLOSED = "closed";
export const failedRound = (code: string): RoundOutcome => ({ step: "failed", code });
const failed = failedRound;
export const nowMs = (ctx: SolverContext): number => ctx.clock.now().getTime();

async function readState(challenge: Challenge, ctx: SolverContext): Promise<{ filled: boolean; frames: FrameInfo[]; frame: FrameInfo | undefined }> {
  const frames = await listFrames(ctx);
  const filled = await readFlag(ctx, "hcaptcha response", HCAPTCHA_FILLED_SCRIPT, hostFrameId(frames, challenge.frameId));
  return { filled, frames, frame: challengeFrame(frames, challenge.frameId) };
}

// Step 2 of 2.4: a visible checkbox with no challenge frame gets one click.
async function openChallenge(challenge: Challenge, ctx: SolverContext): Promise<Outcome> {
  const state = await readState(challenge, ctx);
  if (state.filled) return SOLVED;
  if (state.frame) return NEXT;
  const widget = state.frames.find((info) => info.frameId === challenge.frameId);
  if (challenge.options.invisible === true || !widget?.visible || widget.box === undefined) return failed(VISION_ERRORS.noChallengeFrame);
  await humanClick(ctx, checkboxPoint(widget.box, CHECKBOX_INSET_PX, CLICK_JITTER_PX, ctx.random));
  const opened = await pollUntil(ctx, VISION_TIMING.checkboxWaitMs, VISION_TIMING.pollMs, async () => {
    const after = await readState(challenge, ctx);
    if (after.filled) return SOLVED;
    return after.frame ? NEXT : undefined;
  });
  return opened ?? failed(VISION_ERRORS.checkFailed);
}

/** One screenshot of the challenge frame, or the error code that ends the round. */
export async function shootFrame(challenge: Challenge, ctx: SolverContext): Promise<FrameShot | string> {
  const frames = await listFrames(ctx);
  const frame = challengeFrame(frames, challenge.frameId);
  const viewport = viewportOf(frames);
  if (frame?.box === undefined || viewport === undefined) return VISION_ERRORS.checkFailed;
  const visible = visibleBox(frame.box, viewport);
  if (visible === undefined) return VISION_ERRORS.outOfViewport;
  const shot = await ctx.automation.screenshot({ frameId: frame.frameId, tab: ctx.tabId });
  const map = shotMap(visible, shot.width, shot.height);
  return { frame: { ...frame, box: frame.box }, map, viewport, picture: shot.dataBase64, width: shot.width, height: shot.height };
}

// The two shots of the challenge frame, or the error code that ends the round.
async function capture(challenge: Challenge, ctx: SolverContext): Promise<Capture | string> {
  const shotA = await shootFrame(challenge, ctx);
  if (typeof shotA === "string") return shotA;
  await ctx.clock.sleep(VISION_TIMING.shotGapMs, ctx.signal);
  const shotB = await ctx.automation.screenshot({ frameId: shotA.frame.frameId, tab: ctx.tabId });
  const request = { shotA: shotA.picture, shotB: shotB.dataBase64, width: shotA.width, height: shotA.height };
  return { map: shotA.map, viewport: shotA.viewport, request };
}

// The page steps of an answer, or the error code that refuses it. The answer
// checks run in image pixels, the viewport check in CSS pixels.
function planSteps(answer: VisionAnswer, shot: Capture): Step[] | string {
  const { width, height } = shot.request;
  const page = (point: Point): Point => toPage(shot.map, point);
  const steps: Step[] = [];
  for (const action of answer.skip ? [] : answer.actions) {
    if (!insideBox(action, width, height)) return VISION_ERRORS.badAnswer;
    if (action.type === "click") {
      steps.push({ kind: "click", at: page(action) });
      continue;
    }
    const to = action.toX === null || action.toY === null ? undefined : { x: action.toX, y: action.toY };
    if (to === undefined || !insideBox(to, width, height)) return VISION_ERRORS.badAnswer;
    steps.push({ kind: "drag", from: page(action), to: page(to) });
  }
  if (!insideBox(answer.submit, width, height)) return VISION_ERRORS.badAnswer;
  steps.push({ kind: "click", at: page(answer.submit) });
  const points = steps.flatMap((step) => (step.kind === "click" ? [step.at] : [step.from, step.to]));
  const inView = points.every((point) => insideBox(point, shot.viewport.width, shot.viewport.height));
  return inView ? steps : VISION_ERRORS.outOfViewport;
}

/** Each step with human input and a 300 to 700 ms pause between steps. */
export async function act(steps: readonly Step[], ctx: SolverContext): Promise<void> {
  for (const [index, step] of steps.entries()) {
    if (index > 0) await ctx.clock.sleep(VISION_TIMING.pauseMinMs + ctx.random() * VISION_TIMING.pauseSpanMs, ctx.signal);
    if (step.kind === "click") await humanClick(ctx, step.at);
    else await ctx.automation.dragBetween(step.from, step.to, "left", { tab: ctx.tabId });
  }
}

// A page that navigates after the submit took the token: an OAuth
// authorize page leaves at once, before a poll sees the response field filled.
export async function verdict(challenge: Challenge, ctx: SolverContext, mark: PageMark): Promise<Outcome> {
  const submittedMs = nowMs(ctx);
  const seen = await pollUntil(ctx, VISION_TIMING.verdictMs, VISION_TIMING.pollMs, async () => {
    if (navigatedSince(mark, await readLoadState(ctx))) return SOLVED;
    const state = await readState(challenge, ctx);
    if (state.filled) return SOLVED;
    if (!state.frame) return CLOSED;
    return nowMs(ctx) - submittedMs >= VISION_TIMING.newRoundMs ? NEXT : undefined;
  });
  if (seen === CLOSED) return afterClose(challenge, ctx, mark);
  return seen ?? NEXT;
}

// A closed frame with an empty field fails only when no navigation, token or
// new round follows within the grace.
async function afterClose(challenge: Challenge, ctx: SolverContext, mark: PageMark): Promise<Outcome> {
  const seen = await pollUntil(ctx, VISION_TIMING.closedGraceMs, VISION_TIMING.pollMs, async () => {
    if (navigatedSince(mark, await readLoadState(ctx))) return SOLVED;
    const state = await readState(challenge, ctx);
    if (state.filled) return SOLVED;
    return state.frame ? NEXT : undefined;
  });
  if (seen === undefined) ctx.log.warn(`hcaptcha on ${challenge.host}: the challenge closed with an empty field and the page stayed for ${VISION_TIMING.closedGraceMs} ms`);
  return seen ?? failed(VISION_ERRORS.checkFailed);
}

async function visionRound(round: number, challenge: Challenge, ctx: SolverContext, deps: RoundDeps, tally: CostTally, deadlineMs: number): Promise<Outcome> {
  const tag = `${deps.solverId}: ${challenge.host} round ${round}`;
  const shot = await capture(challenge, ctx);
  if (typeof shot === "string") return failed(shot);
  const askedMs = nowMs(ctx);
  const reply = await askWithin(ctx, deadlineMs, MODEL_CALL_TIMEOUT_MS, deps.solverId, (signal) => deps.model.ask(shot.request, deps.key, signal));
  if (reply === "timeout") return failed(VISION_ERRORS.answerTimeout);
  tally.cents += callCents(reply.usage, deps.model.price);
  if (reply.status !== "answer") {
    ctx.log.warn(`${tag}: the model ${reply.status === "refused" ? "refused" : "gave no answer of the schema"}`);
    return failed(reply.status === "refused" ? VISION_ERRORS.modelRefused : VISION_ERRORS.badAnswer);
  }
  const { answer } = reply;
  const prompt = JSON.stringify(answer.prompt.slice(0, PROMPT_LOG_CHARS));
  ctx.log.info(`${tag}: prompt ${prompt}, ${answer.skip ? "skip" : `${answer.actions.length} actions`}, model ${nowMs(ctx) - askedMs} ms`);
  const steps = planSteps(answer, shot);
  if (typeof steps === "string") {
    ctx.log.warn(`${tag}: the answer failed with ${steps}`);
    return failed(steps);
  }
  const mark = await readLoadState(ctx);
  await act(steps, ctx);
  return verdict(challenge, ctx, mark);
}

// The shared head of a round: settle, then end the try on a filled field, a
// closed frame or a spent answer timeout.
async function roundHead(challenge: Challenge, ctx: SolverContext, deadlineMs: number): Promise<Outcome | undefined> {
  await ctx.clock.sleep(VISION_TIMING.settleMs, ctx.signal);
  const state = await readState(challenge, ctx);
  if (state.filled) return SOLVED;
  if (!state.frame) return failed(VISION_ERRORS.checkFailed);
  return nowMs(ctx) >= deadlineMs ? failed(VISION_ERRORS.answerTimeout) : undefined;
}

/** Open the challenge and run up to 6 rounds: the error code of a failed try, or undefined when it solved. */
export async function driveHcaptchaRounds(challenge: Challenge, ctx: SolverContext, play: PlayRound): Promise<string | undefined> {
  const deadlineMs = nowMs(ctx) + ctx.settings.answerTimeoutSeconds * 1000;
  let outcome = await openChallenge(challenge, ctx);
  for (let round = 1; outcome.step === "next"; round += 1) {
    if (round > VISION_TIMING.maxRounds) return VISION_ERRORS.tooManyRounds;
    outcome = (await roundHead(challenge, ctx, deadlineMs)) ?? (await play(round, deadlineMs));
  }
  return outcome.step === "failed" ? outcome.code : undefined;
}

/** One try: the error code of a failed try, or undefined when it solved. */
export function driveHcaptcha(challenge: Challenge, ctx: SolverContext, deps: RoundDeps, tally: CostTally): Promise<string | undefined> {
  return driveHcaptchaRounds(challenge, ctx, (round, deadlineMs) => visionRound(round, challenge, ctx, deps, tally, deadlineMs));
}
