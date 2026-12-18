// The DetectFn of spec 2.3 and 2.4. detectChallenges runs the detector script
// only on a candidate tab: a captcha frame, a recipe host or the challenge
// title. scanChallenges always runs it, for an on-demand read such as the
// captcha_state tool. Only a script run finds the kinds with no frame signal:
// GeeTest, AWS WAF and reCAPTCHA v3.
//
// On the Cloudflare challenge page the Turnstile frame of the page becomes the
// frameId and box of the one cloudflare-challenge challenge, so the built-in
// solver can click it. An invisible reCAPTCHA or hCaptcha counts only while its
// image grid shows: before that, a provider token would only fire the site's own submit.

import type { FrameInfo } from "@antidetect/contracts";
import { CHALLENGE_TITLE, captchaFrame, frameShown } from "../../warmup/pageChecks.ts";
import type { Challenge, ChallengeOptions, DetectContext, DetectFn } from "../types.ts";
import { listTabFrames, scanFrame, type FrameReport, type WidgetAttributes } from "./frameScan.ts";
import { frameSignal, type FrameSignal } from "./frameSignals.ts";
import { recipeOnHost } from "./recipes.ts";

interface Hit {
  frame: FrameInfo;
  signal: FrameSignal;
}

type ChallengeBase = Pick<Challenge, "tabId" | "host" | "pageUrl">;

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.toLowerCase() : "";
}

function definedOnly(options: ChallengeOptions): ChallengeOptions {
  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) as ChallengeOptions;
}

function challengeOf(base: ChallengeBase, kind: Challenge["kind"], extra: Partial<Challenge> = {}): Challenge {
  const challenge: Challenge = { ...base, kind, options: definedOnly(extra.options ?? {}) };
  if (extra.frameId !== undefined) challenge.frameId = extra.frameId;
  if (extra.siteKey !== undefined) challenge.siteKey = extra.siteKey;
  if (extra.recipe !== undefined) challenge.recipe = extra.recipe;
  if (extra.box !== undefined) challenge.box = extra.box;
  return challenge;
}

// The widget frames a person can answer now, in document order.
function widgetHits(frames: readonly FrameInfo[]): Hit[] {
  const hits: Hit[] = [];
  const grids: Hit[] = [];
  for (const frame of frames) {
    const signal = frame.parentFrameId === undefined ? undefined : frameSignal(frame.url);
    if (signal) (signal.role === "grid" ? grids : hits).push({ frame, signal });
  }
  const gridShown = ({ kind, siteKey }: FrameSignal) =>
    grids.some((grid) => grid.frame.visible && grid.signal.kind === kind && (grid.signal.siteKey ?? siteKey) === siteKey);
  const arkoseFrames = new Set(hits.filter((hit) => hit.signal.kind === "arkose").map((hit) => hit.frame.frameId));
  return hits.filter(({ frame, signal }) => {
    if (signal.kind === "arkose" && arkoseFrames.has(frame.parentFrameId ?? "")) return false;
    if (signal.options.invisible) return gridShown(signal);
    return frameShown(frame, frames);
  });
}

async function showsChallengeTitle(ctx: DetectContext): Promise<boolean> {
  const tabs = await ctx.automation.listTabs();
  ctx.signal.throwIfAborted();
  return tabs.find((tab) => tab.id === ctx.tabId)?.title.trim() === CHALLENGE_TITLE;
}

// The widget attributes of the element that owns this frame, matched by site key or by order.
function ownerAttributes(attributes: readonly WidgetAttributes[], siblings: readonly Hit[], hit: Hit): WidgetAttributes {
  const key = hit.signal.siteKey;
  const byKey = key === undefined ? undefined : attributes.find((entry) => entry.sitekey === key);
  if (byKey) return byKey;
  return (attributes.length === siblings.length ? attributes[siblings.indexOf(hit)] : undefined) ?? {};
}

