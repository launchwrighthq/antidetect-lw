// How the robot reads one page (spec 2.6): the dwell, the scroll steps and
// their pauses, the rest mouse_move, the pages per site and the pause between
// sites. The values are design values from the spec table, not measurements.

import type { Box } from "@antidetect/contracts";
import type { WarmupClock } from "./clock.ts";
import type { RobotTools } from "./robotTools.ts";
import type { SeededRandom } from "./seededRandom.ts";

export const READING = {
  dwellMedianMs: 25_000,
  dwellMinMs: 6_000,
  dwellMaxMs: 120_000,
  scrollDownPx: { min: 250, max: 900 },
  scrollUpPx: { min: 150, max: 400 },
  scrollUpShare: 0.15,
  pauseMs: { min: 1_500, max: 9_000 },
  restShare: 0.2,
  followLinkShare: 0.6,
  pagesGeometricP: 0.45,
  pagesPerSiteMax: 5,
  betweenSitesMs: { min: 3_000, max: 20_000 },
} as const;

export interface ReadingInput {
  tools: RobotTools;
  random: SeededRandom;
  clock: WarmupClock;
  signal: AbortSignal;
  touch: boolean;
}

export interface ReadingResult {
  steps: number;
  distance: number;
}

export function dwellMs(random: SeededRandom): number {
  return Math.round(random.logNormal(READING.dwellMedianMs, READING.dwellMinMs, READING.dwellMaxMs));
}

export function pagesForSite(random: SeededRandom): number {
  return 1 + random.geometric(READING.pagesGeometricP, READING.pagesPerSiteMax - 1);
}

export function pauseBetweenSitesMs(random: SeededRandom): number {
  return random.int(READING.betweenSitesMs.min, READING.betweenSitesMs.max);
}

export function followsLink(random: SeededRandom): boolean {
  return random.chance(READING.followLinkShare);
}

// Positive scrolls down, negative scrolls up.
export function scrollStep(random: SeededRandom): number {
  if (random.chance(READING.scrollUpShare)) return -random.int(READING.scrollUpPx.min, READING.scrollUpPx.max);
  return random.int(READING.scrollDownPx.min, READING.scrollDownPx.max);
}

function restPoint(blocks: readonly Box[], random: SeededRandom): { x: number; y: number } | undefined {
  if (blocks.length === 0) return undefined;
  const block = random.pick(blocks);
  return { x: block.x + random.float(0, block.width), y: block.y + random.float(0, block.height) };
}

// Scrolls and pauses until the dwell of the page has passed on the clock.
export async function readCurrentPage(input: ReadingInput, dwell: number): Promise<ReadingResult> {
  const { tools, random, clock, signal } = input;
  const start = clock.now().getTime();
  const blocks = input.touch ? [] : (await tools.readPage()).textBlocks;
  let steps = 0;
  let distance = 0;
  while (clock.now().getTime() - start < dwell) {
    const delta = scrollStep(random);
    await tools.scroll(delta);
    steps += 1;
    distance += Math.abs(delta);
    const pause = random.int(READING.pauseMs.min, READING.pauseMs.max);
    if (!input.touch && random.chance(READING.restShare)) {
      const point = restPoint(blocks, random);
      if (point !== undefined) await tools.mouseMove(point.x, point.y);
    }
    await clock.sleep(pause, signal);
  }
  return { steps, distance };
}
