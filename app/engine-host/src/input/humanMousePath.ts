// A human mouse path (spec section 2.7): a bezier curve with variable speed and
// a small overshoot that corrects back to the target. A straight line at a fixed
// speed reads as a machine; this path reads as a hand.

import type { MouseSample, Point } from "./types.ts";
import { cubicBezier, easeInOut, round2 } from "./curve.ts";

export interface MousePathOptions {
  // A source of randomness in [0, 1). A test passes a seeded source for a
  // repeatable path; production uses Math.random.
  random?: () => number;
  minSamples?: number;
  baseDurationMs?: number;
}

export function planMousePath(from: Point, to: Point, options: MousePathOptions = {}): MouseSample[] {
  const random = options.random ?? Math.random;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return [{ x: to.x, y: to.y, offsetMs: 0 }];

  const dirX = dx / distance;
  const dirY = dy / distance;

  // Overshoot past the target along the travel direction, then correct back. The
  // minimum keeps a short hop human, not a snap to the pixel.
  const overshoot = Math.min(24, 4 + distance * 0.04) * (0.6 + random() * 0.8);
  const apex: Point = { x: to.x + dirX * overshoot, y: to.y + dirY * overshoot };

  // Bow the two control points perpendicular to the travel line, so the path
  // curves rather than running straight. The minimum keeps a visible arc.
  const perpX = -dirY;
  const perpY = dirX;
  const signedBow = (8 + distance * 0.12) * (random() * 2 - 1);
  const bowSign = signedBow >= 0 ? 1 : -1;
  const bowMagnitude = Math.max(6, Math.abs(signedBow));
  const control1: Point = {
    x: from.x + dx * 0.33 + perpX * bowSign * bowMagnitude,
    y: from.y + dy * 0.33 + perpY * bowSign * bowMagnitude,
  };
  const control2: Point = {
    x: from.x + dx * 0.66 + perpX * bowSign * bowMagnitude * 0.7,
    y: from.y + dy * 0.66 + perpY * bowSign * bowMagnitude * 0.7,
  };

  const samples = Math.max(options.minSamples ?? 16, Math.round(distance / 10) + 8);
  const approachSamples = samples - 2;
  const duration = (options.baseDurationMs ?? 160) + distance * 0.5;

  const path: MouseSample[] = [];
  for (let i = 0; i <= approachSamples; i += 1) {
    const u = i / approachSamples;
    const t = easeInOut(u);
    const point = cubicBezier(from, control1, control2, apex, t);
    const speedJitter = 1 + (random() - 0.5) * 0.1;
    path.push({ x: round2(point.x), y: round2(point.y), offsetMs: round2(duration * t * speedJitter) });
  }

  // Correct from the overshoot apex back to the exact target.
  const lastOffset = path[path.length - 1]?.offsetMs ?? duration;
  const correction: Point = { x: (apex.x + to.x) / 2, y: (apex.y + to.y) / 2 };
  path.push({ x: round2(correction.x), y: round2(correction.y), offsetMs: round2(lastOffset + 18) });
  path.push({ x: to.x, y: to.y, offsetMs: round2(lastOffset + 36) });

  return enforceMonotonic(path);
}

// One human path per segment from the first point through each later one,
// joined into one path: each segment starts where the last one ended, and its
// offsets continue from the last sample (agent-input-gaps spec 2.7).
export function planPathThrough(points: readonly Point[], options: MousePathOptions = {}): MouseSample[] {
  const [first, ...rest] = points;
  if (first === undefined) throw new Error("planPathThrough needs at least one point");
  const path: MouseSample[] = [{ x: first.x, y: first.y, offsetMs: 0 }];
  let from = first;
  for (const to of rest) {
    const start = path.at(-1)!.offsetMs;
    for (const sample of planMousePath(from, to, options).slice(1)) {
      path.push({ x: sample.x, y: sample.y, offsetMs: round2(start + sample.offsetMs) });
    }
    from = to;
  }
  return path;
}

// A press-and-hold at one point over durationMs: the button goes down at the
// first sample and up at the last, so the drag replay holds it for the span. A
// hand never holds a button perfectly still, so each middle sample jitters by a
// pixel or two; the first and last sit on the point so the press and the
// release land where the caller asked.
export function planHoldPath(point: Point, durationMs: number, options: MousePathOptions = {}): MouseSample[] {
  const random = options.random ?? Math.random;
  const span = Math.max(1, durationMs);
  const steps = Math.min(12, Math.max(2, Math.round(span / 400)));
  const path: MouseSample[] = [{ x: point.x, y: point.y, offsetMs: 0 }];
  for (let i = 1; i < steps; i += 1) {
    const jitterX = Math.round((random() - 0.5) * 3);
    const jitterY = Math.round((random() - 0.5) * 3);
    path.push({ x: round2(point.x + jitterX), y: round2(point.y + jitterY), offsetMs: round2((span * i) / steps) });
  }
  path.push({ x: point.x, y: point.y, offsetMs: round2(span) });
  return enforceMonotonic(path);
}

// Keep offsetMs non-decreasing after the per-sample speed jitter.
function enforceMonotonic(path: MouseSample[]): MouseSample[] {
  let previous = -Infinity;
  for (const sample of path) {
    if (sample.offsetMs <= previous) sample.offsetMs = round2(previous + 0.5);
    previous = sample.offsetMs;
  }
  return path;
}
