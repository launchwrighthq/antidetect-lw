// One follower of a sync (window-synchronizer spec 2.5, 2.7, 2.8, D3, D6 to
// D9, D15, D19). A FIFO queue replays each leader action after the follower's
// own random delay, with its own target match, path and timing through the
// EngineController. A diverged or failed follower takes no further action.

import type { Point, TabId, TargetDescriptor } from "@antidetect/contracts";
import { actionable, Deadline, scrollDelta, ToolError, topViewport, type EngineController } from "@antidetect/mcp";
import { challengeCheck, pageCheck, samePage, type CheckResult } from "./followerChecks.ts";
import type {
  ClickAction,
  DivergeReason,
  DragAction,
  ErrorReason,
  FollowerSnapshot,
  FollowerStatus,
  HoverAction,
  ScrollAction,
  SyncAction,
  SyncJitter,
  TextAction,
} from "./syncTypes.ts";
import { focusRefusal, readFollowerFocus } from "./followerFocus.ts";
import { hitPoints, pickPoint, takesChildHits } from "./hitPoint.ts";
import { findTarget, tabBound, type TargetMatch } from "./targetLocators.ts";

export const LAG_MS = 5000;
export const LAG_QUEUE = 10;
export const PAGE_TAB_WAIT_MS = 5000;
const SCROLL_VARIATION = 0.1;
const TAB_POLL_MS = 100;

export interface FollowerRunnerDeps {
  profileId: string;
  name: string;
  controller: EngineController;
  random: () => number;
  jitter: () => SyncJitter;
  leaderUrl: () => string;
  // The active leader tab, read at Resync and Resume.
  leaderTab: () => TabId;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onChange: () => void;
  onActionStart?: (action: SyncAction, startedAt: number) => void;
  // Test hooks for the waits of 2.4, 2.5 and 2.8.
  pageTimeoutMs?: number;
  targetTimeoutMs?: number;
  tabWaitMs?: number;
}

export interface FollowerRunner {
  snapshot(): FollowerSnapshot;
  enqueue(action: SyncAction): void;
  mapTab(leaderTab: TabId, followerTab: TabId): void;
  // The follower tab of the leader tab that the last action ran in.
  mappedTab(): TabId | undefined;
  pageCheck(): Promise<void>;
  resync(): Promise<void>;
  resume(): Promise<void>;
  markError(reason: ErrorReason, detail?: string): void;
  diverge(reason: DivergeReason, detail?: string): void;
  setController(controller: EngineController): void;
  clear(): void;
}

interface Queued {
  action: SyncAction;
  // The leader time plus this follower's delay draw.
  due: number;
}

type FoundMatch = TargetMatch & { found: true };

// A replay step that cannot map the action: the follower diverges.
class Divergence extends Error {
  constructor(readonly reason: DivergeReason, detail: string) {
    super(detail);
  }
}

// Engine codes that 2.8 names as a divergence, not an error.
const DIVERGE_CODES: Record<string, DivergeReason> = {
  navigation_failed: "navigation_failed",
  no_history: "navigation_failed",
  no_such_tab: "tab_missing",
  out_of_viewport: "target_not_found",
  text_input_unavailable: "focus_lost",
};

