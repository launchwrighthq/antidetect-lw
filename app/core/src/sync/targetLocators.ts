// Find the leader's target element again in a follower (window-synchronizer
// spec 2.4, D3). The descriptor gives locator candidates in a fixed order, and
// the first one that resolves to a visible element in the matching frame wins.

import type { Box, EngineMethod, EngineParams, TabId, TargetDescriptor } from "@antidetect/contracts";
import {
  Deadline,
  inspect,
  ToolArgumentError,
  visibleBox,
  type ElementState,
  type EngineController,
  type LocatorTarget,
} from "@antidetect/mcp";
import { samePage } from "./followerChecks.ts";

export const FIND_TARGET_TIMEOUT_MS = 3000;
const FIND_POLL_MS = 100;

// An id with a run of 6 or more digits is likely generated per page load.
const GENERATED_ID = /\d{6,}/;

// The profile-wide methods of engine-ipc.md "Tabs"; every other method takes
// the optional tab.
const UNTABBED = new Set<string>([
  "launch", "close", "readFingerprint", "getCookies", "setCookies", "clearCookies", "listTabs", "newTab", "closeTab",
  "startInputCapture", "readInputEvents", "stopInputCapture", "getWindowBounds", "setWindowBounds",
]);

export function cssIdent(value: string): string {
  return value.replace(/[^\w-]/g, (char) => `\\${char}`).replace(/^(-?)(\d)/, (_, dash: string, digit: string) => `${dash}\\3${digit} `);
}

function cssString(value: string): string {
  return JSON.stringify(value);
}

export function locatorCandidates(d: TargetDescriptor): LocatorTarget[] {
  const out: LocatorTarget[] = [];
  if (d.role && d.name) out.push({ selector: `role=${d.role}[name=${cssString(d.name)} s]`, nth: d.nth });
  if (d.id && !GENERATED_ID.test(d.id)) out.push({ selector: `css=#${cssIdent(d.id)}`, nth: 0 });
  if (d.testId) out.push({ selector: `css=[data-testid=${cssString(d.testId)}]`, nth: 0 });
  if (d.text) out.push({ selector: `css=${d.tag}`, hasText: d.text, nth: 0 });
  if (d.cssPath) out.push({ selector: `css=${d.cssPath}`, nth: 0 });
  return out;
}

// A controller whose every tab-scoped call goes to one tab, so the locator
// code of app/mcp, which names no tab, drives the follower's mapped tab.
export function tabBound(controller: EngineController, tab: TabId): EngineController {
  return {
    call<M extends EngineMethod>(method: M, params: EngineParams<M>) {
      const scoped = UNTABBED.has(method) || (params as { tab?: TabId }).tab !== undefined ? params : { ...params, tab };
      return controller.call(method, scoped as EngineParams<M>);
    },
    pointAt: (action) => controller.pointAt({ ...action, tab: action.tab ?? tab }),
    keyboard: (action) => controller.keyboard({ ...action, tab: action.tab ?? tab }),
  };
}

export type TargetMatch =
  | { found: true; target: LocatorTarget; state: ElementState; box: Box }
  | { found: false; reason: string };

// undefined is the main frame; null is no matching frame.
async function followerFrame(controller: EngineController, d: TargetDescriptor): Promise<string | undefined | null> {
  const { frames } = await controller.call("listFrames", {});
  const [main, ...children] = frames;
  if (main && samePage(main.url, d.frameUrl)) return undefined;
  const byUrl = children.find((frame) => samePage(frame.url, d.frameUrl));
  if (byUrl) return byUrl.frameId;
  // The main frame has the name "", so an unnamed frame falls back to it.
  const byName = frames.find((frame) => frame.name === d.frameName);
  if (!byName) return null;
  return byName === main ? undefined : byName.frameId;
}

function describe(target: LocatorTarget | undefined): string {
  if (!target) return "the leader element gave no locator";
  const filter = target.hasText === undefined ? "" : ` with text ${JSON.stringify(target.hasText)}`;
  return `no visible match for ${target.selector}${filter} (match ${target.nth})`;
}

export async function findTarget(
  controller: EngineController,
  tab: TabId,
  d: TargetDescriptor,
  timeoutMs = FIND_TARGET_TIMEOUT_MS,
): Promise<TargetMatch> {
  const bound = tabBound(controller, tab);
  const deadline = new Deadline(timeoutMs);
  const candidates = locatorCandidates(d);
  const bad = new Set<LocatorTarget>();
  for (;;) {
    const frameId = await followerFrame(bound, d);
    if (frameId !== null) {
      for (const candidate of candidates) {
        if (bad.has(candidate)) continue;
        const target = frameId === undefined ? candidate : { ...candidate, frameId };
        const state = await inspectCandidate(bound, target, bad, candidate);
        const box = state === undefined ? undefined : visibleBox(state);
        if (state && box) return { found: true, target, state, box };
      }
    }
    if (deadline.passed()) {
      return { found: false, reason: frameId === null ? `no follower frame matches ${d.frameUrl}` : describe(candidates[0]) };
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(FIND_POLL_MS, deadline.remaining())));
  }
}

// A selector that the page cannot parse, such as a cssPath with a tag the
// follower's DOM rejects, drops out of the candidates for this search.
async function inspectCandidate(
  controller: EngineController,
  target: LocatorTarget,
  bad: Set<LocatorTarget>,
  candidate: LocatorTarget,
): Promise<ElementState | undefined> {
  try {
    return await inspect(controller, target);
  } catch (error) {
    if (!(error instanceof ToolArgumentError)) throw error;
    bad.add(candidate);
    return undefined;
  }
}
