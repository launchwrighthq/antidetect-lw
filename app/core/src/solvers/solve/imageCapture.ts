// The captcha image of an image text challenge, as base64 PNG for the
// ImageToTextTask body (2.7). A screenshot of the image box comes first: the
// engine noises canvas reads per profile, so the image bytes read through a
// canvas are the fallback for a tab that cannot be shot.

import { EngineCallError } from "@antidetect/engine-host";
import type { Challenge, SolverContext } from "../types.ts";
import { SOLVE_ERRORS, SolveStepError } from "./errors.ts";
import { imageBytesScript } from "./readScripts.ts";

// The screenshot failures that the image bytes can stand in for.
const SHOT_FAILURES = new Set(["tab_hidden", "out_of_viewport"]);
const PNG_DATA_URL = "data:image/png;base64,";

async function readImageBytes(challenge: Challenge, ctx: SolverContext, box: NonNullable<Challenge["box"]>): Promise<string | null> {
  const result = await ctx.automation.evaluate(imageBytesScript(box), "isolated", { tab: ctx.tabId });
  if (!result.ok) throw new Error(`the image byte read on ${challenge.host} failed: ${result.error ?? "unknown error"}`);
  return typeof result.json === "string" && result.json.startsWith(PNG_DATA_URL) ? result.json.slice(PNG_DATA_URL.length) : null;
}

export async function captureChallengeImage(challenge: Challenge, ctx: SolverContext): Promise<string> {
  const box = challenge.box;
  if (box === undefined) throw new SolveStepError(SOLVE_ERRORS.imageUnreadable, `the ${challenge.kind} challenge on ${challenge.host} has no image box`);
  try {
    return (await ctx.automation.screenshot({ clip: box, tab: ctx.tabId })).dataBase64;
  } catch (error) {
    if (!(error instanceof EngineCallError && SHOT_FAILURES.has(error.code))) throw error;
    ctx.log.warn(`the screenshot of the captcha image on ${challenge.host} failed with ${error.code}; reading the image bytes`);
    const bytes = await readImageBytes(challenge, ctx, box);
    if (bytes !== null) return bytes;
    throw new SolveStepError(SOLVE_ERRORS.imageUnreadable, `the captcha image on ${challenge.host} cannot be shot (${error.code}) and its bytes are not readable`);
  }
}
