// Follower replay with three fake engines (window-synchronizer spec 2.5, 2.7,
// D3, D5, D6, D15).

import { describe, expect, it } from "vitest";
import type { Gesture, PointerInputEvent } from "@antidetect/contracts";
import { ActionBuilder } from "../../src/sync/actionBuilder.ts";
import { createFollowerRunner, type FollowerRunner } from "../../src/sync/followerRunner.ts";
import type { SyncAction, SyncJitter } from "../../src/sync/syncTypes.ts";
import { descriptor, ev, mulberry32, PAGE_URL, startFakeProfile, until, type FakeProfile } from "./syncHarness.ts";

const JITTER: SyncJitter = { minMs: 60, maxMs: 400 };

interface Follower {
  profile: FakeProfile;
  runner: FollowerRunner;
  starts: Array<{ action: SyncAction; startedAt: number }>;
}

// A clock per follower that a sleep moves forward, so a start time is the
// planned start with no event loop delay of the other followers in it.
function virtualClock(start: number): { now: () => number; sleep: (ms: number) => Promise<void> } {
  let clock = start;
  return { now: () => clock, sleep: async (ms) => void (clock += ms) };
}

async function followers(count: number, url = PAGE_URL, tabWaitMs?: number, clockAt?: number): Promise<Follower[]> {
  const out: Follower[] = [];
  for (let index = 0; index < count; index += 1) {
    const profile = await startFakeProfile(index + 1, url);
    const starts: Follower["starts"] = [];
    const runner = createFollowerRunner({
      ...(clockAt === undefined ? {} : virtualClock(clockAt)),
      profileId: `p${index + 1}`,
      name: `Profile ${index + 1}`,
      controller: profile.controller,
      random: mulberry32(100 + index),
      jitter: () => JITTER,
      leaderUrl: () => url,
      leaderTab: () => "L1",
      onChange: () => {},
      onActionStart: (action, startedAt) => starts.push({ action, startedAt }),
      targetTimeoutMs: 1000,
      pageTimeoutMs: 1000,
      tabWaitMs,
    });
    runner.mapTab("L1", profile.firstTab);
    out.push({ profile, runner, starts });
  }
  return out;
}

function pointerGestures(profile: FakeProfile): Array<{ ref?: string; gesture: Extract<Gesture, { type: "pointer" }> }> {
  return profile.engine.inputEvents
    .filter((event) => event.type === "gesture" && event.gesture?.type === "pointer")
    .map((event) => ({ ref: event.ref, gesture: event.gesture as Extract<Gesture, { type: "pointer" }> }));
}

const idle = (follower: Follower) => follower.runner.snapshot().queued === 0 && follower.starts.length > 0;

