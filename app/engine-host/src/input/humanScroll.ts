// Human scroll (spec section 2.7). One wheel delta becomes several eased steps
// with varied gaps. The steps sum to the requested delta, so the page lands at
// the same place a single jump would reach.

import type { ScrollStep } from "./types.ts";
import { easeInOut, round2 } from "./curve.ts";

export interface ScrollOptions {
  random?: () => number;
}

export function planScroll(deltaX: number, deltaY: number, options: ScrollOptions = {}): ScrollStep[] {
  const random = options.random ?? Math.random;
  const magnitude = Math.abs(deltaX) + Math.abs(deltaY);
  const steps = Math.max(3, Math.round(magnitude / 120));

  const result: ScrollStep[] = [];
  let doneX = 0;
  let doneY = 0;
  let offsetMs = 0;
  for (let i = 1; i <= steps; i += 1) {
    const fraction = easeInOut(i / steps);
    const targetX = deltaX * fraction;
    const targetY = deltaY * fraction;
    offsetMs += 16 + random() * 24;
    result.push({ deltaX: round2(targetX - doneX), deltaY: round2(targetY - doneY), offsetMs: round2(offsetMs) });
    doneX = targetX;
    doneY = targetY;
  }

  // Absorb rounding into the last step so the sum is exact.
  const last = result[result.length - 1];
  if (last) {
    const sumX = result.reduce((total, step) => total + step.deltaX, 0);
    const sumY = result.reduce((total, step) => total + step.deltaY, 0);
    last.deltaX = round2(last.deltaX + (deltaX - sumX));
    last.deltaY = round2(last.deltaY + (deltaY - sumY));
  }
  return result;
}
