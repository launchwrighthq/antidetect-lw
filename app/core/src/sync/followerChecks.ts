// The checks after a follower action (window-synchronizer spec 2.8, D7, D9).
// The page check waits for load, then for the same origin and path as the
// leader, up to 30 s. The challenge check looks for a visible frame from a
// challenge origin.

import type { LoadState, TabId } from "@antidetect/contracts";
import type { EngineController } from "@antidetect/mcp";
import { isChallengeUrl } from "./challengeOrigins.ts";
import type { DivergeReason } from "./syncTypes.ts";

export const PAGE_CHECK_TIMEOUT_MS = 30000;
const PAGE_POLL_MS = 250;

export type CheckResult = { ok: true } | { ok: false; reason: DivergeReason; detail: string };

export interface PageCheckOptions {
  timeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const PASS: CheckResult = { ok: true };

// Query and fragment differ per account, so only origin and path count.
export function samePage(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return left.origin === right.origin && left.pathname === right.pathname;
  } catch {
    // An unparsable URL, such as an empty frame URL, matches only itself.
    return a === b;
  }
}

export function pagePart(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

export async function pageCheck(
  controller: EngineController,
  tab: TabId,
  expectedUrl: string,
  options: PageCheckOptions = {},
): Promise<CheckResult> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? PAGE_CHECK_TIMEOUT_MS;
  const end = now() + timeoutMs;
  let state: LoadState;
  try {
    state = await controller.call("waitForLoadState", { state: "load", timeoutMs, tab });
  } catch (error) {
    if (codeOf(error) !== "timeout") throw error;
    return pageTimeout(timeoutMs);
  }
  const reached = (s: LoadState) => s.phase === "load" && samePage(s.url, expectedUrl);
  while (!reached(state) && now() < end) {
    await sleep(Math.min(PAGE_POLL_MS, Math.max(0, end - now())));
    state = await controller.call("readLoadState", { tab });
  }
  if (reached(state)) return PASS;
  if (state.phase !== "load") return pageTimeout(timeoutMs);
  if (state.lastNetError !== undefined) {
    return { ok: false, reason: "navigation_failed", detail: `the navigation failed with ${state.lastNetError}` };
  }
  return { ok: false, reason: "page_mismatch", detail: `the follower is on ${pagePart(state.url)}, the leader on ${pagePart(expectedUrl)}` };
}

function pageTimeout(timeoutMs: number): CheckResult {
  return { ok: false, reason: "page_timeout", detail: `the page did not load within ${timeoutMs} ms` };
}

export async function challengeCheck(controller: EngineController, tab: TabId): Promise<CheckResult> {
  const { frames } = await controller.call("listFrames", { tab });
  const challenge = frames.find((frame) => frame.visible && isChallengeUrl(frame.url));
  if (!challenge) return PASS;
  return { ok: false, reason: "challenge", detail: `a challenge from ${challenge.origin} waits for the person` };
}