describe("follower replay", () => {
  it("sends one human click to e2 in each follower, each with its own path and delay inside the range", async () => {
    const at = Date.now();
    const group = await followers(3, PAGE_URL, undefined, at);
    const builder = new ActionBuilder();
    builder.push(ev.down(at, 40, 80, descriptor()));
    builder.push(ev.up(at + 60, 41, 80));
    const [click] = builder.tick(at + 600);
    expect(click?.kind).toBe("click");
    for (const follower of group) follower.runner.enqueue(click!);
    for (const follower of group) await until(() => idle(follower) && pointerGestures(follower.profile).length > 0, "the click");
    await until(() => group.every((follower) => follower.runner.snapshot().lastAction !== null), "every start");

    const paths = group.map((follower) => {
      const clicks = pointerGestures(follower.profile).filter((entry) => entry.gesture.pointer.kind === "click");
      expect(clicks).toHaveLength(1);
      expect(clicks[0]!.ref).toBe("e2");
      expect(clicks[0]!.gesture.pointer.path.length).toBeGreaterThan(5);
      return JSON.stringify(clicks[0]!.gesture.pointer.path);
    });
    expect(new Set(paths).size).toBe(3);

    const delays = group.map((follower) => follower.starts[0]!.startedAt - at);
    for (const delay of delays) {
      expect(delay).toBeGreaterThanOrEqual(JITTER.minMs);
      expect(delay).toBeLessThanOrEqual(JITTER.maxMs);
    }
    expect(new Set(delays).size).toBe(3);
    for (const follower of group) expect(follower.runner.snapshot()).toMatchObject({ status: "in_sync", reason: null, queued: 0 });
  });

  it("opens and closes the leader's tabs in each follower with the tab map", async () => {
    const group = await followers(2);
    const at = Date.now();
    const actions: SyncAction[] = [
      { kind: "newTab", at, leaderTab: "L2", url: null },
      { kind: "navigate", at: at + 10, leaderTab: "L2", url: `${PAGE_URL}form` },
    ];
    for (const follower of group) for (const action of actions) follower.runner.enqueue(action);
    for (const follower of group) await until(() => follower.starts.length === 2 && follower.runner.snapshot().queued === 0, "the new tab");
    await new Promise((resolve) => setTimeout(resolve, 100));
    for (const follower of group) {
      const { tabs } = await follower.profile.controller.call("listTabs", {});
      expect(tabs.map((tab) => tab.url)).toEqual([PAGE_URL, `${PAGE_URL}form`]);
      expect(follower.runner.snapshot().status).toBe("in_sync");
      follower.runner.enqueue({ kind: "closeTab", at: Date.now(), leaderTab: "L2" });
    }
    for (const follower of group) {
      await until(() => follower.starts.length === 3 && follower.runner.snapshot().queued === 0, "the close");
      await until(() => follower.profile.engine.listTabs().tabs.length === 1, "one tab left");
      expect(follower.runner.snapshot().status).toBe("in_sync");
    }
  });

  it("maps a tab that the page opens within 5 s, else diverges with tab_missing", async () => {
    const [opener] = await followers(1, `${PAGE_URL}opener`);
    const link = descriptor({ role: "link", name: "Open in new tab", tag: "a", frameUrl: `${PAGE_URL}opener`, editable: false });
    const at = Date.now();
    opener!.runner.enqueue({ kind: "click", at, leaderTab: "L1", button: "left", modifiers: [], target: link });
    opener!.runner.enqueue({ kind: "pageTab", at: at + 5, leaderTab: "L3", openerTab: "L1" });
    opener!.runner.enqueue({ kind: "pageNavigation", at: at + 10, leaderTab: "L3", url: `${PAGE_URL}popup` });
    await until(() => opener!.starts.length === 3 && opener!.runner.snapshot().queued === 0, "the page tab");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(opener!.runner.snapshot()).toMatchObject({ status: "in_sync", reason: null });
    expect(opener!.profile.engine.listTabs().tabs.map((tab) => tab.url)).toContain(`${PAGE_URL}popup`);

    const [plain] = await followers(1, PAGE_URL, 300);
    plain!.runner.enqueue({ kind: "pageTab", at: Date.now(), leaderTab: "L3", openerTab: "L1" });
    await until(() => plain!.runner.snapshot().status === "diverged", "tab_missing");
    expect(plain!.runner.snapshot().reason).toBe("tab_missing");
  });

  it("replays a Control+click on a link as a chord that opens a background tab, and maps that tab", async () => {
    const formUrl = "https://example.com/form";
    const [follower] = await followers(1, formUrl);
    const link = descriptor({
      role: "link", name: "Next page", tag: "a", text: "Next page", frameUrl: formUrl, cssPath: "body > a", editable: false,
      box: { x: 152, y: 632, width: 100, height: 24 },
    });
    const at = Date.now();
    const builder = new ActionBuilder();
    const chord = (event: ReturnType<typeof ev.down>): PointerInputEvent => ({ ...(event as PointerInputEvent), modifiers: ["Control"] });
    builder.push(chord(ev.down(at, 190, 640, link)));
    builder.push(chord(ev.up(at + 70, 190, 640)));
    const actions = [
      ...builder.push({ kind: "tab", type: "opened", seq: 0, at: at + 120, tab: "L4", windowId: "w1", openerTab: "L1", cause: "page" }),
      ...builder.push({ kind: "navigation", seq: 0, at: at + 300, tab: "L4", url: "https://example.com/done", transition: "link", initiator: "page" }),
    ];
    expect(actions.map((action) => action.kind)).toEqual(["click", "pageTab", "pageNavigation"]);
    expect(actions[0]).toMatchObject({ modifiers: ["Control"] });
    for (const action of actions) follower!.runner.enqueue(action);
    await until(() => follower!.starts.length === 3 && follower!.runner.snapshot().queued === 0, "the chord click and its tab");
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(follower!.runner.snapshot()).toMatchObject({ status: "in_sync", reason: null });
    const clicks = pointerGestures(follower!.profile).filter((entry) => entry.gesture.pointer.kind === "click");
    expect(clicks.map((entry) => [entry.ref, entry.gesture.pointer.modifiers])).toEqual([["e14", ["Control"]]]);
    const { tabs } = follower!.profile.engine.listTabs();
    expect(tabs.map((tab) => [tab.url, tab.active])).toEqual([[formUrl, true], ["https://example.com/done", false]]);

    follower!.runner.enqueue({ kind: "closeTab", at: Date.now(), leaderTab: "L4" });
    await until(() => follower!.profile.engine.listTabs().tabs.length === 1, "the mapped background tab closes");
    expect(follower!.profile.engine.listTabs().tabs[0]!.url).toBe(formUrl);
  });

  it("replays a Shift+click on a button with Shift held and a plain click with no modifiers", async () => {
    const [follower] = await followers(1);
    const submit = descriptor({ role: "button", name: "Submit", tag: "button", text: "Submit", cssPath: "body > button", editable: false });
    const at = Date.now();
    follower!.runner.enqueue({ kind: "click", at, leaderTab: "L1", button: "left", modifiers: ["Shift"], target: submit });
    follower!.runner.enqueue({ kind: "click", at: at + 10, leaderTab: "L1", button: "left", modifiers: [], target: submit });
    await until(() => follower!.starts.length === 2 && follower!.runner.snapshot().queued === 0, "two clicks");
    await until(() => pointerGestures(follower!.profile).filter((entry) => entry.gesture.pointer.kind === "click").length === 2, "two click gestures");
    const clicks = pointerGestures(follower!.profile).filter((entry) => entry.gesture.pointer.kind === "click");
    expect(clicks.map((entry) => entry.gesture.pointer.modifiers)).toEqual([["Shift"], undefined]);
    expect(follower!.runner.snapshot().status).toBe("in_sync");
  });

  it("starts a long text run after each follower's own delay from the run's close, not in lockstep", async () => {
    const closedAt = Date.now();
    const group = await followers(3, PAGE_URL, undefined, closedAt);
    const run: SyncAction = { kind: "text", at: closedAt - 3000, leaderTab: "L1", text: "a long sentence", focus: "none", target: null };
    for (const follower of group) follower.runner.enqueue(run);
    for (const follower of group) await until(() => idle(follower), "the text run");
    const delays = group.map((follower) => follower.starts[0]!.startedAt - closedAt);
    for (const delay of delays) {
      expect(delay).toBeGreaterThanOrEqual(JITTER.minMs);
      expect(delay).toBeLessThanOrEqual(JITTER.maxMs);
    }
    expect(new Set(delays).size).toBe(3);
  });

  it("replays a key with modifiers, a scroll and a typed text with the follower's own timing", async () => {
    const [follower] = await followers(1);
    const field = descriptor();
    const at = Date.now();
    follower!.runner.enqueue({ kind: "click", at, leaderTab: "L1", button: "left", modifiers: [], target: field });
    follower!.runner.enqueue({ kind: "text", at: at + 10, leaderTab: "L1", text: "hello", focus: "click", target: field });
    follower!.runner.enqueue({ kind: "key", at: at + 20, leaderTab: "L1", key: "a", modifiers: ["Control"] });
    follower!.runner.enqueue({ kind: "scroll", at: at + 30, leaderTab: "L1", deltaX: 0, deltaY: 400, target: null });
    await until(() => follower!.starts.length === 4 && follower!.runner.snapshot().queued === 0, "four actions");
    await until(() => follower!.profile.engine.inputEvents.some((event) => event.type === "scroll"), "the scroll");
    expect(follower!.runner.snapshot().status).toBe("in_sync");
    const keys = follower!.profile.engine.inputEvents.filter((event) => event.gesture?.type === "keys");
    const typed = keys[0]!.gesture as Extract<Gesture, { type: "keys" }>;
    expect(typed.keys.strokes.map((stroke) => stroke.key).join("")).toBe("hello");
    const scroll = follower!.profile.engine.inputEvents.find((event) => event.type === "scroll")!;
    expect(Math.abs(scroll.deltaY! - 400)).toBeLessThanOrEqual(40);
  });
});
