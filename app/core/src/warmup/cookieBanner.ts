// The cookie banner answer of spec 2.6.3: the plan choice, a look of up to 5 s
// for a button whose name is a consent phrase, in the main frame by snapshot
// ref and in each visible child frame by locator_click. It never opens a
// settings layer: it clicks only an accept or a reject phrase.

import type { SnapshotElement, WarmupCookieBanners, WarmupPhrases, WarmupPhraseSet } from "@antidetect/contracts";
import type { WarmupClock } from "./clock.ts";
import type { RobotTools } from "./robotTools.ts";
import type { SeededRandom } from "./seededRandom.ts";

export type BannerAnswer = "accepted" | "rejected" | "no_banner";

export const BANNER_LOOK_MS = 5_000;
export const BANNER_POLL_MS = 1_000;
// On a touch profile the click of a tap fires about 300 ms after it, on a page
// with no device-width viewport, and a swipe in that time cancels it. Without
// this wait, L1 on a phone preset loses the accept click to the reading swipe.
export const BANNER_SETTLE_MS = 1_000;
export const MIXED_ACCEPT_SHARE = 0.7;

export interface BannerInput {
  tools: RobotTools;
  random: SeededRandom;
  clock: WarmupClock;
  signal: AbortSignal;
  mode: WarmupCookieBanners;
  language: string;
  phrases: WarmupPhrases;
}

export function primaryLanguage(language: string): string {
  return language.split(/[-_]/)[0]?.toLowerCase() ?? "";
}

// The phrase sets of the profile language and English, the language first.
export function phraseSets(phrases: WarmupPhrases, language: string): WarmupPhraseSet[] {
  const keys = [...new Set([primaryLanguage(language), "en"])];
  return keys.flatMap((key) => (phrases[key] === undefined ? [] : [phrases[key]]));
}

export function phrasesOf(phrases: WarmupPhrases, language: string, kind: keyof WarmupPhraseSet): string[] {
  return [...new Set(phraseSets(phrases, language).flatMap((set) => set[kind]))];
}

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

// The accessible name equals or starts with one of the phrases.
export function nameMatches(name: string, phrases: readonly string[]): boolean {
  const subject = normalize(name);
  return subject !== "" && phrases.some((phrase) => {
    const needle = normalize(phrase);
    return needle !== "" && subject.startsWith(needle);
  });
}

export function bannerChoice(mode: WarmupCookieBanners, random: SeededRandom): "accept" | "reject" {
  if (mode === "mixed") return random.chance(MIXED_ACCEPT_SHARE) ? "accept" : "reject";
  return mode;
}

function mainFrameButton(elements: readonly SnapshotElement[], phrases: readonly string[]): SnapshotElement | undefined {
  return elements.find((element) => (element.role === "button" || element.role === "link") && nameMatches(element.name, phrases));
}

async function clickInChildFrames(tools: RobotTools, phrases: readonly string[]): Promise<boolean> {
  const frames = (await tools.listFrames()).filter((frame) => frame.parentFrameId !== undefined && frame.visible);
  for (const frame of frames) {
    for (const phrase of phrases) {
      if (phrase.includes('"')) continue;
      if (await tools.locatorClick(`role=button[name="${phrase}"]`, frame.frameId, 0)) return true;
    }
  }
  return false;
}

export async function answerBanner(input: BannerInput): Promise<BannerAnswer> {
  const choice = bannerChoice(input.mode, input.random);
  const phrases = phrasesOf(input.phrases, input.language, choice);
  const answer: BannerAnswer = choice === "accept" ? "accepted" : "rejected";
  const deadline = input.clock.now().getTime() + BANNER_LOOK_MS;
  for (;;) {
    const button = mainFrameButton((await input.tools.snapshot()).elements, phrases);
    if (button !== undefined) await input.tools.click(button.ref);
    if (button !== undefined || (await clickInChildFrames(input.tools, phrases))) {
      await input.clock.sleep(BANNER_SETTLE_MS, input.signal);
      return answer;
    }
    if (input.clock.now().getTime() >= deadline) return "no_banner";
    await input.clock.sleep(BANNER_POLL_MS, input.signal);
  }
}
