// The one sync of this core (window-synchronizer spec 2.2, 2.9, 2.12, D17, D18). The run lives
// in process memory beside the session map: the engines are child processes of this core, so no
// other replica can reach them. Only the last setup goes to disk, as the syncSetup row.
// The leader reader feeds the action builder, and each action goes into every follower runner.
// The log holds an action kind and a follower status, never typed text or a target descriptor.

import { randomInt } from "node:crypto";
import type { InputEvent, LaunchDisplay, ProfileOptions, TabId } from "@antidetect/contracts";
import type { EngineController } from "@antidetect/mcp";
import type { ProfileStore } from "@antidetect/profiles";
import type { DeviceDb } from "../deviceDb.ts";
import { conflict, notFound } from "../errors.ts";
import { boundDeviceConfig } from "../launchDevice.ts";
import { resolveLaunchEngine } from "../engineResolve.ts";
import type { EngineStore } from "../engineStore.ts";
import type { SyncRole } from "../profileReadModel.ts";
import type { LaunchedSession, SessionManager } from "../sessionManager.ts";
import { ActionBuilder } from "./actionBuilder.ts";
import { createDialogWatch, type DialogWatch } from "./dialogWatch.ts";
import { createFollowerRunner, type FollowerRunner } from "./followerRunner.ts";
import type { KwinPlacer } from "./kwinPlacement.ts";
import { startLeaderReader, type LeaderReader } from "./leaderReader.ts";
import { followerPicture } from "./syncPicture.ts";
import {
  checkFollower,
  checkFollowerCount,
  checkLeader,
  checkStart,
  engineUnsupported,
  invalidSyncArgument,
  noSync,
  notAFollower,
  syncActive,
  type RefusalDeps,
} from "./syncRefusals.ts";
import type {
  ArrangeResultDto,
  SendTextRequest,
  SendTextResultDto,
  StartSyncRequest,
  SyncControls,
  SyncState,
  TextPreviewDto,
} from "./syncRoutes.ts";
import { assertValidJitter, type SyncSetup, type SyncSetupStore } from "./syncSetupStore.ts";
import { expandText } from "./textVariants.ts";
import type { SyncAction, SyncJitter } from "./syncTypes.ts";
import { arrangeWindows, type SyncLayout } from "./windowArrange.ts";

// The Sync screen picture age (D13) and the dialog poll share this tick.
export const SYNC_TICK_MS = 2000;
// How often the action builder closes a pending click, text run or scroll.
const BUILDER_TICK_MS = 100;

export interface SyncServiceDeps {
  sessions: SessionManager;
  profiles: ProfileStore;
  deviceDb: Pick<DeviceDb, "getConfig">;
  optionsFor: (profileId: string) => ProfileOptions;
  // The engine of each launch, for the release fields of the device config.
  engines: EngineStore;
  setup: SyncSetupStore;
  // The profile's Linux window class for the KWin placement; null where none is set.
  windowClassFor: (profileId: string) => string | null;
  kwin: KwinPlacer;
  env: NodeJS.ProcessEnv;
  // A run started or ended with these profiles, the leader first (one-window spec D14).
  onRunChanged?: (profileIds: string[], running: boolean) => void;
  // A random source per profile. Absent, each profile gets its own seeded generator.
  randomFor?: (profileId: string) => () => number;
  log?: (line: string) => void;
  // Test hooks for the waits of the follower runner (spec 2.4, 2.8).
  runnerTimeouts?: { pageTimeoutMs?: number; targetTimeoutMs?: number; tabWaitMs?: number };
  leaderWaitMs?: number;
  tickMs?: number;
}

export interface SyncService extends SyncControls {
  guardInput(profileId: string): { leaderName: string } | undefined;
  roleOf(profileId: string): SyncRole | undefined;
  // Called after a session of a profile stops, exits or restarts.
  sessionChanged(profileId: string): void;
  shutdown(): Promise<void>;
}

