import { describe, expect, it } from "vitest";
import { planMousePath } from "../src/input/humanMousePath.ts";
import { planKeyPress, planKeyTiming } from "../src/input/humanKeyTiming.ts";
import { planScroll } from "../src/input/humanScroll.ts";
import type { Point } from "../src/input/types.ts";
import {
  distance,
  isMonotonic,
  maxPerpendicularDeviation,
  maxProjection,
  mulberry32,
  offsetGaps,
} from "./helpers.ts";

describe("planMousePath", () => {
  const from: Point = { x: 5, y: 5 };
  const to: Point = { x: 76, y: 140 };

  it("lands the last sample exactly on the target", () => {
    const path = planMousePath(from, to, { random: mulberry32(7) });
    const last = path.at(-1)!;
    expect({ x: last.x, y: last.y }).toEqual({ x: 76, y: 140 });
  });

  it("curves away from the straight line (bezier, not linear)", () => {
    const path = planMousePath(from, to, { random: mulberry32(7) });
    expect(maxPerpendicularDeviation(path, from, to)).toBeGreaterThan(2);
  });

  it("overshoots past the target before it corrects back", () => {
    const path = planMousePath(from, to, { random: mulberry32(7) });
    expect(maxProjection(path, from, to)).toBeGreaterThan(distance(from, to) + 0.5);
  });

  it("varies the pointer speed (unequal gaps) and keeps time monotonic", () => {
    const path = planMousePath(from, to, { random: mulberry32(7) });
    expect(isMonotonic(path)).toBe(true);
    expect(new Set(offsetGaps(path)).size).toBeGreaterThan(1);
  });

  it("returns a single sample when start and target are the same point", () => {
    const path = planMousePath(to, to);
    expect(path).toEqual([{ x: 76, y: 140, offsetMs: 0 }]);
  });
});

describe("planKeyTiming", () => {
  it("plans one stroke per character with human dwell and flight", () => {
    const strokes = planKeyTiming("hello", { random: mulberry32(3) });
    expect(strokes.map((stroke) => stroke.key)).toEqual(["h", "e", "l", "l", "o"]);
    for (const stroke of strokes) {
      expect(stroke.dwellMs).toBeGreaterThanOrEqual(45);
      expect(stroke.dwellMs).toBeLessThanOrEqual(100);
    }
    for (const stroke of strokes.slice(1)) {
      expect(stroke.flightMs).toBeGreaterThanOrEqual(55);
      expect(stroke.flightMs).toBeLessThanOrEqual(175);
    }
  });

  it("starts the first key with a near-zero flight time", () => {
    const strokes = planKeyTiming("ab", { random: mulberry32(3) });
    expect(strokes[0]!.flightMs).toBeLessThanOrEqual(40);
  });

  it("varies dwell across keys rather than repeating one value", () => {
    const strokes = planKeyTiming("abcdef", { random: mulberry32(9) });
    expect(new Set(strokes.map((stroke) => stroke.dwellMs)).size).toBeGreaterThan(1);
  });
});

describe("planKeyPress", () => {
  it("plans one human keystroke", () => {
    const stroke = planKeyPress("Enter", { random: mulberry32(1) });
    expect(stroke.key).toBe("Enter");
    expect(stroke.dwellMs).toBeGreaterThanOrEqual(45);
    expect(stroke.dwellMs).toBeLessThanOrEqual(100);
  });

  it("carries the modifiers of a chord, and none for an empty list", () => {
    expect(planKeyPress("a", { random: mulberry32(1), modifiers: ["Control", "Shift"] }).modifiers).toEqual(["Control", "Shift"]);
    expect(planKeyPress("a", { random: mulberry32(1), modifiers: [] })).not.toHaveProperty("modifiers");
  });
});

describe("planScroll", () => {
  it("splits a wheel delta into eased steps that sum to the request", () => {
    const steps = planScroll(0, 360, { random: mulberry32(5) });
    expect(steps.length).toBeGreaterThan(1);
    const sumY = steps.reduce((total, step) => total + step.deltaY, 0);
    expect(sumY).toBeCloseTo(360, 5);
    const sumX = steps.reduce((total, step) => total + step.deltaX, 0);
    expect(sumX).toBeCloseTo(0, 5);
  });

  it("advances the step time monotonically", () => {
    const steps = planScroll(120, 0, { random: mulberry32(5) });
    for (let i = 1; i < steps.length; i += 1) {
      expect(steps[i]!.offsetMs).toBeGreaterThan(steps[i - 1]!.offsetMs);
    }
  });
});
