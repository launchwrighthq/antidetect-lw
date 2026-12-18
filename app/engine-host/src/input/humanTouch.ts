// Two-finger touch paths (agent-input-gaps spec 2.14). Each planner returns two
// finger paths with the same sample times. The fingers ease in and out, as a
// hand speeds up and settles.

import type { MouseSample, Point } from "./types.ts";
import { easeInOut, round2 } from "./curve.ts";

export interface TouchPathOptions {
  random?: () => number;
}

// One sample per display frame of 16 ms, 8 to 60 steps.
const FRAME_MS = 16;
const MIN_STEPS = 8;
const MAX_STEPS = 60;

// The pinch thresholds of Aura's scale gesture detector in screen pixels
// (ui/events/gesture_detection): a pinch begins when the finger gap is 125 or
// more and has changed by more than 30. It ends when the gap drops below 125.
const MIN_PINCH_SPAN = 125;
const SPAN_SLOP = 30;
// Screen pixels (spec 2.14). A zoom in lands the fingers close, so the pinch
// begins at a gap of exactly MIN_PINCH_SPAN. A zoom out stops them just above it.
const ZOOM_IN_START = { min: 70, spread: 25 };
const ZOOM_OUT_END = { min: 130, spread: 20 };
const ROTATE_RADIUS = { min: 50, spread: 30 };

function stepsFor(durationMs: number): number {
  return Math.min(MAX_STEPS, Math.max(MIN_STEPS, Math.round(durationMs / FRAME_MS)));
}

// position(t, finger) gives the point of a finger at progress t in [0, 1].
function fingerPaths(durationMs: number, position: (t: number, finger: 0 | 1) => Point): MouseSample[][] {
  const steps = stepsFor(durationMs);
  const fingers: [MouseSample[], MouseSample[]] = [[], []];
  for (let index = 0; index <= steps; index += 1) {
    const offsetMs = round2((durationMs * index) / steps);
    const t = easeInOut(index / steps);
    for (const finger of [0, 1] as const) {
      const point = position(t, finger);
      fingers[finger].push({ x: round2(point.x), y: round2(point.y), offsetMs });
    }
  }
  return fingers;
}

// The start and end finger gaps in screen pixels that zoom the page by `scale`.
// The pinch measures from the gap where it begins, max(start + 30, 125) for a
// zoom in and start - 30 for a zoom out, to the end gap.
export function pinchGaps(scale: number, random: () => number): { start: number; end: number } {
  if (scale >= 1) {
    return { start: ZOOM_IN_START.min + random() * ZOOM_IN_START.spread, end: MIN_PINCH_SPAN * scale };
  }
  const end = ZOOM_OUT_END.min + random() * ZOOM_OUT_END.spread;
  return { start: end / scale + SPAN_SLOP, end };
}

// The fingers land on a line through the centre at a random angle and move
// along it. `pageScale` is the screen pixels per CSS pixel of the page.
export function planPinch(
  center: Point,
  scale: number,
  durationMs: number,
  pageScale: number,
  options: TouchPathOptions = {},
): MouseSample[][] {
  const random = options.random ?? Math.random;
  const gaps = pinchGaps(scale, random);
  const angle = random() * Math.PI;
  const unit = { x: Math.cos(angle), y: Math.sin(angle) };
  return fingerPaths(durationMs, (t, finger) => {
    const half = (gaps.start + (gaps.end - gaps.start) * t) / 2 / pageScale;
    const side = finger === 0 ? -1 : 1;
    return { x: center.x + side * unit.x * half, y: center.y + side * unit.y * half };
  });
}

// The fingers land 50 to 80 screen pixels from the centre on opposite sides. The
// angle grows from +x towards +y, which turns clockwise on a screen whose y grows down.
export function planRotate(
  center: Point,
  degrees: number,
  durationMs: number,
  pageScale: number,
  options: TouchPathOptions = {},
): MouseSample[][] {
  const random = options.random ?? Math.random;
  const radius = (ROTATE_RADIUS.min + random() * ROTATE_RADIUS.spread) / pageScale;
  const start = random() * 2 * Math.PI;
  const turn = (degrees * Math.PI) / 180;
  return fingerPaths(durationMs, (t, finger) => {
    const angle = start + turn * t + (finger === 0 ? 0 : Math.PI);
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
}