interface Member {
  profileId: string;
  name: string;
  session: LaunchedSession;
  random: () => number;
  // Follower tabs that already have the accept dialog policy.
  acceptTabs: Set<TabId>;
}

interface Follower extends Member {
  runner: FollowerRunner;
  display: LaunchDisplay;
}

interface Run {
  state: "starting" | "running" | "paused";
  leader: Member;
  followers: Map<string, Follower>;
  jitter: SyncJitter;
  launchDisplay: LaunchDisplay;
  builder: ActionBuilder;
  leaderUrls: Map<TabId, string>;
  activeLeaderTab: TabId;
  reader?: LeaderReader;
  watch?: DialogWatch;
  timers: NodeJS.Timeout[];
  ticking: boolean;
}

// mulberry32: a small generator, seeded once per profile from the OS source.
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Send text types into the element that holds focus; with no editable one, nothing (spec 2.7).
async function editableFocused(controller: EngineController): Promise<boolean> {
  const snapshot = await controller.call("snapshot", {});
  return snapshot.elements.some((element) => element.ref === snapshot.focusedRef && element.editable);
}

async function defaultTab(controller: EngineController): Promise<{ id: TabId; url: string }> {
  const { tabs } = await controller.call("listTabs", {});
  const tab = tabs.find((entry) => entry.default) ?? tabs[0];
  if (!tab) throw new Error("the engine lists no tab");
  return { id: tab.id, url: tab.url };
}