function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createFollowerRunner(deps: FollowerRunnerDeps): FollowerRunner {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let controller = deps.controller;
  let status: "in_sync" | "diverged" | "error" = "in_sync";
  let reason: DivergeReason | ErrorReason | null = null;
  let detail: string | null = null;
  let queue: Queued[] = [];
  let lastAction: FollowerSnapshot["lastAction"] = null;
  let lastEnd = 0;
  let pumping = false;
  let generation = 0;
  let activeLeaderTab: TabId | null = null;
  const tabMap = new Map<TabId, TabId>();
  const knownTabs = new Set<TabId>();

  function setStatus(next: typeof status, why: typeof reason, text: string | null): void {
    status = next;
    reason = why;
    detail = text;
    if (next !== "in_sync") queue = [];
    deps.onChange();
  }

  function shownStatus(): FollowerStatus {
    if (status !== "in_sync") return status;
    const oldest = queue[0];
    if (queue.length > LAG_QUEUE || (oldest && now() - oldest.due > LAG_MS)) return "lagging";
    return "in_sync";
  }

  function draw(): number {
    const { minMs, maxMs } = deps.jitter();
    return minMs + deps.random() * Math.max(0, maxMs - minMs);
  }

  function enqueue(action: SyncAction): void {
    if (action.kind !== "closeTab") activeLeaderTab = action.leaderTab;
    if (status !== "in_sync") return forgetClosedTab(action);
    if (action.kind === "redacted") return;
    if (action.kind === "unsupported") {
      setStatus("diverged", "unsupported_action", `the leader opened a ${action.what === "drop" ? "file drop" : "file chooser"}`);
      return;
    }
    queue.push({ action, due: dueOf(action) });
    deps.onChange();
    void pump();
  }

  // A page tab is a check of the previous action, so it takes no delay. A text
  // run reaches the queue only when it closes, 1 s after its last key, so its
  // delay counts from then: from its first key, every draw of a long run lies
  // in the past and all followers would start it at once.
  function dueOf(action: SyncAction): number {
    if (action.kind === "pageTab") return action.at;
    if (action.kind === "text") return Math.max(action.at, now()) + draw();
    return action.at + draw();
  }

  // A follower that takes no action still follows the leader's tabs, so Resync
  // and Resume find the active one (D8, D15). Its own tabs stay as they are.
  function forgetClosedTab(action: SyncAction): void {
    if (action.kind === "closeTab") tabMap.delete(action.leaderTab);
  }

  async function pump(): Promise<void> {
    if (pumping) return;
    pumping = true;
    try {
      while (status === "in_sync" && queue.length > 0) await runNext();
    } finally {
      pumping = false;
    }
  }

  async function runNext(): Promise<void> {
    const head = queue[0]!;
    const turn = generation;
    const wait = Math.max(head.due, lastEnd) - now();
    if (wait > 0) await sleep(wait);
    if (turn !== generation || status !== "in_sync" || queue[0] !== head) return;
    queue.shift();
    const startedAt = now();
    lastAction = { kind: head.action.kind, at: startedAt };
    deps.onActionStart?.(head.action, startedAt);
    await guarded(turn, () => replay(head.action));
    lastEnd = now();
    deps.onChange();
  }

  // Runs one step and turns its failure into the status of 2.8. A result of a
  // generation that clear() ended changes nothing.
  async function guarded(turn: number, step: () => Promise<CheckResult>): Promise<boolean> {
    let result: CheckResult;
    try {
      result = await step();
    } catch (error) {
      if (turn !== generation || status !== "in_sync") return false;
      fail(error);
      return false;
    }
    if (turn !== generation || status !== "in_sync") return false;
    if (!result.ok) setStatus("diverged", result.reason, result.detail);
    return result.ok;
  }

  function fail(error: unknown): void {
    if (error instanceof Divergence) return setStatus("diverged", error.reason, error.message);
    const code = codeOf(error);
    const diverged = code === undefined ? undefined : DIVERGE_CODES[code];
    if (diverged) return setStatus("diverged", diverged, messageOf(error));
    if (code === "not_launched") return setStatus("error", "session_stopped", messageOf(error));
    if (code === "timeout") return setStatus("error", "timeout", messageOf(error));
    setStatus("error", "engine_error", code === undefined ? messageOf(error) : `${code}: ${messageOf(error)}`);
  }

  function tabFor(leaderTab: TabId): TabId {
    const tab = tabMap.get(leaderTab);
    if (tab === undefined) throw new Divergence("tab_missing", `no follower tab maps the leader tab ${leaderTab}`);
    return tab;
  }

  async function refreshTabs(): Promise<void> {
    const { tabs } = await controller.call("listTabs", {});
    for (const tab of tabs) knownTabs.add(tab.id);
  }

  async function replay(action: SyncAction): Promise<CheckResult> {
    if (action.kind === "pageTab") return mapPageTab(action.leaderTab);
    if (action.kind === "newTab") return openTab(action.leaderTab, action.url);
    const tab = tabFor(action.leaderTab);
    if (action.kind === "closeTab") return closeTab(action.leaderTab, tab);
    await refreshTabs();
    const pass = await replayOnTab(action, tab);
    return pass.ok ? challengeCheck(controller, tab) : pass;
  }

  async function replayOnTab(action: SyncAction, tab: TabId): Promise<CheckResult> {
    const options = { timeoutMs: deps.pageTimeoutMs, now, sleep };
    switch (action.kind) {
      case "click":
      case "doubleClick":
        return clickTarget(action, tab);
      case "drag":
        return dragTarget(action, tab);
      case "hover":
        return hoverTarget(action, tab);
      case "text":
        return typeText(action, tab);
      case "key":
        await controller.keyboard({ kind: "press", key: action.key, modifiers: action.modifiers, tab });
        return { ok: true };
      case "scroll":
        return scrollBy(action, tab);
      case "navigate":
        await controller.call("navigate", { url: action.url, tab });
        return pageCheck(controller, tab, action.url, options);
      case "history":
        await controller.call("goHistory", { action: action.action, tab });
        return pageCheck(controller, tab, action.url, options);
      case "pageNavigation":
        return pageCheck(controller, tab, action.url, options);
      default:
        throw new Error(`the follower runner has no replay for ${action.kind}`);
    }
  }

  async function matchOrDiverge(action: { target: ClickAction["target"] }, tab: TabId, missing: DivergeReason): Promise<FoundMatch> {
    if (!action.target) throw new Divergence(missing, "the leader gave no element under the pointer");
    const match = await findTarget(controller, tab, action.target, deps.targetTimeoutMs);
    if (!match.found) throw new Divergence(missing, match.reason);
    return match;
  }

  // The visible points of the match where the hit test lands on it, with no scroll.
  async function visibleHits(match: FoundMatch, d: TargetDescriptor, tab: TabId): Promise<Point[]> {
    const clip = match.state.clip;
    if (!clip) throw new Error(`the follower read no viewport clip for ${match.target.selector}`);
    return hitPoints(tabBound(controller, tab), match.target, match.box, clip, takesChildHits(d));
  }

  // A press point of 2.4: a hit point in view, else one after a human wheel
  // brings the box centre into view. null when no point takes the press.
  async function pressPoint(match: FoundMatch, d: TargetDescriptor, tab: TabId): Promise<Point | null> {
    let points = await visibleHits(match, d, tab);
    if (points.length === 0 && scrollDelta(match.box, match.state.clip!) !== undefined) {
      const scrolled = await scrollIntoView(match, tab);
      points = await visibleHits({ ...match, state: scrolled.state, box: scrolled.box }, d, tab);
    }
    return points.length === 0 ? null : pickPoint(points, deps.random);
  }

  async function scrollIntoView(match: FoundMatch, tab: TabId): Promise<{ state: FoundMatch["state"]; box: FoundMatch["box"] }> {
    try {
      return await actionable(tabBound(controller, tab), match.target, new Deadline(deps.targetTimeoutMs ?? 3000));
    } catch (error) {
      // The match left the page between the search and the aim.
      if (!(error instanceof ToolError) || error.code !== "timeout") throw error;
      throw new Divergence("target_not_found", error.message);
    }
  }

  async function pressOrDiverge(action: { target: TargetDescriptor | null }, tab: TabId): Promise<Point> {
    const match = await matchOrDiverge(action, tab, "target_not_found");
    const point = await pressPoint(match, action.target!, tab);
    if (point) return point;
    throw new Divergence("target_not_found", `no visible point of ${match.target.selector} takes the press; another element covers it`);
  }

  async function clickTarget(action: ClickAction, tab: TabId): Promise<CheckResult> {
    // The engine captures no input in the popup of a <select>, so the leader's
    // choice never reaches the core. A click would leave the follower's popup open.
    if (action.target?.tag === "select" && action.target.role === "combobox") {
      throw new Divergence("unsupported_action", "the leader opened a dropdown list, and the sync cannot read its choice; pick the same entry here, then Resume");
    }
    const point = await pressOrDiverge(action, tab);
    await controller.pointAt({ kind: action.kind, ...point, button: action.button, modifiers: action.modifiers, tab });
    return { ok: true };
  }

  async function dragTarget(action: DragAction, tab: TabId): Promise<CheckResult> {
    const from = await pressOrDiverge(action, tab);
    const to = { toX: from.x + action.deltaX, toY: from.y + action.deltaY };
    await controller.pointAt({ kind: "drag", ...from, ...to, button: action.button, tab });
    return { ok: true };
  }

  // A hover that the follower cannot place is skipped and never diverges (2.5).
  async function hoverTarget(action: HoverAction, tab: TabId): Promise<CheckResult> {
    const match = await findTarget(controller, tab, action.target, deps.targetTimeoutMs);
    if (!match.found) return { ok: true };
    let point: Point | null;
    try {
      point = await pressPoint(match, action.target, tab);
    } catch (error) {
      if (error instanceof Divergence || codeOf(error) === "out_of_viewport") return { ok: true };
      throw error;
    }
    if (point) await moveOrSkip(point, tab);
    return { ok: true };
  }

  // A hover on a touch profile, or a point that left the view, is skipped.
  async function moveOrSkip(point: { x: number; y: number }, tab: TabId): Promise<void> {
    try {
      await controller.pointAt({ kind: "move", ...point, tab });
    } catch (error) {
      const code = codeOf(error);
      if (code !== "hover_not_supported_on_touch" && code !== "out_of_viewport") throw error;
    }
  }

  // The focus check of 2.5 runs before every text run: the follower never
  // types into a field that the leader did not type into.
  async function typeText(action: TextAction, tab: TabId): Promise<CheckResult> {
    if (action.focus === "click" && action.target) {
      const match = await findTarget(controller, tab, action.target, deps.targetTimeoutMs);
      if (!match.found) throw new Divergence("focus_lost", match.reason);
      if (match.state.focused !== true) throw new Divergence("focus_lost", "the element of the leader's last click has no focus");
    } else {
      const refusal = focusRefusal(action.focus === "click" ? "unknown" : action.focus, await readFollowerFocus(controller, tab));
      if (refusal !== null) throw new Divergence("focus_lost", refusal);
    }
    await controller.keyboard({ kind: "type", text: action.text, tab });
    return { ok: true };
  }

  async function scrollBy(action: ScrollAction, tab: TabId): Promise<CheckResult> {
    const factor = 1 + (deps.random() * 2 - 1) * SCROLL_VARIATION;
    const match = action.target ? await findTarget(controller, tab, action.target, deps.targetTimeoutMs) : undefined;
    const hits = match?.found ? await visibleHits(match, action.target!, tab) : [];
    if (hits.length > 0) {
      await moveOrSkip(pickPoint(hits, deps.random), tab);
    } else {
      const viewport = await topViewport(tabBound(controller, tab));
      await moveOrSkip({ x: viewport.width / 2, y: viewport.height / 2 }, tab);
    }
    const deltaX = Math.round(action.deltaX * factor);
    const deltaY = Math.round(action.deltaY * factor);
    await controller.call("scroll", { deltaX, deltaY, humanInput: true, tab });
    return { ok: true };
  }

  function claim(leaderTab: TabId, followerTab: TabId): TabId {
    tabMap.set(leaderTab, followerTab);
    knownTabs.add(followerTab);
    return followerTab;
  }

  async function openTab(leaderTab: TabId, url: string | null): Promise<CheckResult> {
    const { tab } = await controller.call("newTab", url === null ? { window: false } : { url, window: false });
    return challengeCheck(controller, claim(leaderTab, tab.id));
  }

  async function closeTab(leaderTab: TabId, tab: TabId): Promise<CheckResult> {
    await controller.call("closeTab", { tab });
    tabMap.delete(leaderTab);
    return { ok: true };
  }

  // Waits for a follower tab that no earlier listTabs saw (2.5, D15).
  async function mapPageTab(leaderTab: TabId): Promise<CheckResult> {
    const end = now() + (deps.tabWaitMs ?? PAGE_TAB_WAIT_MS);
    const mapped = new Set(tabMap.values());
    for (;;) {
      const { tabs } = await controller.call("listTabs", {});
      const fresh = tabs.find((tab) => !knownTabs.has(tab.id) && !mapped.has(tab.id));
      if (fresh) return challengeCheck(controller, claim(leaderTab, fresh.id));
      if (now() >= end) return { ok: false, reason: "tab_missing", detail: "the page opened no tab in the follower within 5 s" };
      await sleep(TAB_POLL_MS);
    }
  }

  // The follower tab of the active leader tab for Resync and Resume (2.8, D15).
  // A mapped tab that still lists wins. Else Resync opens a new tab, and Resume
  // takes a tab the person opened by hand: one on the leader page, else the
  // active one, else the newest.
  async function tabToCheck(leaderTab: TabId, url: string, openNew: boolean): Promise<TabId | undefined> {
    const { tabs } = await controller.call("listTabs", {});
    const mapped = tabMap.get(leaderTab);
    if (mapped !== undefined && tabs.some((tab) => tab.id === mapped)) return mapped;
    tabMap.delete(leaderTab);
    if (openNew) {
      const { tab } = await controller.call("newTab", { window: false });
      return claim(leaderTab, tab.id);
    }
    const taken = new Set(tabMap.values());
    const opened = tabs.filter((tab) => !knownTabs.has(tab.id) && !taken.has(tab.id));
    const pick = opened.find((tab) => samePage(tab.url, url)) ?? opened.find((tab) => tab.active) ?? opened.at(-1);
    return pick === undefined ? undefined : claim(leaderTab, pick.id);
  }

  // The page check of resync, resume and a sync-wide resume. A pass returns
  // the follower to in_sync, a failure diverges it with the new reason.
  async function checkCurrentPage(navigate: boolean): Promise<void> {
    generation += 1;
    queue = [];
    const turn = generation;
    const leaderTab = deps.leaderTab();
    activeLeaderTab = leaderTab;
    status = "in_sync";
    const passed = await guarded(turn, async () => {
      const url = deps.leaderUrl();
      const tab = await tabToCheck(leaderTab, url, navigate);
      if (tab === undefined) return { ok: false, reason: "tab_missing", detail: "no follower tab maps the active leader tab, and none was opened by hand" };
      if (navigate) await controller.call("navigate", { url, tab });
      const page = await pageCheck(controller, tab, url, { timeoutMs: deps.pageTimeoutMs, now, sleep });
      return page.ok ? challengeCheck(controller, tab) : page;
    });
    lastEnd = now();
    if (passed) setStatus("in_sync", null, null);
  }

  return {
    snapshot: () => ({
      profileId: deps.profileId,
      name: deps.name,
      status: shownStatus(),
      reason,
      detail,
      queued: queue.length,
      lagMs: queue[0] ? Math.max(0, Math.round(now() - queue[0].due)) : 0,
      lastAction,
    }),
    enqueue,
    mapTab(leaderTab, followerTab) {
      tabMap.set(leaderTab, followerTab);
      knownTabs.add(followerTab);
      activeLeaderTab ??= leaderTab;
    },
    mappedTab: () => (activeLeaderTab === null ? undefined : tabMap.get(activeLeaderTab)),
    async pageCheck() {
      if (status === "in_sync") await checkCurrentPage(false);
    },
    resync: () => checkCurrentPage(true),
    resume: () => checkCurrentPage(false),
    markError: (why, text) => setStatus("error", why, text ?? null),
    diverge: (why, text) => setStatus("diverged", why, text ?? null),
    setController(next) {
      controller = next;
      // A restarted engine has new tab ids, so every old mapping is stale.
      knownTabs.clear();
      tabMap.clear();
      activeLeaderTab = null;
    },
    clear() {
      generation += 1;
      queue = [];
      deps.onChange();
    },
  };
}
