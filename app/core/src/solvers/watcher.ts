// The captcha watchers of captcha-solvers spec 2.3 (D2, D9): one per running
// profile that has the automation endpoint and solving on (D1). Every 2 s a
// watcher reads each tab through the detector, opens a new challenge once per
// tab and frame, and hands it to the solver runs. It runs one challenge per tab
// and one tab per window at a time, and none on a sync follower.

import type { TabId, TabInfo } from "@antidetect/contracts";
import { NO_AUTOMATION_ENDPOINT_CODE } from "@antidetect/engine-host";
import type { LaunchedSession, SessionManager } from "../sessionManager.ts";
import { challengeKey } from "./chain.ts";
import type { SolverRuntime } from "./solverService.ts";
import type { Challenge, DetectFn, SolverLog } from "./types.ts";

export const WATCH_INTERVAL_MS = 2_000;

export interface WatcherDeps {
  sessions: Pick<SessionManager, "listActive">;
  runtime: Pick<SolverRuntime, "startAutomatic" | "solvingOn">;
  detect: DetectFn;
  // True while the synchronizer drives the profile as a follower (D9).
  isSyncFollower(profileId: string): boolean;
  log: SolverLog;
}

export interface WatcherManager {
  // Starts the 2 s timer.
  start(): void;
  // Stops the timer and every watcher, and waits for their runs to end.
  stop(): Promise<void>;
  // One reconcile of the watchers against the sessions, and one poll of each.
  tick(): Promise<void>;
  sessionEnded(profileId: string): void;
  // Running profiles whose engine has no automation endpoint (2.3).
  noEndpointProfileIds(): string[];
  watchedProfileIds(): string[];
  // Resolves when every run in flight has ended.
  idle(): Promise<void>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class ProfileWatcher {
  private readonly controller = new AbortController();
  // The challenge keys opened per tab; a key leaves when its challenge leaves the page.
  private readonly seen = new Map<TabId, Set<string>>();
  private readonly busyTabs = new Set<TabId>();
  private readonly busyWindows = new Set<string>();
  private readonly runs = new Set<Promise<void>>();
  private polling = false;

  constructor(
    readonly session: LaunchedSession,
    private readonly deps: WatcherDeps,
  ) {}

  get stopped(): boolean {
    return this.controller.signal.aborted;
  }

  async poll(): Promise<void> {
    const { profileId } = this.session;
    if (this.polling || this.stopped || this.deps.isSyncFollower(profileId)) return;
    this.polling = true;
    try {
      const tabs = await this.session.automation.listTabs();
      for (const tab of tabs) {
        if (this.stopped) return;
        await this.pollTab(tab).catch((error: unknown) => {
          if (!this.stopped) this.deps.log.warn(`profile ${profileId} tab ${tab.id}: captcha poll failed: ${messageOf(error)}`);
        });
      }
      const open = new Set(tabs.map((tab) => tab.id));
      for (const tabId of this.seen.keys()) if (!open.has(tabId)) this.seen.delete(tabId);
    } finally {
      this.polling = false;
    }
  }

  private async pollTab(tab: TabInfo): Promise<void> {
    if (this.busyTabs.has(tab.id)) return;
    const { automation } = this.session;
    const challenges = await this.deps.detect({ automation, tabId: tab.id, signal: this.controller.signal });
    const present = new Set(challenges.map(challengeKey));
    const seen = new Set([...(this.seen.get(tab.id) ?? [])].filter((key) => present.has(key)));
    this.seen.set(tab.id, seen);
    const fresh = challenges.find((challenge) => !seen.has(challengeKey(challenge)));
    if (!fresh || this.busyWindows.has(tab.windowId) || this.stopped) return;
    seen.add(challengeKey(fresh));
    const run = this.deps.runtime.startAutomatic(this.session, { ...fresh, tabId: tab.id }, this.controller.signal);
    if (run) this.track(tab, fresh, run);
  }

  private track(tab: TabInfo, challenge: Challenge, run: Promise<{ outcome: string }>): void {
    this.busyTabs.add(tab.id);
    this.busyWindows.add(tab.windowId);
    const { profileId } = this.session;
    const done = run
      .then(
        (result) => this.deps.log.info(`profile ${profileId}: ${challenge.kind} on ${challenge.host}: ${result.outcome}`),
        (error: unknown) => {
          if (!this.stopped) this.deps.log.warn(`profile ${profileId}: ${challenge.kind} on ${challenge.host}: the run failed: ${messageOf(error)}`);
        },
      )
      .finally(() => {
        this.busyTabs.delete(tab.id);
        this.busyWindows.delete(tab.windowId);
        this.runs.delete(done);
      });
    this.runs.add(done);
  }

  // A run in progress ends after its current step (2.3).
  stop(): void {
    this.controller.abort(new Error(`the captcha watcher of profile ${this.session.profileId} stopped`));
  }

  async idle(): Promise<void> {
    await Promise.all([...this.runs]);
  }
}

type Endpoint = { sessionId: string; state: "ok" | "none" };

export function createWatcherManager(deps: WatcherDeps): WatcherManager {
  const watchers = new Map<string, ProfileWatcher>();
  const stopping = new Set<ProfileWatcher>();
  const endpoints = new Map<string, Endpoint>();
  let ticking: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  function stopWatcher(profileId: string): void {
    const watcher = watchers.get(profileId);
    if (!watcher) return;
    watchers.delete(profileId);
    watcher.stop();
    stopping.add(watcher);
    void watcher.idle().then(() => stopping.delete(watcher));
  }

  // A build without the endpoint fails every call with NO_AUTOMATION_ENDPOINT.
  async function endpointOf(session: LaunchedSession): Promise<Endpoint["state"] | null> {
    const known = endpoints.get(session.profileId);
    if (known?.sessionId === session.sessionId) return known.state;
    try {
      await session.automation.listTabs();
      endpoints.set(session.profileId, { sessionId: session.sessionId, state: "ok" });
      return "ok";
    } catch (error) {
      if ((error as { code?: unknown }).code !== NO_AUTOMATION_ENDPOINT_CODE) throw error;
      endpoints.set(session.profileId, { sessionId: session.sessionId, state: "none" });
      return "none";
    }
  }

  async function reconcile(session: LaunchedSession): Promise<void> {
    const { profileId } = session;
    const want = (await endpointOf(session)) === "ok" && (await deps.runtime.solvingOn(profileId));
    const current = watchers.get(profileId);
    if (want && !current) watchers.set(profileId, new ProfileWatcher(session, deps));
    if (!want && current) stopWatcher(profileId);
  }

  async function runTick(): Promise<void> {
    const active = new Map(deps.sessions.listActive().map((session) => [session.profileId, session]));
    for (const [profileId, watcher] of watchers) if (active.get(profileId) !== watcher.session) stopWatcher(profileId);
    for (const profileId of endpoints.keys()) if (!active.has(profileId)) endpoints.delete(profileId);
    for (const session of active.values()) {
      await reconcile(session).catch((error: unknown) => {
        deps.log.warn(`profile ${session.profileId}: captcha watcher check failed: ${messageOf(error)}`);
      });
    }
    await Promise.all([...watchers.values()].map((watcher) => watcher.poll()));
  }

  function tick(): Promise<void> {
    ticking ??= runTick().finally(() => {
      ticking = null;
    });
    return ticking;
  }

  return {
    // Every replica runs this timer: each one watches the engines it launched.
    start() {
      if (timer) return;
      timer = setInterval(() => {
        tick().catch((error: unknown) => deps.log.warn(`captcha watcher tick failed: ${messageOf(error)}`));
      }, WATCH_INTERVAL_MS);
      timer.unref();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = null;
      for (const profileId of [...watchers.keys()]) stopWatcher(profileId);
      await Promise.all([...stopping].map((watcher) => watcher.idle()));
    },
    tick,
    sessionEnded(profileId) {
      stopWatcher(profileId);
      endpoints.delete(profileId);
    },
    noEndpointProfileIds: () => [...endpoints].filter(([, endpoint]) => endpoint.state === "none").map(([profileId]) => profileId),
    watchedProfileIds: () => [...watchers.keys()],
    async idle() {
      await Promise.all([...watchers.values(), ...stopping].map((watcher) => watcher.idle()));
    },
  };
}
