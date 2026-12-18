// Where an action on a ref aims, in CSS pixels of the top-level viewport.
// A human pointer aims at the middle of the part that the viewport shows. A
// direct call aims where the engine does: at the middle of the whole box.

import type { Box } from "@antidetect/contracts";
import type { Point } from "./types.ts";

export interface ViewportSize {
  width: number;
  height: number;
}

export type Aim = "visible" | "center";

// A strip of an element thinner than this at the viewport edge is not a safe
// target, so the wheel brings the element further in.
const MIN_VISIBLE = 16;

interface Span {
  start: number;
  end: number;
}

function spanOn(start: number, length: number, limit: number): Span {
  return { start: Math.max(start, 0), end: Math.min(start + length, limit) };
}

function axisShown(start: number, length: number, limit: number, aim: Aim): boolean {
  if (aim === "center") {
    const middle = start + length / 2;
    return middle >= 0 && middle <= limit;
  }
  const span = spanOn(start, length, limit);
  return span.end >= span.start && span.end - span.start >= Math.min(length, MIN_VISIBLE);
}

// The point to aim at, or null when the viewport does not show enough of the box.
export function aimPoint(box: Box, viewport: ViewportSize, aim: Aim): Point | null {
  if (!axisShown(box.x, box.width, viewport.width, aim) || !axisShown(box.y, box.height, viewport.height, aim)) return null;
  if (aim === "center") return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const x = spanOn(box.x, box.width, viewport.width);
  const y = spanOn(box.y, box.height, viewport.height);
  return { x: (x.start + x.end) / 2, y: (y.start + y.end) / 2 };
}

// The wheel delta that moves the middle of the box to the middle of the
// viewport, on each axis where the viewport does not show the box.
export function wheelDelta(box: Box, viewport: ViewportSize, aim: Aim): { deltaX: number; deltaY: number } {
  const along = (start: number, length: number, limit: number): number =>
    axisShown(start, length, limit, aim) ? 0 : Math.round(start + length / 2 - limit / 2);
  return { deltaX: along(box.x, box.width, viewport.width), deltaY: along(box.y, box.height, viewport.height) };
}

export function sameBox(a: Box, b: Box): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
