// The image, the answer field and the submit button of an image-text challenge
// now, for the delivery code (spec 2.4, 2.8). Boxes are in the top-level viewport.

import type { Box } from "@antidetect/contracts";
import type { Challenge, DetectContext } from "../types.ts";
import { listTabFrames, scanFrame } from "./frameScan.ts";

export interface RecipeTargets {
  image: Box;
  field?: Box;
  submit?: Box;
}

// undefined when the recipe no longer matches, so the challenge is gone.
export async function findRecipeTargets(ctx: DetectContext, challenge: Challenge): Promise<RecipeTargets | undefined> {
  if (challenge.kind !== "image-text" || challenge.recipe === undefined) {
    throw new Error(`findRecipeTargets needs an image-text challenge with a recipe, got ${challenge.kind}`);
  }
  const frames = await listTabFrames(ctx);
  const frame = frames.find((entry) => (challenge.frameId === undefined ? entry.parentFrameId === undefined : entry.frameId === challenge.frameId));
  if (frame === undefined) return undefined;
  const report = await scanFrame(ctx, frame);
  const hit = report?.images.find((entry) => entry.recipe === challenge.recipe);
  if (hit === undefined) return undefined;
  const targets: RecipeTargets = { image: hit.image };
  if (hit.field) targets.field = hit.field;
  if (hit.submit) targets.submit = hit.submit;
  return targets;
}
