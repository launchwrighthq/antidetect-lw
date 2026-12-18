// D1, D2, D9 and 2.3: one watcher per running profile with the endpoint and
// solving on, none for NO_AUTOMATION_ENDPOINT, a challenge opened once per tab
// and frame, one run per tab and one tab per window, no run on a sync follower.

import { describe, expect, it } from "vitest";
import { solvingOnFor, type SolveCaptchaResult, type SolverMode, type TabInfo } from "@antidetect/contracts";
import { EngineCallError, type AutomationClient } from "@antidetect/engine-host";
import type { LaunchedSession } from "../../src/sessionManager.ts";
import type { Challenge, DetectFn } from "../../src/solvers/types.ts";
import { createWatcherManager, type WatcherDeps } from "../../src/solvers/watcher.ts";
import { challengeOf } from "./chainFixtures.ts";

function tab(id: string, windowId = "w1"): TabInfo {
  return { id, url: `https://shop.example/${id}`, title: id, windowId, active: true, default: id === "t1" };
}

interface Profile {
  session: LaunchedSession;
  tabs: TabInfo[];
  mode: SolverMode;
}

function profile(profileId: string, options: { endpoint?: boolean } = {}): Profile {
  const entry = { tabs: [tab("t1")], mode: "inherit" as SolverMode } as Profile;
  const listTabs = async (): Promise<TabInfo[]> => {
    if (options.endpoint === false) throw new EngineCallError("NO_AUTOMATION_ENDPOINT", "this engine build has no automation endpoint");
    return entry.tabs;
  };
  entry.session = { profileId, sessionId: `${profileId}-s1`, automation: { listTabs } as unknown as AutomationClient } as LaunchedSession;
  return entry;
}

interface Started {
  profileId: string;
  challenge: Challenge;
  signal: AbortSignal;
  finish(result?: Partial<SolveCaptchaResult>): void;
}

function harness(profiles: Profile[]) {
  const onPage = new Map<string, Challenge[]>();
  const started: Started[] = [];
  const state = { enabled: true, followers: new Set<string>(), detects: 0 };
  const detect: DetectFn = async (ctx) => {
    state.detects += 1;
    return onPage.get(ctx.tabId) ?? [];
  };
  const deps: WatcherDeps = {
    sessions: { listActive: () => profiles.map((entry) => entry.session) },
    runtime: {
      solvingOn: async (profileId) => solvingOnFor(profiles.find((entry) => entry.session.profileId === profileId)?.mode ?? "off", state),
      startAutomatic: (session, challenge, signal) =>
        new Promise<SolveCaptchaResult>((resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason as Error));
          started.push({ profileId: session.profileId, challenge, signal, finish: (result = {}) => resolve({ outcome: "solved", kind: challenge.kind, solverId: "builtin", attempts: 1, errorCode: null, ...result, mode: result.mode ?? "puzzle" }) });
        }),
    },
    detect,
    isSyncFollower: (profileId) => state.followers.has(profileId),
    log: { info: () => undefined, warn: () => undefined },
  };
  return { manager: createWatcherManager(deps), onPage, started, state };
}

describe("captcha watcher", () => {
  it("starts a watcher by the profile mode and the master switch (3.3 Profile mode)", async () => {
    const off = profile("off");
    off.mode = "off";
    const forced = profile("forced");
    forced.mode = "on";
    const follows = profile("follows");
    const h = harness([off, forced, follows]);
    await h.manager.tick();
    expect(h.manager.watchedProfileIds().sort()).toEqual(["follows", "forced"]);
    h.state.enabled = false;
    await h.manager.tick();
    expect(h.manager.watchedProfileIds()).toEqual(["forced"]);
    follows.mode = "on";
    await h.manager.tick();
    expect(h.manager.watchedProfileIds().sort()).toEqual(["follows", "forced"]);
  });

  it("gives a session with NO_AUTOMATION_ENDPOINT no watcher and names it (3.3 No endpoint)", async () => {
    const plain = profile("plain", { endpoint: false });
    const h = harness([plain, profile("live")]);
    await h.manager.tick();
    expect(h.manager.watchedProfileIds()).toEqual(["live"]);
    expect(h.manager.noEndpointProfileIds()).toEqual(["plain"]);
  });

  it("opens a challenge once per tab and frame, and again after it left the page", async () => {
    const live = profile("live");
    const h = harness([live]);
    h.onPage.set("t1", [challengeOf({ tabId: "t1" })]);
    await h.manager.tick();
    expect(h.started).toHaveLength(1);
    h.started[0]?.finish();
    await h.manager.idle();
    await h.manager.tick();
    expect(h.started).toHaveLength(1);
    h.onPage.set("t1", []);
    await h.manager.tick();
    h.onPage.set("t1", [challengeOf({ tabId: "t1" })]);
    await h.manager.tick();
    expect(h.started).toHaveLength(2);
  });

  it("runs one challenge per tab at a time", async () => {
    const live = profile("live");
    const h = harness([live]);
    h.onPage.set("t1", [challengeOf({ tabId: "t1" }), challengeOf({ tabId: "t1", kind: "recaptcha-v2", frameId: "frame-2" })]);
    await h.manager.tick();
    await h.manager.tick();
    expect(h.started.map((run) => run.challenge.kind)).toEqual(["turnstile"]);
    h.started[0]?.finish({ outcome: "failed" });
    await h.manager.idle();
    await h.manager.tick();
    expect(h.started.map((run) => run.challenge.kind)).toEqual(["turnstile", "recaptcha-v2"]);
  });

  it("runs one tab of a window at a time, and tabs of two windows at once", async () => {
    const live = profile("live");
    live.tabs = [tab("t1", "w1"), tab("t2", "w1"), tab("t3", "w2")];
    const h = harness([live]);
    for (const id of ["t1", "t2", "t3"]) h.onPage.set(id, [challengeOf({ tabId: id })]);
    await h.manager.tick();
    expect(h.started.map((run) => run.challenge.tabId)).toEqual(["t1", "t3"]);
    for (const run of h.started) run.finish();
    await h.manager.idle();
    await h.manager.tick();
    expect(h.started.map((run) => run.challenge.tabId)).toEqual(["t1", "t3", "t2"]);
  });

  it("does not act on a sync follower while the synchronizer drives it (D9)", async () => {
    const follower = profile("follower");
    const h = harness([follower]);
    h.state.followers.add("follower");
    h.onPage.set("t1", [challengeOf({ tabId: "t1" })]);
    await h.manager.tick();
    expect(h.state.detects).toBe(0);
    expect(h.started).toHaveLength(0);
    h.state.followers.clear();
    await h.manager.tick();
    expect(h.started).toHaveLength(1);
  });

  it("stops the watcher and aborts its run when the session ends or the switch turns off", async () => {
    const live = profile("live");
    const h = harness([live]);
    h.onPage.set("t1", [challengeOf({ tabId: "t1" })]);
    await h.manager.tick();
    h.manager.sessionEnded("live");
    expect(h.started[0]?.signal.aborted).toBe(true);
    await h.manager.idle();
    await h.manager.tick();
    expect(h.manager.watchedProfileIds()).toEqual(["live"]);
    h.onPage.set("t1", [challengeOf({ tabId: "t1", frameId: "frame-9" })]);
    await h.manager.tick();
    h.state.enabled = false;
    await h.manager.tick();
    expect(h.started.at(-1)?.signal.aborted).toBe(true);
    await h.manager.stop();
    expect(h.manager.watchedProfileIds()).toEqual([]);
  });
});