export function createSyncService(deps: SyncServiceDeps): SyncService {
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const tickMs = deps.tickMs ?? SYNC_TICK_MS;
  let run: Run | null = null;
  let ended: SyncState["ended"] = null;
  let passwordNoticeAt: string | null = null;

  async function nameOf(profileId: string): Promise<string> {
    const profile = await deps.profiles.get(profileId);
    if (!profile) throw notFound(`no profile ${profileId}`);
    return profile.name;
  }

  async function isMobile(profileId: string): Promise<boolean> {
    const profile = await deps.profiles.get(profileId);
    if (!profile) throw notFound(`no profile ${profileId}`);
    const options = deps.optionsFor(profileId);
    const engine = resolveLaunchEngine(deps.engines, options.engineMajor ?? null);
    return boundDeviceConfig(profile, options, deps.deviceDb, engine).navigator.userAgentData.mobile;
  }

  const refusalDeps: RefusalDeps = { session: (id) => deps.sessions.get(id), isMobile, nameOf };

  function randomFor(profileId: string): () => number {
    return deps.randomFor ? deps.randomFor(profileId) : seededRandom(randomInt(2 ** 32));
  }

  function requireRun(): Run {
    if (!run) throw noSync();
    return run;
  }

  function requireFollower(profileId: string): Follower {
    const follower = requireRun().followers.get(profileId);
    if (!follower) throw notAFollower(profileId);
    return follower;
  }

  function saveSetup(current: Run): void {
    const setup: SyncSetup = {
      leaderId: current.leader.profileId,
      followerIds: [...current.followers.keys()],
      jitter: current.jitter,
      launchDisplay: current.launchDisplay,
    };
    deps.setup.save(setup);
  }

  // An engine with no sync methods answers unknown_method (spec 3.1, item 3).
  async function probe(member: { name: string; session: LaunchedSession }): Promise<void> {
    try {
      await member.session.controller.call("getWindowBounds", {});
    } catch (error) {
      if (codeOf(error) === "unknown_method") throw engineUnsupported(member.name);
      throw error;
    }
  }

  async function sessionFor(profileId: string, display: LaunchDisplay): Promise<LaunchedSession> {
    return deps.sessions.get(profileId) ?? deps.sessions.launch(profileId, { display });
  }

  async function setDialogPolicy(member: Member, tab: TabId, action: "accept" | "show"): Promise<void> {
    await member.session.controller.call("setDialogPolicy", { action, tab });
  }

  async function acceptNewTabs(member: Member): Promise<void> {
    const { tabs } = await member.session.controller.call("listTabs", {});
    for (const tab of tabs) {
      if (member.acceptTabs.has(tab.id)) continue;
      await setDialogPolicy(member, tab.id, "accept");
      member.acceptTabs.add(tab.id);
    }
  }

  // Back to show, the engine default (spec 2.8). The profile keeps running, so a failure is logged.
  async function restoreDialogs(member: Member): Promise<void> {
    if (deps.sessions.get(member.profileId) !== member.session) return;
    try {
      const { tabs } = await member.session.controller.call("listTabs", {});
      for (const tab of tabs) await setDialogPolicy(member, tab.id, "show");
    } catch (error) {
      log(`sync: dialog policy of ${member.profileId} not restored: ${codeOf(error) ?? messageOf(error)}`);
    }
    member.acceptTabs.clear();
  }

  function leaderUrl(current: Run): string {
    return current.leaderUrls.get(current.activeLeaderTab) ?? "about:blank";
  }

  async function refreshLeaderUrl(current: Run): Promise<void> {
    const tab = await defaultTab(current.leader.session.controller);
    current.activeLeaderTab = tab.id;
    current.leaderUrls.set(tab.id, tab.url);
  }

  function makeFollower(current: Run, profileId: string, name: string, session: LaunchedSession): Follower {
    const random = randomFor(profileId);
    let lastStatus = "in_sync";
    const runner = createFollowerRunner({
      profileId,
      name,
      controller: session.controller,
      random,
      jitter: () => current.jitter,
      leaderUrl: () => leaderUrl(current),
      leaderTab: () => current.activeLeaderTab,
      onChange: () => {
        const snapshot = runner.snapshot();
        if (snapshot.status === lastStatus) return;
        lastStatus = snapshot.status;
        log(`sync: follower ${profileId} ${snapshot.status}${snapshot.reason ? ` ${snapshot.reason}` : ""}`);
      },
      ...deps.runnerTimeouts,
    });
    return { profileId, name, session, random, acceptTabs: new Set(), runner, display: session.display };
  }

  // Opens the leader page in the follower's first tab and checks it (spec 2.2, step 3).
  async function joinFollower(current: Run, follower: Follower): Promise<void> {
    const tab = await defaultTab(follower.session.controller);
    follower.runner.mapTab(current.activeLeaderTab, tab.id);
    await acceptNewTabs(follower);
    await follower.runner.resync();
  }

  function track(current: Run, action: SyncAction): void {
    if (action.kind !== "closeTab") current.activeLeaderTab = action.leaderTab;
    if (action.kind === "navigate" || action.kind === "history" || action.kind === "pageNavigation") {
      current.leaderUrls.set(action.leaderTab, action.url);
    }
    if (action.kind === "newTab") current.leaderUrls.set(action.leaderTab, action.url ?? "about:blank");
    if (action.kind === "closeTab") current.leaderUrls.delete(action.leaderTab);
  }

  // Pause drops each action (D18); a diverged follower drops it in its runner (2.8).
  function dispatch(current: Run, actions: SyncAction[]): void {
    for (const action of actions) {
      track(current, action);
      if (action.kind === "redacted") passwordNoticeAt = new Date(action.at).toISOString();
      if (current.state !== "running") continue;
      log(`sync: action ${action.kind}`);
      for (const follower of current.followers.values()) follower.runner.enqueue(action);
    }
  }

  function onEvents(current: Run, events: InputEvent[]): void {
    if (run !== current || current.state !== "running") return;
    for (const event of events) dispatch(current, current.builder.push(event));
  }

  async function tick(current: Run): Promise<void> {
    if (current.ticking || run !== current) return;
    current.ticking = true;
    try {
      for (const id of [current.leader.profileId, ...current.followers.keys()]) checkSession(id);
      if (run !== current || current.state === "starting") return;
      const live = [...current.followers.values()].filter((follower) => follower.runner.snapshot().status !== "error");
      for (const follower of live) await acceptNewTabs(follower);
      await current.watch?.poll();
    } catch (error) {
      log(`sync: tick failed: ${codeOf(error) ?? messageOf(error)}`);
    } finally {
      current.ticking = false;
    }
  }

  function startLoops(current: Run): void {
    // A leader that stopped during the start ended this run already.
    if (run !== current) return;
    current.watch = createDialogWatch({
      leader: current.leader.session.controller,
      followers: () =>
        [...current.followers.values()]
          .filter((follower) => ["in_sync", "lagging"].includes(follower.runner.snapshot().status))
          .map((follower) => ({ profileId: follower.profileId, controller: follower.session.controller })),
      onDiverge: (profileId, detail) => current.followers.get(profileId)?.runner.diverge("dialog_outcome", detail),
    });
    current.reader = startLeaderReader({
      controller: current.leader.session.controller,
      waitMs: deps.leaderWaitMs,
      onEvents: (events) => onEvents(current, events),
      onEnd: () => void endRun(current, "leader_stopped"),
    });
    current.timers.push(
      setInterval(() => dispatch(current, current.state === "running" ? current.builder.tick(Date.now()) : []), BUILDER_TICK_MS),
      setInterval(() => void tick(current), tickMs),
    );
  }

  async function endRun(current: Run, reason: "leader_stopped" | "stopped"): Promise<void> {
    if (run !== current) return;
    run = null;
    ended = { reason, at: new Date().toISOString() };
    for (const timer of current.timers) clearInterval(timer);
    await current.reader?.stop();
    for (const follower of current.followers.values()) follower.runner.clear();
    deps.onRunChanged?.(memberIds(current), false);
    if (deps.sessions.get(current.leader.profileId) === current.leader.session) {
      await current.leader.session.controller.call("stopInputCapture", {}).catch((error: unknown) => {
        log(`sync: stopInputCapture failed: ${codeOf(error) ?? messageOf(error)}`);
      });
    }
    await Promise.all([...current.followers.values()].map((follower) => restoreDialogs(follower)));
    log(`sync: ended ${reason}`);
  }

  function checkSession(profileId: string): void {
    const current = run;
    if (!current) return;
    const session = deps.sessions.get(profileId);
    if (profileId === current.leader.profileId) {
      if (session !== current.leader.session) void endRun(current, "leader_stopped");
      return;
    }
    const follower = current.followers.get(profileId);
    if (!follower) return;
    // A live move keeps the session and changes its display (agent-display spec 2.7).
    if (session === follower.session) {
      follower.display = session.display;
      return;
    }
    if (!session) {
      follower.runner.markError("session_stopped", `${follower.name} stopped`);
      return;
    }
    // A restart, such as Show (hidden-display spec 2.6): rebind and rejoin after the page check.
    rebind(follower, session);
    void joinOrFail(current, follower);
  }

  function rebind(follower: Follower, session: LaunchedSession): void {
    follower.session = session;
    follower.display = session.display;
    follower.acceptTabs.clear();
    follower.runner.setController(session.controller);
  }

  // A follower that cannot join holds the error status; the others go on (D8).
  async function joinOrFail(current: Run, follower: Follower): Promise<void> {
    try {
      await joinFollower(current, follower);
    } catch (error) {
      follower.runner.markError("engine_error", codeOf(error) ?? messageOf(error));
    }
  }

  function memberIds(current: Run): string[] {
    return [current.leader.profileId, ...current.followers.keys()];
  }

  function refuseActive(): void {
    if (run) throw syncActive(run.leader.name);
  }

  async function start(request: StartSyncRequest): Promise<SyncState> {
    refuseActive();
    assertValidJitter(request.jitter);
    await checkStart(refusalDeps, request.leaderId, request.followerIds);
    // A second start can pass the checks while the first one awaits them.
    refuseActive();
    deps.setup.save({ ...request, followerIds: [...request.followerIds] });
    const leaderSession = deps.sessions.get(request.leaderId)!;
    const leader: Member = {
      profileId: request.leaderId,
      name: await nameOf(request.leaderId),
      session: leaderSession,
      random: randomFor(request.leaderId),
      acceptTabs: new Set(),
    };
    const current: Run = {
      state: "starting",
      leader,
      followers: new Map(),
      jitter: { ...request.jitter },
      launchDisplay: request.launchDisplay,
      builder: new ActionBuilder(),
      leaderUrls: new Map(),
      activeLeaderTab: "",
      timers: [],
      ticking: false,
    };
    run = current;
    ended = null;
    try {
      await probe(leader);
      for (const profileId of request.followerIds) {
        const session = await sessionFor(profileId, request.launchDisplay);
        const follower = makeFollower(current, profileId, await nameOf(profileId), session);
        await probe(follower);
        current.followers.set(profileId, follower);
      }
      await startCapture(current);
    } catch (error) {
      if (run === current) run = null;
      await Promise.all([...current.followers.values()].map((follower) => restoreDialogs(follower)));
      throw error;
    }
    await Promise.all([...current.followers.values()].map((follower) => joinOrFail(current, follower)));
    if (run === current) {
      current.state = "running";
      deps.onRunChanged?.(memberIds(current), true);
    }
    log(`sync: started with ${current.followers.size} followers`);
    return state();
  }

  async function startCapture(current: Run): Promise<void> {
    try {
      await current.leader.session.controller.call("startInputCapture", {});
    } catch (error) {
      if (codeOf(error) === "unknown_method") throw engineUnsupported(current.leader.name);
      throw error;
    }
    await refreshLeaderUrl(current);
    startLoops(current);
  }

  async function state(): Promise<SyncState> {
    const current = run;
    const setup = deps.setup.read();
    return {
      state: current ? current.state : "idle",
      leader: current ? { profileId: current.leader.profileId, name: current.leader.name } : null,
      followers: current
        ? [...current.followers.values()].map((follower) => ({ ...follower.runner.snapshot(), display: follower.display }))
        : [],
      setup: { leaderId: setup.leaderId, followerIds: setup.followerIds, jitter: setup.jitter, launchDisplay: setup.launchDisplay },
      ended,
      passwordNoticeAt,
    };
  }

  async function addFollower(profileId: string): Promise<SyncState> {
    const current = requireRun();
    if (current.followers.has(profileId)) throw invalidSyncArgument(`profile ${profileId} already follows`);
    checkFollowerCount(current.followers.size + 1);
    await checkFollower(refusalDeps, current.leader.profileId, profileId);
    const session = await sessionFor(profileId, current.launchDisplay);
    const follower = makeFollower(current, profileId, await nameOf(profileId), session);
    await probe(follower);
    current.followers.set(profileId, follower);
    saveSetup(current);
    await joinOrFail(current, follower);
    return state();
  }

  async function dropFollower(profileId: string): Promise<SyncState> {
    const current = requireRun();
    const follower = requireFollower(profileId);
    follower.runner.clear();
    current.followers.delete(profileId);
    saveSetup(current);
    await restoreDialogs(follower);
    return state();
  }

  // Resync, and Retry of an error follower (spec 2.8). Retry of a follower whose
  // session stopped launches it again with its last display and rejoins it.
  async function resyncFollower(profileId: string): Promise<SyncState> {
    const current = requireRun();
    const follower = requireFollower(profileId);
    await refreshLeaderUrl(current);
    if (deps.sessions.get(profileId) === follower.session) {
      await follower.runner.resync();
      return state();
    }
    const session = await sessionFor(profileId, follower.display);
    // The tick may have seen the new session first and rejoined it already.
    if (follower.session !== session) {
      rebind(follower, session);
      await joinOrFail(current, follower);
    }
    return state();
  }

  async function resumeFollower(profileId: string): Promise<SyncState> {
    const current = requireRun();
    const follower = requireFollower(profileId);
    await refreshLeaderUrl(current);
    await follower.runner.resume();
    return state();
  }

  async function pause(): Promise<SyncState> {
    const current = requireRun();
    if (current.state === "running") current.state = "paused";
    return state();
  }

  // Each follower runs the page check first (D18).
  async function resume(): Promise<SyncState> {
    const current = requireRun();
    if (current.state !== "paused") return state();
    current.builder = new ActionBuilder();
    await refreshLeaderUrl(current);
    await Promise.all([...current.followers.values()].map((follower) => follower.runner.pageCheck()));
    if (run === current) current.state = "running";
    return state();
  }

  async function stop(): Promise<SyncState> {
    await endRun(requireRun(), "stopped");
    return state();
  }

  // A mapped tab behind another tab of its window has no picture until an action shows it.
  async function picture(profileId: string): Promise<Buffer> {
    const follower = requireFollower(profileId);
    try {
      return await followerPicture(follower.session.controller, follower.runner.mappedTab());
    } catch (error) {
      if (codeOf(error) !== "tab_hidden") throw error;
      throw conflict(`the tab of ${follower.name} that the sync drives is behind another tab; the next mirrored action shows it`, {
        code: "tab_hidden",
      });
    }
  }

  async function arrange(layout: SyncLayout): Promise<ArrangeResultDto> {
    const current = requireRun();
    await checkLeader(refusalDeps, current.leader.profileId);
    const visible = [...current.followers.values()].filter((follower) => follower.session.display === "visible");
    const windows = [current.leader, ...visible].map((member) => ({
      profileId: member.profileId,
      controller: member.session.controller,
      windowClass: deps.windowClassFor(member.profileId),
    }));
    const result = await arrangeWindows({ layout, windows, env: deps.env, kwin: deps.kwin });
    if (result.placementError !== null) log(`sync: KWin placement failed: ${result.placementError}`);
    return { positioned: result.positioned, sized: result.sized, notice: result.notice };
  }

  function members(current: Run): Member[] {
    return [current.leader, ...current.followers.values()];
  }

  async function previewText(text: string): Promise<TextPreviewDto> {
    const current = requireRun();
    return {
      variants: members(current).map((member) => ({
        profileId: member.profileId,
        name: member.name,
        text: expandText(text, member.name, member.random),
      })),
    };
  }

  async function typeVariant(member: Member, text: string): Promise<SendTextResultDto["results"][number]> {
    const { controller } = member.session;
    try {
      if (!(await editableFocused(controller))) return { profileId: member.profileId, ok: false, code: "text_input_unavailable" };
      await controller.keyboard({ kind: "type", text });
      log(`sync: action sendText ok`);
      return { profileId: member.profileId, ok: true };
    } catch (error) {
      log(`sync: action sendText ${codeOf(error) ?? "failed"}`);
      return { profileId: member.profileId, ok: false, code: codeOf(error) ?? "engine_error" };
    }
  }

  async function sendText(request: SendTextRequest): Promise<SendTextResultDto> {
    const current = requireRun();
    const byId = new Map(members(current).map((member) => [member.profileId, member]));
    const results = await Promise.all(
      request.variants.map(async ({ profileId, text }) => {
        const member = byId.get(profileId);
        if (!member) return { profileId, ok: false, code: "not_in_sync" };
        return typeVariant(member, text);
      }),
    );
    return { results };
  }

  return {
    state,
    start,
    pause,
    resume,
    stop,
    addFollower,
    dropFollower,
    resyncFollower,
    resumeFollower,
    picture,
    arrange,
    previewText,
    sendText,
    guardInput(profileId) {
      if (!run) return undefined;
      const held = profileId === run.leader.profileId || run.followers.has(profileId);
      return held ? { leaderName: run.leader.name } : undefined;
    },
    roleOf(profileId) {
      if (!run) return undefined;
      if (profileId === run.leader.profileId) return "leader";
      return run.followers.has(profileId) ? "follower" : undefined;
    },
    sessionChanged: checkSession,
    async shutdown() {
      if (run) await endRun(run, "stopped");
    },
  };
}

// The core service stops every session on shutdown. The sync ends first, so its loops read no
// closed engine.
export function stopSyncFirst(sessions: SessionManager, sync: SyncService): SessionManager {
  return {
    ...sessions,
    async stopAll() {
      await sync.shutdown();
      await sessions.stopAll();
    },
  };
}
