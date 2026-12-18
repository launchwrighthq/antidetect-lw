// Runs the detector script in one frame and checks the shape of its report.
// Recipe boxes come back in the top-level viewport.

import type { Box, FrameInfo } from "@antidetect/contracts";
import { EngineCallError } from "@antidetect/engine-host";
import type { DetectContext } from "../types.ts";
import { frameScanScript } from "./frameScanScript.ts";
import { SITE_RECIPES } from "./recipes.ts";

export interface WidgetAttributes {
  sitekey?: string;
  action?: string;
  cdata?: string;
  s?: string;
  size?: string;
}

export interface RecipeHit {
  recipe: string;
  image: Box;
  field?: Box;
  submit?: Box;
}

export interface FrameReport {
  url: string;
  turnstile: WidgetAttributes[];
  recaptcha: WidgetAttributes[];
  hcaptcha: WidgetAttributes[];
  cfChallenge: boolean;
  recaptchaV3Keys: string[];
  awsWaf: boolean;
  geetest: boolean;
  images: RecipeHit[];
}

const SCRIPT = frameScanScript(SITE_RECIPES);
const LIST_FIELDS = ["turnstile", "recaptcha", "hcaptcha", "recaptchaV3Keys", "images"] as const;
const FLAG_FIELDS = ["cfChallenge", "awsWaf", "geetest"] as const;

function reportOf(json: unknown, where: string): FrameReport {
  const report = json as Record<string, unknown> | null;
  const bad =
    typeof report !== "object" ||
    report === null ||
    typeof report.url !== "string" ||
    LIST_FIELDS.some((field) => !Array.isArray(report[field])) ||
    FLAG_FIELDS.some((field) => typeof report[field] !== "boolean");
  if (bad) throw new Error(`the captcha detector returned an odd report in ${where}: ${JSON.stringify(json)}`);
  return report as unknown as FrameReport;
}

function shift(box: Box, by: Box | undefined): Box {
  return by === undefined ? box : { ...box, x: box.x + by.x, y: box.y + by.y };
}

function toViewport(hit: RecipeHit, frameBox: Box | undefined): RecipeHit {
  const out: RecipeHit = { recipe: hit.recipe, image: shift(hit.image, frameBox) };
  if (hit.field) out.field = shift(hit.field, frameBox);
  if (hit.submit) out.submit = shift(hit.submit, frameBox);
  return out;
}

// The report of one frame, or undefined when the frame detached after listFrames.
export async function scanFrame(ctx: DetectContext, frame: FrameInfo): Promise<FrameReport | undefined> {
  const isMain = frame.parentFrameId === undefined;
  const where = isMain ? `the main frame of tab ${ctx.tabId}` : `frame ${frame.frameId} of tab ${ctx.tabId}`;
  let result;
  try {
    result = await ctx.automation.evaluate(SCRIPT, "isolated", isMain ? { tab: ctx.tabId } : { tab: ctx.tabId, frameId: frame.frameId });
  } catch (error) {
    if (!isMain && error instanceof EngineCallError && error.code === "no_such_frame") return undefined;
    throw error;
  }
  ctx.signal.throwIfAborted();
  if (!result.ok) throw new Error(`the captcha detector failed in ${where}: ${result.error ?? "no error text"}`);
  const report = reportOf(result.json, where);
  return { ...report, images: report.images.map((hit) => toViewport(hit, isMain ? undefined : frame.box)) };
}

export async function listTabFrames(ctx: DetectContext): Promise<FrameInfo[]> {
  const { frames } = await ctx.automation.direct("listFrames", { tab: ctx.tabId });
  ctx.signal.throwIfAborted();
  return frames;
}
