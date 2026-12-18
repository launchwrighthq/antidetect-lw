// The timed and human-shaped steps of a solve (D13): a poll on the context
// clock, a click after a human mouse move, and the select-all chord.

import type { Box, KeyModifier } from "@antidetect/contracts";
import { EngineCallError } from "@antidetect/engine-host";
import type { SolverContext } from "../types.ts";

export interface Point {
  x: number;
  y: number;
}

export type StepContext = Pick<SolverContext, "automation" | "tabId" | "clock" | "random" | "signal">;

// Reads every intervalMs until read gives a value or timeoutMs passes; then undefined.
export async function pollUntil<T>(ctx: StepContext, timeoutMs: number, intervalMs: number, read: () => Promise<T | undefined>): Promise<T | undefined> {
  const deadline = ctx.clock.now().getTime() + timeoutMs;
  for (;;) {
    ctx.signal.throwIfAborted();
    const value = await read();
    if (value !== undefined) return value;
    const left = deadline - ctx.clock.now().getTime();
    if (left <= 0) return undefined;
    await ctx.clock.sleep(Math.min(intervalMs, left), ctx.signal);
  }
}

// A point insetX px from the box's left edge at its vertical middle, moved by
// up to jitter px on each axis (2.6).
export function checkboxPoint(box: Box, insetX: number, jitter: number, random: () => number): Point {
  const offset = (): number => (random() * 2 - 1) * jitter;
  return { x: box.x + insetX + offset(), y: box.y + box.height / 2 + offset() };
}

export function boxCenter(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// The pointer first moves to a point 20 to 60 px up and left of the target,
// then clickAt travels a human path to the target and clicks. A touch profile
// has no resting pointer, so it skips the move and taps.
export async function humanClick(ctx: StepContext, target: Point): Promise<void> {
  const approach = { x: Math.max(0, target.x - 20 - ctx.random() * 40), y: Math.max(0, target.y - ctx.random() * 20) };
  try {
    await ctx.automation.mouseMove(approach, { tab: ctx.tabId });
  } catch (error) {
    if (!(error instanceof EngineCallError && error.code === "hover_not_supported_on_touch")) throw error;
  }
  ctx.signal.throwIfAborted();
  await ctx.automation.clickAt(target, "left", { tab: ctx.tabId });
}

// Control+A, or Meta+A for a macOS user agent.
export function selectAllModifier(userAgent: string): KeyModifier {
  return /Mac OS X|Macintosh/.test(userAgent) && !/iPhone|iPad/.test(userAgent) ? "Meta" : "Control";
}
