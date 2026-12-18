// The stop rule detectors of spec 2.9 (D8): captcha, login wall, proxy failure
// and a run of failed navigations. RobotStop ends the session; LeaveSite makes
// the robot leave the site it is on.

import type { Box, FrameInfo, WarmupStopReason } from "@antidetect/contracts";
import type { WarmupClock } from "./clock.ts";
import type { PageRead } from "./linkRead.ts";
import { isDeniedPath } from "./linkRules.ts";
import type { RobotTools } from "./robotTools.ts";
import { toolErrorCode } from "./robotTools.ts";

export const CAPTCHA_ORIGINS = [
  "challenges.cloudflare.com",
  "www.google.com/recaptcha",
  "www.recaptcha.net",
  "hcaptcha.com",
  "geo.captcha-delivery.com",
  "arkoselabs.com",
] as const;

export const CHALLENGE_TITLE = "Just a moment...";
export const CHALLENGE_WAIT_MS = 15_000;
export const CHALLENGE_POLL_MS = 2_500;
export const NAVIGATION_FAILURES_TO_STOP = 3;

export type RobotEnd = "stopped" | "failed";

export class RobotStop extends Error {
  constructor(
    readonly end: RobotEnd,
    readonly reason: WarmupStopReason,
    readonly url?: string,
  ) {
    super(`the warm-up session ends: ${end} ${reason}`);
    this.name = "RobotStop";
  }
}

export class LeaveSite extends Error {
  constructor(readonly url: string) {
    super(`the robot leaves ${url}`);
    this.name = "LeaveSite";
  }
}

function matchesCaptchaOrigin(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
  return CAPTCHA_ORIGINS.some((origin) => {
    const slash = origin.indexOf("/");
    const host = slash === -1 ? origin : origin.slice(0, slash);
    const path = slash === -1 ? "/" : origin.slice(slash);
    const hostMatches = parsed.hostname === host || parsed.hostname.endsWith(`.${host}`);
    return hostMatches && parsed.pathname.startsWith(path);
  });
}

const TURNSTILE_HOST = "challenges.cloudflare.com";

function meets(a: Box, b: Box): boolean {
  return a.width > 0 && a.height > 0 && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// The engine reports a Turnstile frame as not visible, because Cloudflare puts it
// in a closed shadow root: on the 2captcha.com demo page a person saw the checkbox
// while `visible` was false. Such a frame shows when its box meets the viewport.
export function frameShown(frame: FrameInfo, frames: readonly FrameInfo[]): boolean {
  if (frame.visible) return true;
  if (frame.box === undefined || URL.parse(frame.url)?.hostname !== TURNSTILE_HOST) return false;
  const viewport = frames.find((candidate) => candidate.parentFrameId === undefined)?.box;
  return viewport !== undefined && meets(frame.box, viewport);
}

export function captchaFrame(frames: readonly FrameInfo[]): FrameInfo | undefined {
  return frames.find((frame) => frame.parentFrameId !== undefined && frameShown(frame, frames) && matchesCaptchaOrigin(frame.url));
}

export function isGoogleSorryUrl(url: string): boolean {
  const parsed = new URL(url);
  return /(^|\.)google\.[a-z.]+$/.test(parsed.hostname) && parsed.pathname.startsWith("/sorry/");
}

// The captcha rule: a frame from a captcha origin, a Google /sorry/ page, or
// the challenge title when it stays for CHALLENGE_WAIT_MS on the clock.
export async function detectCaptcha(tools: RobotTools, clock: WarmupClock, signal: AbortSignal, page: PageRead): Promise<boolean> {
  if (isGoogleSorryUrl(page.url)) return true;
  if (captchaFrame(await tools.listFrames()) !== undefined) return true;
  if (page.title.trim() !== CHALLENGE_TITLE) return false;
  const since = clock.now().getTime();
  while (clock.now().getTime() - since < CHALLENGE_WAIT_MS) {
    await clock.sleep(CHALLENGE_POLL_MS, signal);
    const again = await tools.readPage();
    if (again.title.trim() !== CHALLENGE_TITLE) return captchaFrame(await tools.listFrames()) !== undefined;
  }
  return true;
}

// The login wall rule: a visible password input, or a landing on a deny path
// that the robot did not ask for.
export function isLoginWall(passwordInput: boolean, requestedUrl: string, landedUrl: string, denyPhrases: readonly string[]): boolean {
  if (passwordInput) return true;
  return landedUrl !== requestedUrl && isDeniedPath(landedUrl, denyPhrases) && !isDeniedPath(requestedUrl, denyPhrases);
}

const PROXY_ERRORS = /^ERR_(PROXY|TUNNEL|SOCKS)_/;
const TIMED_OUT = "ERR_TIMED_OUT";

// The ERR_* name in a navigation failure, "timeout" for a load wait that ran
// out, or undefined when the error is no navigation failure.
export function navigationErrorName(error: unknown): string | undefined {
  const code = toolErrorCode(error);
  if (code === "timeout") return "timeout";
  if (code !== "navigation_failed") return undefined;
  const message = error instanceof Error ? error.message : String(error);
  return /\bERR_[A-Z0-9_]+/.exec(message)?.[0] ?? "ERR_FAILED";
}

// Counts the failed navigations in a row and names the stop they reach.
export class NavigationStreak {
  private failures: Array<{ host: string; name: string }> = [];

  success(): void {
    this.failures = [];
  }

  failure(host: string, name: string): WarmupStopReason | null {
    if (PROXY_ERRORS.test(name)) return "proxy_failed";
    const previous = this.failures.at(-1);
    this.failures.push({ host, name });
    if (name === TIMED_OUT && previous?.name === TIMED_OUT && previous.host !== host) return "proxy_failed";
    return this.failures.length >= NAVIGATION_FAILURES_TO_STOP ? "navigation_failed" : null;
  }
}
