// Readies a checkbox click of the built-in solver (spec 2.6 steps 3 and 4):
// the widget comes into view, and a layer over the click point is closed or
// fails the try with widget_covered. Boxes here are the page's CSS pixels,
// which clickAt takes.

import type { Box } from "@antidetect/contracts";
import type { SolverContext } from "../types.ts";
import { SOLVE_ERRORS, type SolveErrorCode } from "./errors.ts";
import { boxCenter, humanClick, pollUntil, type Point } from "./humanSteps.ts";
import { listFrames } from "./pageReads.ts";
import { clickCoverScript, widgetRectScript, type ConsentLayer } from "./readScripts.ts";

export const CONSENT_LAYERS: readonly ConsentLayer[] = [
  { root: "#onetrust-consent-sdk", dismiss: ["#onetrust-reject-all-handler", ".onetrust-close-btn-handler"] },
];

export const CLEAR_TIMING = { closeMs: 3_000, pollMs: 500 } as const;

// A wheel turn scrolls with an animation, so the box moves for a moment after scroll returns.
export const SCROLL_SETTLE = { maxMs: 2_000, pollMs: 250, tolerancePx: 0.5 } as const;

interface Cover {
  cover: string;
  dismiss: Box | null;
}

// The visible area in CSS pixels. On a phone profile the top frame box of
// listFrames matches the screen (469 x 868 on a Pixel 10), and visualViewport
// does not (412 wide).
async function readView(ctx: SolverContext): Promise<{ width: number; height: number }> {
  const top = (await listFrames(ctx))[0];
  if (top?.box === undefined) throw new Error(`tab ${ctx.tabId} lists no top frame box`);
  return { width: top.box.width, height: top.box.height };
}

// The widget frame in CSS pixels, or the listFrames box when no page node matches it.
async function readRect(ctx: SolverContext, readBox: () => Promise<Box | undefined>): Promise<Box | undefined> {
  const box = await readBox();
  if (box === undefined) return undefined;
  const result = await ctx.automation.evaluate(widgetRectScript(box), "isolated", { tab: ctx.tabId });
  if (result.ok) return (result.json ?? box) as Box;
  ctx.log.warn(`captcha read widget box on tab ${ctx.tabId} failed with ${result.error ?? "unknown error"}; using the frame box`);
  return box;
}

const sameBox = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) <= SCROLL_SETTLE.tolerancePx && Math.abs(a.y - b.y) <= SCROLL_SETTLE.tolerancePx;

// The box once two reads in a row agree, or the last read when the time runs out.
async function settledRect(ctx: SolverContext, read: () => Promise<Box | undefined>): Promise<Box | undefined> {
  let last = await read();
  const deadline = ctx.clock.now().getTime() + SCROLL_SETTLE.maxMs;
  while (last !== undefined && ctx.clock.now().getTime() < deadline) {
    await ctx.clock.sleep(SCROLL_SETTLE.pollMs, ctx.signal);
    const next = await read();
    if (next === undefined || sameBox(next, last)) return next;
    last = next;
  }
  return last;
}

// The widget box in CSS pixels, after one human wheel turn when it was not wholly in view.
export async function bringIntoView(ctx: SolverContext, readBox: () => Promise<Box | undefined>): Promise<Box | undefined> {
  const read = () => readRect(ctx, readBox);
  const rect = await read();
  if (rect === undefined) return undefined;
  const { height } = await readView(ctx);
  if (rect.y >= 0 && rect.y + rect.height <= height) return rect;
  await ctx.automation.scroll(0, Math.round(rect.y + rect.height / 2 - height / 2), { tab: ctx.tabId });
  return settledRect(ctx, read);
}

// A failed read, as during a navigation, reads as no cover, so the click goes ahead as before R8.
async function readCover(ctx: SolverContext, point: Point, box: Box): Promise<Cover | null> {
  const result = await ctx.automation.evaluate(clickCoverScript(point, box, CONSENT_LAYERS, await readView(ctx)), "isolated", { tab: ctx.tabId });
  if (result.ok) return (result.json ?? null) as Cover | null;
  ctx.log.warn(`captcha read click cover on tab ${ctx.tabId} failed with ${result.error ?? "unknown error"}; read as no cover`);
  return null;
}

// undefined when the point is clear, after closing a consent banner when one covers it.
export async function clearClickPoint(ctx: SolverContext, point: Point, box: Box): Promise<SolveErrorCode | undefined> {
  const found = await readCover(ctx, point, box);
  if (found === null) return undefined;
  if (found.dismiss === null) {
    ctx.log.warn(`the captcha checkbox on tab ${ctx.tabId} is covered by ${found.cover}`);
    return SOLVE_ERRORS.widgetCovered;
  }
  ctx.log.info(`closing the consent banner ${found.cover} over the captcha checkbox on tab ${ctx.tabId}`);
  await humanClick(ctx, boxCenter(found.dismiss));
  const cleared = await pollUntil(ctx, CLEAR_TIMING.closeMs, CLEAR_TIMING.pollMs, async () => ((await readCover(ctx, point, box)) === null ? true : undefined));
  if (cleared) return undefined;
  ctx.log.warn(`the consent banner ${found.cover} still covers the captcha checkbox on tab ${ctx.tabId}`);
  return SOLVE_ERRORS.widgetCovered;
}
