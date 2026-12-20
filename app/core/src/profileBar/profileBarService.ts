// The profile bar of the one-window mode (one-window spec 2.2 to 2.16). It keeps one tab per member
// in launch order until a person moves one, gives each member the bar view, keeps one member on
// the desktop, and reads the event ring of each engine. Only a person's input switches the group:
// the bar routes, the raise route, the tray, the keys and a person's launch or show. No agent call
// does.
// The state describes this core's own engines on this desktop, so it stays in process memory.

import {
  ONE_WINDOW_APP_ID,
  type ProfileBarDock,
  type ProfileBarKeyEvent,
  type ProfileBarNotice,
  type ProfileBarState,
  type ProfileBarStep,
  type ShellRequestsResult,
  type WindowMode,
} from "@antidetect/contracts";
import { conflict, HttpError } from "../errors.ts";
import type { LaunchedSession, LaunchRequest, SessionManager } from "../sessionManager.ts";
import { ACTIVATION_TOKEN_WAIT_MS, checkedToken, createActivationTokens } from "./activationTokens.ts";
import { BarGroup } from "./barGroup.ts";
import { createBarKeys } from "./barKeys.ts";
import { createBarMembers } from "./barMembers.ts";
import { createBarSwitch } from "./barSwitch.ts";
import { createShellRequests } from "./shellRequests.ts";

export interface ProfileBarDeps {
  sessions: Pick<SessionManager, "get" | "listActive" | "focused" | "stop">;
  mode: () => WindowMode;
  dock: () => ProfileBarDock;
  // A launch by the person (origin "ui", display visible), for a switch to a stopped tab.
  relaunch: (profileId: string) => Promise<unknown>;
  // A person's stop, after a close of the profile's last window: the stop of the home screen.
  // Default: the session stop, which ends no warm-up and keeps an ephemeral profile.
  stop?: (profileId: string) => Promise<unknown>;
  inSync: (profileId: string) => boolean;
  // The core's HTTP port for the barUrl of setOneWindow.
  corePort: () => number | null;
  // The app id of the members from the profile ids of the group. Linux gives each group size its
  // own taskbar icon. Default: ONE_WINDOW_APP_ID for every group.
  appIdFor?: (profileIds: readonly string[]) => Promise<string>;
  // With WAYLAND_DISPLAY set, a person's switch waits for the activation token of the input.
  env: NodeJS.ProcessEnv;
  log?: (line: string) => void;
  keyWaitMs?: number;
}

export interface ProfileBarService {
  state(): ProfileBarState;
  // An xdg_activation_v1 token of a person input that the desktop shell took (spec 2.4).
  putActivationToken(token: unknown): void;
  switchTo(id: string): Promise<ProfileBarState>;
  step(direction: ProfileBarStep): Promise<ProfileBarState>;
  // The running badge (A2). In one-window mode a member becomes the shown member of a shown group.
  // Else its own window comes to the front. False when the desktop refused.
  raise(id: string): Promise<boolean>;
  // The tray item Show profiles (D6).
  show(): Promise<ProfileBarState>;
  // Before a person's stop of the shown member: the tab to its left takes its place (spec 2.6).
  frontLeftOf(id: string): Promise<void>;
  removeTab(id: string): ProfileBarState;
  // A person's drag: the tab goes to the 0-based place index, or last past the end. No active tab
  // and no window changes.
  moveTab(id: string, index: number): ProfileBarState;
  dismissNotice(code: string): ProfileBarState;
  modeChanged(mode: WindowMode): Promise<void>;
  dockChanged(): Promise<void>;
  // A window sync started or ended with these profiles (D14).
  syncChanged(profileIds: string[], running: boolean): void;
  nextShellRequest(waitMs: number, signal?: AbortSignal): Promise<ShellRequestsResult>;
  // The session manager asks it for each visible launch and show (D11).
  startsOffDesktop(profileId: string, request: LaunchRequest): boolean;
  launchStarted(profileId: string, request: LaunchRequest): void;
  sessionStarted(session: LaunchedSession, request: LaunchRequest): void;
  launchFailed(profileId: string): void;
  sessionMoved(session: LaunchedSession, request: LaunchRequest): void;
  engineExited(profileId: string): void;
  sessionEnded(profileId: string): void;
}

const NOTICES: readonly ProfileBarNotice[] = ["placement_unsupported", "activation_failed"];

