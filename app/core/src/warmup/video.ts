// The video action of spec 2.6.2. The robot opens a list site with video on,
// clicks an internal link whose path matches videoPath, waits 30 to 180 s,
// clicks a play button once and scrolls once below the player. It clicks no
// ad, no "skip ad" button and no subscribe button.

import type { SnapshotElement, WarmupSite } from "@antidetect/contracts";
import type { WarmupClock } from "./clock.ts";
import type { RobotEvent } from "./browsingLoop.ts";
import { nameMatches } from "./cookieBanner.ts";
import type { PageLink } from "./linkRead.ts";
import { keptLinks, matchesDenyPhrase, pickLink } from "./linkRules.ts";
import type { RobotTools } from "./robotTools.ts";
import type { SeededRandom } from "./seededRandom.ts";

export const VIDEO_WATCH_MS = { min: 30_000, max: 180_000 } as const;
export const VIDEO_SCROLL_PX = { min: 300, max: 700 } as const;
const NEVER_CLICK = /\b(skip|ad|ads|advert\w*|anzeige|werbung|subscribe)\b/i;

export interface VideoSteps {
  tools: RobotTools;
  random: SeededRandom;
  clock: WarmupClock;
  signal: AbortSignal;
  record(event: RobotEvent): void;
  open(url: string): Promise<string>;
  clickLink(link: PageLink): Promise<string | null>;
  read(url: string): Promise<void>;
  recordScroll(url: string, steps: number, distance: number): void;
}

export interface VideoRequest {
  site: WarmupSite;
  playPhrases: readonly string[];
  denyPhrases: readonly string[];
}

// videoPath is a path prefix; a "*" in it matches any run of characters.
export function matchesVideoPath(url: string, videoPath: string): boolean {
  const path = new URL(url).pathname;
  if (!videoPath.includes("*")) return path.startsWith(videoPath);
  const pattern = videoPath.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${pattern}`).test(path);
}

export function playButton(elements: readonly SnapshotElement[], playPhrases: readonly string[], denyPhrases: readonly string[]): SnapshotElement | undefined {
  return elements.find(
    (element) =>
      element.role === "button" &&
      nameMatches(element.name, playPhrases) &&
      !NEVER_CLICK.test(element.name) &&
      !matchesDenyPhrase(element.name, denyPhrases),
  );
}

// Returns false when the site offers no video link; the loop then reads the
// site page as a plain visit.
export async function runVideo(steps: VideoSteps, request: VideoRequest): Promise<boolean> {
  const { tools, random, clock, signal } = steps;
  const home = await steps.open(request.site.url);
  const read = await tools.readLinks();
  const host = new URL(home).hostname;
  const videoPath = request.site.videoPath;
  const kept = keptLinks(read.links, { hosts: [host], pageUrl: read.url, viewport: read.viewport, denyPhrases: request.denyPhrases }).filter(
    (link) => videoPath === undefined || matchesVideoPath(link.href, videoPath),
  );
  if (kept.length === 0) {
    await steps.read(home);
    return false;
  }
  const page = (await steps.clickLink(pickLink(kept, random, read.viewport))) ?? (await tools.loadState()).url;
  const watchMs = random.int(VIDEO_WATCH_MS.min, VIDEO_WATCH_MS.max);
  steps.record({ kind: "video", url: page, detail: `watch ${Math.round(watchMs / 1000)} s` });
  const play = playButton((await tools.snapshot()).elements, request.playPhrases, request.denyPhrases);
  if (play !== undefined) {
    await tools.click(play.ref);
    steps.record({ kind: "video", url: page, detail: "play" });
  }
  const beforeScroll = Math.round(watchMs * random.float(0.2, 0.5));
  await clock.sleep(beforeScroll, signal);
  const distance = random.int(VIDEO_SCROLL_PX.min, VIDEO_SCROLL_PX.max);
  await tools.scroll(distance);
  steps.recordScroll(page, 1, distance);
  await clock.sleep(watchMs - beforeScroll, signal);
  return true;
}
