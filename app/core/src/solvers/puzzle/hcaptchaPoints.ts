// The hCaptcha coordinate round of a service answer source (captcha puzzle
// mode spec 2.6, D7): one shot of the challenge frame, the click points of the
// source, then a click on the submit button that a script reads in the frame.
// The open step, the round loop and the verdict are those of the vision driver.

import type { Box } from "@antidetect/contracts";
import { boxCenter, type Point } from "../solve/humanSteps.ts";
import { readLoadState } from "../solve/pageReads.ts";
import type { Challenge, SolverContext } from "../types.ts";
import { insideBox, toPage } from "../vision/hcaptchaFrames.ts";
import { askWithin } from "./answerDeadline.ts";
import { act, driveHcaptchaRounds, failedRound, nowMs, shootFrame, verdict, VISION_ERRORS, type FrameShot, type RoundOutcome, type Step } from "../vision/roundDriver.ts";
import type { PointAnswerSource, PuzzleTally } from "./types.ts";

export const POINTS_INSTRUCTION = "Follow the instruction at the top of the image. Click each object it asks for.";

export const POINT_ERRORS = { noSubmitButton: "no_submit_button" } as const;

// The submit button of the hCaptcha challenge frame ("Next", "Verify" or
// "Skip") as a CSS box of the frame, or null. Runs in the isolated world.
export const SUBMIT_BUTTON_SCRIPT = `(() => {
  const button = document.querySelector(".button-submit");
  if (!button) return null;
  const rect = button.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null;
})()`;

const SUBMIT_JITTER_PX = 4;

function isBox(value: unknown): value is Box {
  if (typeof value !== "object" || value === null) return false;
  const box = value as Record<string, unknown>;
  return [box.x, box.y, box.width, box.height].every((part) => typeof part === "number" && Number.isFinite(part));
}

// The page point of the submit button, moved by up to 4 px, or undefined when the frame has none.
async function submitPoint(shot: FrameShot, ctx: SolverContext, tag: string): Promise<Point | undefined> {
  const result = await ctx.automation.evaluate(SUBMIT_BUTTON_SCRIPT, "isolated", { tab: ctx.tabId, frameId: shot.frame.frameId });
  if (!result.ok) ctx.log.warn(`${tag}: the submit button read failed: ${result.error ?? "unknown error"}`);
  if (!result.ok || !isBox(result.json)) return undefined;
  const center = boxCenter(result.json);
  const jitter = (span: number): number => (ctx.random() * 2 - 1) * Math.min(SUBMIT_JITTER_PX, span / 4);
  return { x: shot.frame.box.x + center.x + jitter(result.json.width), y: shot.frame.box.y + center.y + jitter(result.json.height) };
}

// The page clicks of the answered points, or the error code that refuses them.
function planClicks(points: readonly Point[], shot: FrameShot): Step[] | string {
  if (points.length === 0 || !points.every((point) => insideBox(point, shot.width, shot.height))) return VISION_ERRORS.badAnswer;
  const pagePoints = points.map((point) => toPage(shot.map, point));
  if (!pagePoints.every((point) => insideBox(point, shot.viewport.width, shot.viewport.height))) return VISION_ERRORS.outOfViewport;
  return pagePoints.map((at) => ({ kind: "click", at }));
}

async function pointsRound(round: number, challenge: Challenge, ctx: SolverContext, source: PointAnswerSource, tally: PuzzleTally, deadlineMs: number): Promise<RoundOutcome> {
  const tag = `${challenge.host} round ${round}`;
  const shot = await shootFrame(challenge, ctx);
  if (typeof shot === "string") return failedRound(shot);
  const ask = { picture: shot.picture, width: shot.width, height: shot.height, instruction: POINTS_INSTRUCTION, pageUrl: challenge.pageUrl };
  const askedMs = nowMs(ctx);
  const reply = await askWithin(ctx, deadlineMs, Number.POSITIVE_INFINITY, tag, (signal) => source.answerPoints(ask, { ...ctx, signal }));
  if (reply === "timeout") return failedRound(VISION_ERRORS.answerTimeout);
  tally.cents += reply.costCents;
  ctx.log.info(`${tag}: ${reply.points.length} points, answer ${nowMs(ctx) - askedMs} ms`);
  const clicks = planClicks(reply.points, shot);
  if (typeof clicks === "string") {
    ctx.log.warn(`${tag}: the answer failed with ${clicks}`);
    return failedRound(clicks);
  }
  const submit = await submitPoint(shot, ctx, tag);
  if (submit === undefined) return failedRound(POINT_ERRORS.noSubmitButton);
  if (!insideBox(submit, shot.viewport.width, shot.viewport.height)) return failedRound(VISION_ERRORS.outOfViewport);
  const mark = await readLoadState(ctx);
  await act([...clicks, { kind: "click", at: submit }], ctx);
  return verdict(challenge, ctx, mark);
}

/** One try with a coordinate source: the error code of a failed try, or undefined when it solved. */
export function driveHcaptchaPoints(challenge: Challenge, ctx: SolverContext, source: PointAnswerSource, tally: PuzzleTally): Promise<string | undefined> {
  return driveHcaptchaRounds(challenge, ctx, (round, deadlineMs) => pointsRound(round, challenge, ctx, source, tally, deadlineMs));
}