// The exiting event comes just before the engine exits. The switch after the exit waits this long
// for the event loop of the engine to end, so it can take the exit place.
const EXIT_EVENT_WAIT_MS = 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function noSuchTab(id: string): HttpError {
  return new HttpError(404, `profile ${id} has no tab on the profile bar`, { code: "no_such_tab" });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// A person's launch or show. An agent's, and a launch of another client, joins as a tab behind.
function byPerson(request: LaunchRequest): boolean {
  return request.agent !== true && (request.origin === "ui" || request.front === true);
}

export function createProfileBarService(deps: ProfileBarDeps): ProfileBarService {
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const group = new BarGroup(deps.sessions, deps.inSync);
  const { tabs } = group;
  const notices: ProfileBarNotice[] = [];
  // Each notice shows at most once per core run, also after a dismiss.
  const raised = new Set<ProfileBarNotice>();
  const oneWindow = () => deps.mode() === "one-window";
  const tokens = createActivationTokens();
  const shell = createShellRequests();
  const waitsForToken = Boolean(deps.env.WAYLAND_DISPLAY);
  const stopProfile = deps.stop ?? ((profileId: string) => deps.sessions.stop(profileId));

  function notice(code: ProfileBarNotice): void {
    if (raised.has(code)) return;
    raised.add(code);
    notices.push(code);
  }

  const moves = createBarSwitch({ group, notice, log });
  const keys = createBarKeys({
    isLive: (session) => deps.sessions.get(session.profileId) === session && oneWindow(),
    onKey: (event, session) => background(`the event ${event.action}`, () => onEvent(event, session)),
    log,
    ...(deps.keyWaitMs === undefined ? {} : { waitMs: deps.keyWaitMs }),
  });
  const members = createBarMembers({
    group,
    keys,
    moves,
    dock: deps.dock,
    corePort: deps.corePort,
    appIdFor: deps.appIdFor ?? (async () => ONE_WINDOW_APP_ID),
    log,
  });

  function background(what: string, work: () => Promise<unknown>): void {
    work().catch((error: unknown) => log(`profile bar: ${what} failed: ${errorText(error)}`));
  }

  function inChain(what: string, work: () => Promise<unknown>): void {
    background(what, () => moves.serial(work));
  }

  // After a member joined or left: the app id follows the group, then one member is on the desktop.
  async function settle(): Promise<void> {
    await members.identify();
    await moves.settle();
  }

  function state(): ProfileBarState {
    const active = deps.sessions.listActive();
    return {
      mode: deps.mode(),
      dock: deps.dock(),
      hidden: oneWindow() && group.hidden,
      open: oneWindow() && tabs.size > 0,
      tabs: tabs.list(),
      activeId: tabs.activeId,
      hiddenIds: active.filter((session) => session.display === "hidden").map((session) => session.profileId),
      syncIds: active.filter((session) => session.display === "visible" && deps.inSync(session.profileId)).map((session) => session.profileId),
      needsEngine: active.filter((session) => group.needsEngine.has(session.profileId)).map((session) => session.profileId),
      notices: [...notices],
    };
  }

  // The nearest member to the left of the tab id, else the nearest to its right.
  function neighbour(id: string): LaunchedSession | undefined {
    const list = tabs.list();
    const index = list.findIndex((tab) => tab.id === id);
    const order = index < 0 ? list : [...list.slice(0, index).reverse(), ...list.slice(index + 1)];
    for (const tab of order) {
      const session = group.member(tab.id);
      if (session) return session;
    }
    return undefined;
  }

  // The token of a person's input in the bar view or the shell can arrive a moment after the call.
  async function tokenArrived(): Promise<void> {
    if (waitsForToken) await tokens.waitFor(ACTIVATION_TOKEN_WAIT_MS);
  }

  async function switchTab(id: string, token: string | undefined): Promise<ProfileBarState> {
    const tab = tabs.find(id);
    if (!tab) throw noSuchTab(id);
    if (tab.state === "stopped") {
      tabs.activeId = id;
      await deps.relaunch(id);
      return state();
    }
    const session = group.member(id);
    if (session) await moves.serial(() => moves.show(session, token ?? tokens.take()));
    return state();
  }

  async function stepTab(direction: ProfileBarStep, token: string | undefined): Promise<ProfileBarState> {
    const target = tabs.stepTarget(direction);
    return target ? switchTab(target.id, token) : state();
  }

  // The count of normal browser windows, or null when the engine did not answer.
  async function normalWindows(session: LaunchedSession): Promise<number | null> {
    try {
      const { tabs: open } = await session.controller.call("listTabs", {});
      return new Set(open.filter((tab) => (tab.kind ?? "tab") === "tab").map((tab) => tab.windowId)).size;
    } catch (error) {
      log(`profile bar: listing the windows of profile ${session.profileId} after a close failed: ${errorText(error)}`);
      return null;
    }
  }

  // A close of the profile's last normal window stops the profile, after the tab to its left takes
  // the window's place. An engine without lastWindow also holds the close of an extra window, so
  // there the core counts the windows: with more than one, or a failed count, the group hides and
  // no profile stops.
  async function closeWindow(session: LaunchedSession, lastWindow: boolean): Promise<void> {
    const id = session.profileId;
    if (!lastWindow && (await normalWindows(session)) !== 1) return moves.serial(() => moves.hideAll());
    if (deps.sessions.get(id) !== session) return;
    const next = group.lastShownId === id && !group.hidden ? neighbour(id) : undefined;
    if (next) await moves.serial(() => moves.show(next, tokens.take()));
    await stopProfile(id);
  }

  async function onEvent(event: ProfileBarKeyEvent, session: LaunchedSession): Promise<void> {
    switch (event.action) {
      case "barInput":
        if (event.activationToken) tokens.put(event.activationToken);
        return;
      case "showMain":
        shell.push({ kind: "showMain", ...(event.activationToken ? { token: event.activationToken } : {}) });
        return;
      case "exiting":
        group.putExit(session.profileId, { bounds: event.restoredBounds, state: event.state });
        return;
      case "windowClose":
        if (oneWindow()) await closeWindow(session, event.lastWindow === true);
        return;
      case "index": {
        const tab = tabs.at(event.index);
        if (tab && oneWindow()) await switchTab(tab.id, event.activationToken);
        return;
      }
      default:
        if (oneWindow()) await stepTab(event.action, event.activationToken);
    }
  }

  // A new member joins as a tab. A person's member that started off the desktop is then shown.
  async function join(session: LaunchedSession, showWith: { token: string | undefined } | null): Promise<void> {
    if (deps.sessions.get(session.profileId) !== session || !oneWindow()) return;
    const joined = await members.join(session);
    await members.identify();
    if (joined && showWith && group.member(session.profileId)) await moves.show(session, showWith.token);
    else await moves.settle();
  }

  function memberStarted(session: LaunchedSession, request: LaunchRequest): void {
    const id = session.profileId;
    tabs.set(id, "running");
    const offDesktop = request.offDesktop === true;
    group.setOnDesktop(id, !offDesktop);
    // The first member of an empty group starts on the desktop of a shown group.
    if (!offDesktop && group.members().length === 1) group.hidden = false;
    const showWith = offDesktop && byPerson(request) ? { token: tokens.take() } : null;
    inChain(`the join of profile ${id}`, () => join(session, showWith));
  }

  async function enterOneWindow(): Promise<void> {
    const visible = deps.sessions.listActive().filter((session) => session.display === "visible" && !deps.inSync(session.profileId));
    for (const session of visible) if (!tabs.find(session.profileId)) tabs.set(session.profileId, "running");
    const focused = deps.sessions.focused();
    tabs.activeId = focused?.display === "visible" && tabs.find(focused.profileId) ? focused.profileId : (visible.at(-1)?.profileId ?? null);
    await moves.serial(async () => {
      for (const session of visible) {
        try {
          await members.join(session);
        } catch (error) {
          log(`profile bar: the join of profile ${session.profileId} failed: ${errorText(error)}`);
        }
      }
      await settle();
    });
  }

  // Every member gets its own window back on the desktop (spec 2.12).
  async function leaveOneWindow(): Promise<void> {
    const leaving = group.members();
    group.reset();
    await moves.serial(async () => {
      for (const session of leaving) await members.leave(session, true);
    });
  }

  // A service made while profiles run forms the group from them, as a mode change does (D16).
  if (oneWindow() && deps.sessions.listActive().length > 0) background("the group of the running profiles", enterOneWindow);

  return {
    state,
    putActivationToken(token) {
      tokens.put(checkedToken(token));
    },
    async switchTo(id) {
      await tokenArrived();
      return switchTab(id, undefined);
    },
    async step(direction) {
      await tokenArrived();
      return stepTab(direction, undefined);
    },
    async raise(id) {
      const session = deps.sessions.get(id);
      if (!session) throw conflict(`profile ${id} is not running; launch it first`, { code: "not_launched" });
      if (session.display === "hidden") {
        throw conflict(`profile ${id} runs on the hidden display and has no window to raise`, { code: "hidden_display" });
      }
      await tokenArrived();
      if (oneWindow() && group.member(id) === session) return moves.serial(() => moves.show(session, tokens.take()));
      return moves.activate(session, tokens.take());
    },
    async show() {
      if (!oneWindow()) throw conflict("Show profiles acts only in the one-window mode", { code: "not_one_window" });
      await tokenArrived();
      const target = (tabs.activeId === null ? undefined : group.member(tabs.activeId)) ?? group.members()[0];
      if (target) await moves.serial(() => moves.show(target, tokens.take()));
      return state();
    },
    async frontLeftOf(id) {
      if (!oneWindow() || group.hidden || group.lastShownId !== id) return;
      const next = neighbour(id);
      if (next) await moves.serial(() => moves.show(next, tokens.take()));
    },
    removeTab(id) {
      const tab = tabs.find(id);
      if (!tab) throw noSuchTab(id);
      if (tab.state !== "stopped") throw conflict(`profile ${id} runs; stop it to close its tab`, { code: "tab_running" });
      tabs.remove(id);
      return state();
    },
    moveTab(id, index) {
      if (!tabs.move(id, index)) throw noSuchTab(id);
      return state();
    },
    dismissNotice(code) {
      if (!(NOTICES as readonly string[]).includes(code)) {
        throw new HttpError(404, `${JSON.stringify(code)} is no profile bar notice`, { code: "no_such_notice" });
      }
      const index = notices.indexOf(code as ProfileBarNotice);
      if (index >= 0) notices.splice(index, 1);
      return state();
    },
    async modeChanged(mode) {
      if (mode === "one-window") await enterOneWindow();
      else await leaveOneWindow();
    },
    async dockChanged() {
      if (!oneWindow()) return;
      await moves.serial(async () => {
        for (const session of group.members()) await members.join(session);
        await moves.settle();
      });
    },
    syncChanged(profileIds, running) {
      if (!oneWindow()) return;
      if (running) {
        const leaving = profileIds.flatMap((id) => {
          const session = group.member(id) ?? (tabs.find(id) ? deps.sessions.get(id) : undefined);
          tabs.remove(id);
          return session ? [session] : [];
        });
        inChain("the sync start", async () => {
          for (const session of leaving) await members.leave(session, true);
          await settle();
        });
        return;
      }
      // The sync windows are on the desktop. With no member shown, the first of them stays there.
      if (group.members().every((session) => group.onDesktop(session.profileId) === false)) group.hidden = false;
      for (const id of profileIds) {
        const session = deps.sessions.get(id);
        if (session?.display === "visible" && !deps.inSync(id)) memberStarted(session, { display: "visible" });
      }
    },
    async nextShellRequest(waitMs, signal) {
      return { request: await shell.next(waitMs, signal) };
    },
    startsOffDesktop(profileId, request) {
      if (!oneWindow() || request.display !== "visible" || deps.inSync(profileId)) return false;
      return request.agent === true || group.members().some((session) => session.profileId !== profileId);
    },
    launchStarted(profileId, request) {
      if (oneWindow() && request.display === "visible" && !deps.inSync(profileId)) tabs.set(profileId, "launching");
    },
    sessionStarted(session, request) {
      if (!oneWindow() || session.display !== "visible") return;
      const id = session.profileId;
      group.forget(id);
      group.takeExit(id);
      if (deps.inSync(id)) {
        tabs.remove(id);
        return;
      }
      memberStarted(session, request);
    },
    launchFailed(profileId) {
      tabs.remove(profileId);
    },
    sessionMoved(session, request) {
      if (!oneWindow()) return;
      const id = session.profileId;
      if (session.display === "visible") {
        if (!deps.inSync(id)) memberStarted(session, request);
        return;
      }
      const wasShown = group.lastShownId === id && !group.hidden;
      tabs.remove(id);
      group.setOnDesktop(id, false);
      inChain(`the hide of profile ${id}`, async () => {
        await members.leave(session, false);
        await members.identify();
        const next = wasShown ? neighbour(id) : undefined;
        if (next) await moves.show(next, tokens.take());
        else await moves.settle();
      });
    },
    engineExited(profileId) {
      if (!tabs.find(profileId)) return;
      const wasShown = oneWindow() && group.lastShownId === profileId && !group.hidden;
      tabs.set(profileId, "stopped");
      inChain(`the group after the exit of profile ${profileId}`, async () => {
        await members.identify();
        const next = wasShown ? neighbour(profileId) : undefined;
        if (!next) return moves.settle();
        await Promise.race([keys.whenEnded(profileId), sleep(EXIT_EVENT_WAIT_MS)]);
        await moves.show(next, undefined);
      });
    },
    // A stop by a person, an agent or Stop all removes the tab. An engine exit keeps it stopped.
    sessionEnded(profileId) {
      if (tabs.find(profileId)?.state !== "stopped") tabs.remove(profileId);
      group.forget(profileId);
      if (oneWindow()) inChain(`the group after the end of profile ${profileId}`, settle);
    },
  };
}
