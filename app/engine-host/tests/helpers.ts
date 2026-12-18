// Test helpers: a seeded random source for repeatable gestures, and geometry
// checks that confirm a mouse path is curved, overshoots and varies in speed.

import type { MouseSample, Point } from "../src/input/types.ts";

// A small deterministic PRNG (mulberry32). A fixed seed gives a repeatable path.
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function distance(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

// The largest perpendicular distance of any sample from the straight line. A
// curved path has a deviation well above zero.
export function maxPerpendicularDeviation(path: MouseSample[], from: Point, to: Point): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  let max = 0;
  for (const sample of path) {
    const deviation = Math.abs((sample.x - from.x) * dy - (sample.y - from.y) * dx) / length;
    if (deviation > max) max = deviation;
  }
  return max;
}

// The farthest a sample reaches along the travel direction. An overshoot reaches
// past the target distance before the path corrects back.
export function maxProjection(path: MouseSample[], from: Point, to: Point): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  let max = -Infinity;
  for (const sample of path) {
    const projection = ((sample.x - from.x) * dx + (sample.y - from.y) * dy) / length;
    if (projection > max) max = projection;
  }
  return max;
}

export function offsetGaps(path: MouseSample[]): number[] {
  const gaps: number[] = [];
  for (let i = 1; i < path.length; i += 1) {
    gaps.push(Math.round((path[i]!.offsetMs - path[i - 1]!.offsetMs) * 100) / 100);
  }
  return gaps;
}

export function isMonotonic(path: MouseSample[]): boolean {
  for (let i = 1; i < path.length; i += 1) {
    if (path[i]!.offsetMs < path[i - 1]!.offsetMs) return false;
  }
  return true;
}
