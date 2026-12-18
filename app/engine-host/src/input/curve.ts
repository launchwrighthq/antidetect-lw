// Shared curve math for the human input planners. The mouse path and the scroll
// planner both ease the motion and round coordinates, so the helpers live here.

import type { Point } from "./types.ts";

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// Ease in and out: slow start, fast middle, slow end. A human pointer and a
// human scroll both accelerate and then settle.
export function easeInOut(u: number): number {
  return u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
}

export function cubicBezier(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}
