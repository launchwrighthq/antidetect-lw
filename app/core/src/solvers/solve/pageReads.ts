// Typed reads of a tab for the built-in solver and the success checks. Every
// script read runs in the isolated world.

import type { EvaluateResult, FrameInfo, LoadState } from "@antidetect/contracts";
import { EngineCallError } from "@antidetect/engine-host";
import { CHALLENGE_TITLE } from "../../warmup/pageChecks.ts";
import type { Challenge, SolverContext } from "../types.ts";
import { PAGE_STATE_SCRIPT } from "./readScripts.ts";

export type TabContext = Pick<SolverContext, "automation" | "tabId" | "log">;

export async function listFrames(ctx: TabContext): Promise<FrameInfo[]> {
  return (await ctx.automation.direct("listFrames", { tab: ctx.tabId })).frames;
}

export function readLoadState(ctx: TabContext): Promise<LoadState> {
  return ctx.automation.direct("readLoadState", { tab: ctx.tabId });
}

// The frame that holds the response fields of a widget frame: its parent, or
// undefined when that parent is the main frame or the frame is unknown.
export function hostFrameId(frames: readonly FrameInfo[], widgetFrameId: string | undefined): string | undefined {
  const parent = frames.find((frame) => frame.frameId === widgetFrameId)?.parentFrameId;
  return parent === undefined || parent === frames[0]?.frameId ? undefined : parent;
}

function answerOf(result: EvaluateResult): string {
  return result.ok ? JSON.stringify(result.json) : `error ${result.error ?? "unknown"}`;
}

// A read whose script fails, as during a navigation, counts as false. A gone
// frame (no_such_frame) also counts as false.
export async function readFlag(ctx: TabContext, what: string, script: string, frameId?: string): Promise<boolean> {
  let result: EvaluateResult;
  try {
    result = await ctx.automation.evaluate(script, "isolated", frameId === undefined ? { tab: ctx.tabId } : { tab: ctx.tabId, frameId });
  } catch (error) {
    if (error instanceof EngineCallError && error.code === "no_such_frame") return false;
    throw error;
  }
  if (result.ok && typeof result.json === "boolean") return result.json;
  ctx.log.warn(`captcha read ${what} on tab ${ctx.tabId} gave ${answerOf(result)}; read as false`);
  return false;
}

// The page URL without its fragment and the __cf_chl_ parameters that the
// challenge script adds while it runs.
export function challengeUrl(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  for (const name of [...parsed.searchParams.keys()]) if (name.startsWith("__cf_chl_")) parsed.searchParams.delete(name);
  return parsed.toString();
}

// true when the top frame has a new title or URL (2.6). A failed read is false.
export async function leftChallenge(ctx: TabContext, challenge: Challenge): Promise<boolean> {
  const result = await ctx.automation.evaluate(PAGE_STATE_SCRIPT, "isolated", { tab: ctx.tabId });
  if (!result.ok || !Array.isArray(result.json) || result.json.length !== 2) {
    ctx.log.warn(`captcha read page state on tab ${ctx.tabId} gave ${answerOf(result)}; read as still on the challenge`);
    return false;
  }
  const [title, href] = result.json as unknown[];
  if (typeof title !== "string" || typeof href !== "string") return false;
  return title.trim() !== CHALLENGE_TITLE || challengeUrl(href) !== challengeUrl(challenge.pageUrl);
}

export async function cfClearance(ctx: TabContext, pageUrl: string): Promise<string | undefined> {
  const cookies = await ctx.automation.getCookies([pageUrl]);
  return cookies.find((cookie) => cookie.name === "cf_clearance")?.value;
}

const RECAPTCHA_HOSTS = new Set(["www.google.com", "www.recaptcha.net"]);

// A visible reCAPTCHA image grid frame (2.6).
export function imageGridVisible(frames: readonly FrameInfo[]): boolean {
  return frames.some((frame) => {
    if (!frame.visible) return false;
    const url = URL.parse(frame.url);
    return url !== null && RECAPTCHA_HOSTS.has(url.hostname) && /^\/recaptcha\/(api2|enterprise)\/bframe/.test(url.pathname);
  });
}

export function frameVisible(frames: readonly FrameInfo[], frameId: string | undefined): boolean {
  return frames.some((frame) => frame.frameId === frameId && frame.visible);
}

// The navigation count and URL of the top frame at one moment.
export interface PageMark {
  navigationCount: number;
  url: string;
}

export function navigatedSince(mark: PageMark, now: LoadState): boolean {
  return now.navigationCount > mark.navigationCount || challengeUrl(now.url) !== challengeUrl(mark.url);
}