function widgetChallenge(base: ChallengeBase, hit: Hit, siblings: readonly Hit[], owner: FrameReport | undefined): Challenge {
  const { frame, signal } = hit;
  const at = { frameId: frame.frameId, ...(frame.box ? { box: frame.box } : {}) };
  if (signal.kind === "turnstile") {
    const attributes = ownerAttributes(owner?.turnstile ?? [], siblings, hit);
    const options = { action: attributes.action, cdata: attributes.cdata };
    return challengeOf(base, signal.kind, { ...at, siteKey: attributes.sitekey ?? signal.siteKey, options });
  }
  if (signal.kind === "recaptcha-v2") {
    const attributes = (owner?.recaptcha ?? []).find((entry) => entry.sitekey === signal.siteKey) ?? {};
    return challengeOf(base, signal.kind, { ...at, siteKey: signal.siteKey, options: { ...signal.options, dataS: attributes.s } });
  }
  if (signal.kind === "hcaptcha") {
    const siteKey = signal.siteKey ?? ownerAttributes(owner?.hcaptcha ?? [], siblings, hit).sitekey;
    return challengeOf(base, signal.kind, { ...at, siteKey, options: signal.options });
  }
  return challengeOf(base, signal.kind, { ...at, siteKey: signal.siteKey, options: signal.options });
}

function reportChallenges(base: ChallengeBase, main: FrameReport, reports: ReadonlyMap<FrameInfo, FrameReport>, solved: readonly Challenge[]): Challenge[] {
  const out: Challenge[] = [];
  for (const [frame, report] of reports) {
    for (const hit of report.images) {
      const frameId = frame.parentFrameId === undefined ? undefined : frame.frameId;
      out.push(challengeOf(base, "image-text", { frameId, recipe: hit.recipe, box: hit.image }));
    }
  }
  if (main.awsWaf) out.push(challengeOf(base, "aws-waf"));
  if (main.geetest) out.push(challengeOf(base, "geetest"));
  const v2Keys = new Set(solved.filter((challenge) => challenge.kind === "recaptcha-v2").map((challenge) => challenge.siteKey));
  for (const siteKey of new Set(main.recaptchaV3Keys)) {
    if (!v2Keys.has(siteKey)) out.push(challengeOf(base, "recaptcha-v3", { siteKey }));
  }
  return out;
}

async function scanFrames(ctx: DetectContext, frames: readonly FrameInfo[]): Promise<Map<FrameInfo, FrameReport>> {
  const reports = new Map<FrameInfo, FrameReport>();
  for (const frame of new Set(frames)) {
    const report = await scanFrame(ctx, frame);
    if (report) reports.set(frame, report);
  }
  return reports;
}

async function detect(ctx: DetectContext, always: boolean): Promise<Challenge[]> {
  const frames = await listTabFrames(ctx);
  const main = frames.find((frame) => frame.parentFrameId === undefined);
  if (main === undefined) throw new Error(`listFrames of tab ${ctx.tabId} returned no main frame`);
  let hits = widgetHits(frames);
  const recipeFrames = frames.filter((frame) => (frame === main || frame.visible) && recipeOnHost(hostOf(frame.url)));
  const candidate = hits.length > 0 || recipeFrames.length > 0 || captchaFrame(frames) !== undefined;
  if (!always && !candidate && !(await showsChallengeTitle(ctx))) return [];

  const byId = new Map(frames.map((frame) => [frame.frameId, frame]));
  const owners = hits.map((hit) => byId.get(hit.frame.parentFrameId ?? "")).filter((frame) => frame !== undefined);
  const reports = await scanFrames(ctx, [main, ...owners, ...recipeFrames]);
  const mainReport = reports.get(main) as FrameReport;
  const base: ChallengeBase = { tabId: ctx.tabId, host: hostOf(main.url), pageUrl: main.url };

  const challenges: Challenge[] = [];
  if (mainReport.cfChallenge) {
    const widget = hits.find((hit) => hit.signal.kind === "turnstile" && hit.frame.parentFrameId === main.frameId);
    challenges.push(challengeOf(base, "cloudflare-challenge", widget ? { frameId: widget.frame.frameId, box: widget.frame.box } : {}));
    hits = hits.filter((hit) => !(hit.signal.kind === "turnstile" && hit.frame.parentFrameId === main.frameId));
  }
  for (const hit of hits) {
    const siblings = hits.filter((other) => other.signal.kind === hit.signal.kind && other.frame.parentFrameId === hit.frame.parentFrameId);
    const owner = reports.get(byId.get(hit.frame.parentFrameId ?? "") ?? main);
    challenges.push(widgetChallenge(base, hit, siblings, owner));
  }
  return [...challenges, ...reportChallenges(base, mainReport, reports, challenges)];
}

export const detectChallenges: DetectFn = (ctx) => detect(ctx, false);

export const scanChallenges: DetectFn = (ctx) => detect(ctx, true);
