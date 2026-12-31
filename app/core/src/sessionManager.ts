// Launch and stop one engine process per profile (spec sections 2.2, 2.7, 2.11).
// On launch it resolves the engine of the profile (engine-version-updates D12),
// refuses data newer than that engine and snapshots data of an older major (D13),
// resolves the profile's bound device config at the engine's release (D14),
// merges the profile's own noise seeds so the readback hash is stable per
// profile (D3, R3), and starts the engine host. It sends the extension
// automation switch before the launch answers (extension-automation D2). It
// wraps the process in an AutomationClient whose injector sends each gesture to
// the engine (agent-control spec 2.5), and an EngineController the MCP server drives.
//
// The session map holds child-process handles this daemon owns. A launched engine
// is a local resource of this process, not shared state: a second daemon instance
// owns its own child processes (instance-agnostic). Profile, group, proxy and
// settings state lives in the database, never here.

import { basename, dirname } from "node:path";
import { hiddenScreen, profileWindow, viewportEstimate, type WindowProfile } from "./profileWindow.ts";
import { prepareSocketPath, type SocketHost } from "./socketFolder.ts";
import {
  AutomationClient,
  CommandLineTooLongError,
  EngineInputInjector,
  AutomationEndpointTimeoutError,
  ExtensionPathError,
  type CdpPipe,
  type EngineClient,
  type EngineFontSet,
  type EngineHost,
  type InputInjector,
  loadExtensions,
} from "@antidetect/engine-host";
import {
  defaultProfileOptions,
  type CdpConfig,
  type CdpEndpoint,
  type DeviceConfig,
  type ExtensionPolicy,
  type IpIntel,
  type LaunchDisplay,
  type LaunchOrigin,
  type LoadExtensionsResult,
  type ProfileOptions,
  type ProxyConfig,
  type StopReason,
  type TabInfo,
  type TileStatus,
  type UnloadExtensionsResult,
} from "@antidetect/contracts";
import type { EngineController, InputGuard, ToolDispatcher } from "@antidetect/mcp";
import type { ProfileStore } from "@antidetect/profiles";
import type { DeviceDb } from "./deviceDb.ts";
import { assertForward, readLastVersion } from "./dataVersion.ts";
import { releaseMajors } from "./engineRelease.ts";
import { resolveLaunchEngine } from "./engineResolve.ts";
import { takeSnapshot } from "./engineSnapshot.ts";
import { fakeEngineList, staticEngineStore, type EngineStore, type InstalledEngine } from "./engineStore.ts";
import { boundDeviceConfig, withWebdriverOff } from "./launchDevice.ts";
import { CdpBridge, type CdpInterceptor } from "./cdpBridge.ts";
import { cdpInputRouter } from "./cdpInputRouter.ts";
import { guardMethod } from "./cdpMethodGuard.ts";
import { cdpSyncGuard } from "./cdpSyncGuard.ts";
import { createCdpAccess, type CdpAccess } from "./cdpToken.ts";
import { automationController } from "./automationController.ts";
import { gatedExtensionCall, sendExtensionAutomation, type ExtensionAutomationEngine } from "./extensionEngineGate.ts";
import { writeExtensionPolicyFile } from "./extensionPolicyFile.ts";
import { applyLocaleAndRegion, type ExitRegion } from "./localeConfig.ts";
import { conflict, displayHttpError, HttpError, notFound, unprocessable } from "./errors.ts";
import { liveEnginePid } from "./profileFolderLock.ts";
import type { LeaseLaunch } from "./proxyLeases.ts";
import type { LaunchRules, RuleLaunch } from "./proxyRules/ruleLifecycle.ts";
import type { LaunchGate } from "./team/teamLaunchGate.ts";
import { launchWithCookieImport, type PendingCookieImports } from "./pendingCookieImport.ts";
import type { HoldOperation, TransferKind } from "./transfer/transferTypes.ts";
import type { RunningRecord } from "./runningRecordStore.ts";
import type { HiddenForm } from "./hiddenDisplays.ts";
import { moveEngine, type EngineMoveOutcome } from "./liveMove.ts";

export interface TorEndpoint {
  host: string;
  port: number;
}

// The outcome of a pre-launch proxy check. The launch records it so a profile's
// tile shows the exit country and the latency (spec section 2.4, R23). The exit
// timezone and the intel location feed the launch region (spec D41).
export interface ProxyCheckOutcome {
  reachable: boolean;
  exitIp?: string | null;
  country?: string | null;
  timezone?: string | null;
  latencyMs?: number | null;
  intel?: IpIntel | null;
}

// touch is the device config's navigator.userAgentData.mobile flag (spec D8).
export type InjectorFactory = (client: EngineClient, options: { touch: boolean }) => InputInjector;

const engineInjector: InjectorFactory = (client, options) => new EngineInputInjector(client, options);

// The CDP endpoint of a launch with the switch on (automation-port spec 2.4).
// The token inside access dies with the session.
export interface SessionCdp {
  access: CdpAccess;
  bridge: CdpBridge;
  // The /json/version values, from the launch device config.
  browser: string;
  userAgent: string;
  endpoint(): CdpEndpoint;
}

export interface LaunchedSession {
  profileId: string;
  sessionId: string;
  pid: number;
  // The full version of the engine this session runs. It holds for the session.
  engineVersion: string;
  // The screen the engine draws on (hidden-display spec 2.5). A live move
  // changes it (agent-display spec 2.7). It ends with the session.
  display: LaunchDisplay;
  // True when the launch_profile tool started the session (agent-display spec
  // 2.7). Optional, so a test double may leave it and privateScreen out.
  agentSession?: boolean;
  // An agent brought the window to the desktop with show_profile, so it may hide it again.
  agentShown?: boolean;
  // A move got no usable answer, so the engine may be on either side. The next
  // show or hide asks the engine again, whatever display says.
  displayUncertain?: boolean;
  // True for a hidden launch on the private screen, which cannot move live.
  privateScreen?: boolean;
  // The engine IPC socket; the orphan reaper of a later core asks it to close.
  socketPath?: string;
  automation: AutomationClient;
  controller: EngineController;
  injector: InputInjector;
  // The library version folders the engine holds: the launch folders
  // (profile-extensions D1) and each later loaded one. A folder that a running
  // session uses stays on disk (spec 2.9).
  extensionFolders: string[];
  // Loads version folders into the running engine and records each loaded one
  // in extensionFolders after the answer (extensions-marketplace spec 2.7).
  // Optional, so a test double may leave it out.
  loadExtensions?(folders: readonly string[]): Promise<LoadExtensionsResult>;
  // Unloads extensions from the running engine and drops their folders from
  // extensionFolders (extension-automation D15). Optional, as loadExtensions.
  unloadExtensions?(ids: readonly string[]): Promise<UnloadExtensionsResult>;
  // Replaces the managed settings bundle of the running engine
  // (extension-settings spec 2.3). Optional, as loadExtensions.
  setExtensionPolicy?(policy: ExtensionPolicy): Promise<void>;
  // "missing" when the engine lacks the extension automation methods (spec
  // 2.2, R4). The switch value the engine holds is extensionAutomation.
  // Optional, so a test double may leave them and setExtensionAutomation out.
  readonly extensionAutomationEngine?: ExtensionAutomationEngine;
  readonly extensionAutomation?: boolean;
  // Sends a saved switch value to the running engine. A "missing" engine gets no call.
  setExtensionAutomation?(enabled: boolean): Promise<void>;
  // Launch notes for the user, such as an extension left out for its minimum Chrome.
  warnings: string[];
  // null with the switch off and on the fake engine (automation-port D10, D12).
  cdp: SessionCdp | null;
  // The static upstream proxy of the launch, for a captcha provider task
  // (captcha-solvers spec 2.7). null for a lease, a TOR launch or no proxy.
  // Optional, so a test double may leave it and userAgent out.
  fixedProxy?: ProxyConfig | null;
  // The launch user agent, sent with a provider proxy task.
  userAgent?: string;
  close(): Promise<void>;
}

// The extensions of one launch (profile-extensions spec 2.2, 2.10).
export interface LaunchExtensions {
  folders: string[];
  // The ids whose data the engine clears before it loads any extension.
  removeData: string[];
  warnings: string[];
  // The effective managed settings of the launched extensions that have any
  // (extension-settings spec 2.7). Absent, none.
  policy?: ExtensionPolicy;
}

// The endpoint every reply carries, or null when none is open (automation-port D10).
export function cdpEndpointOf(session: LaunchedSession | undefined): CdpEndpoint | null {
  return session?.cdp ? session.cdp.endpoint() : null;
}

export interface SessionManagerDeps {
  engineHost: EngineHost;
  // The installed engines (engine-version-updates 2.7). Absent, the fake engine
  // of every release major, so the session manager stays usable in a test harness.
  engines?: EngineStore;
  // The data directory that holds the engine snapshots. Absent, a launch that
  // needs a snapshot is refused.
  dataRoot?: string;
  now?: () => Date;
  // Prepares the OS window icon of a profile and returns the window class to
  // launch with (spec D37). Absent, the window keeps the engine default class.
  windowClassFor?: (profile: WindowProfile) => Promise<string | null>;
  // Absent, each session gets an EngineInputInjector over its own engine client.
  injectorFactory?: InjectorFactory;
  profiles: ProfileStore;
  deviceDb: DeviceDb;
  proxyConfigFor: (proxyId: string | undefined) => Promise<ProxyConfig | null>;
  // The per-profile option groups (spec section 2.5). Absent, every profile reads
  // the safe defaults, so the session manager stays usable in a test harness.
  optionsFor?: (profileId: string) => Promise<ProfileOptions> | ProfileOptions;
  // The local TOR SOCKS endpoint, read at each launch. A profile with the TOR
  // flag routes over it. None, a TOR launch fails with a clear error (spec
  // section 2.5, option 3).
  torEndpoint?: () => TorEndpoint | undefined;
  // A pre-launch proxy check and a recorder for its result. Absent, a launch runs
  // no check, so a tile shows no latency until one is recorded (spec 2.5, R23).
  checkProxy?: (config: ProxyConfig) => Promise<ProxyCheckOutcome>;
  recordProxyCheck?: (
    proxyId: string,
    exitIp: string | null,
    country: string | null,
    latencyMs: number | null,
    intel: IpIntel | null,
  ) => void;
  // Starts the lease of a provider or script proxy (spec 2026-11-19-programmable-proxy
  // 2.3). null means a static proxy, which takes the path above. Absent, every
  // proxy is static.
  startLease?: (profileId: string, proxyId: string, timezoneOverride: string | null) => Promise<LeaseLaunch | null>;
  // The proxy rules of each launch (tab-and-domain-proxy spec 2.7, D14). Absent, as in a
  // test harness, a launch has no rule.
  proxyRules?: LaunchRules;
  // Adds the label of the tab proxy to a TabInfo of the controller. Absent, none.
  tabLabel?: (profileId: string, tab: TabInfo) => TabInfo;
  // Where the engine socket goes (spec 2.2). Absent, the folder follows this process.
  socketHost?: SocketHost;
  // Writes the private font set of a launch into the profile folder
  // (hardware-leaks spec 2.4). Absent or null, the engine draws with host fonts.
  fontSetFor?: (config: DeviceConfig, userDataDir: string, engine: InstalledEngine) => Promise<EngineFontSet | null>;
  // Runs after an engine process exits with no stop call, for example when a
  // person closes the window or the engine crashes (python-client spec 2.5).
  onEngineExit?: (profileId: string) => void;
  // The team run lock (team-sharing spec 2.7). Every launch passes through it,
  // whatever path started it. Absent, as in a core with no team, nothing changes.
  launchGate?: LaunchGate;
  // The launch set of a profile for the Chrome version of its engine
  // (profile-extensions spec 2.5). Absent, every launch passes no extension.
  extensionsFor?: (profileId: string, engineChromeVersion: string) => Promise<LaunchExtensions>;
  // Runs after a launch with the ids whose data the engine cleared (spec 2.10).
  onRemovedExtensionData?: (profileId: string, extensionIds: string[]) => Promise<void>;
  // Applies a pending cookie import at launch (cookie spec 2.5). Absent, no import runs.
  cookieImports?: PendingCookieImports;
  // The core's HTTP listen port, which the CDP endpoint URLs carry.
  listenPort?: () => number | null;
  // The tab lanes of the tool dispatcher, so a CDP gesture queues behind an MCP
  // one (automation-port 2.6). Absent, a routed gesture runs with no lane.
  runOnTab?: ToolDispatcher["runOnTab"];
  // The sync guard of the tool dispatcher, so a script gets the same sync_active
  // refusal as an agent (window-synchronizer 1.4). Absent, no CDP method is refused for a sync.
  inputGuard?: InputGuard;
  // The running transfer job of a profile from transfer_jobs, the hold mark that
  // every core process shares (profile-backup-transfer spec 2.10). A launch refuses it.
  transferBusy?: (profileId: string) => TransferKind | null;
  // Runs after a stop or an engine exit, so a backup that came due during the run starts.
  onSessionEnded?: (profileId: string) => void;
  // The running record (stop-all-restore spec 2.3). Absent, no launch is recorded.
  runningRecord?: RunningRecord;
  // The form of a hidden launch on the engine (agent-display spec 2.8). Absent,
  // the private screen.
  hiddenFormFor?: (engine: InstalledEngine) => Promise<HiddenForm>;
  // The launch lifecycle for the profile bar (one-window spec 2.4). request.display is always set.
  // onLaunchStart runs when a launch passes its refusals, onSessionStarted when its session
  // runs, and onLaunchFailed when it ends with no session.
  onLaunchStart?: (profileId: string, request: LaunchRequest) => void;
  onSessionStarted?: (session: LaunchedSession, request: LaunchRequest) => void;
  onLaunchFailed?: (profileId: string) => void;
  // Runs after a live move, with the new display on the session (agent-display spec 2.7).
  // request says who moved it and whether the engine stayed off the desktop.
  onSessionMoved?: (session: LaunchedSession, request: LaunchRequest) => void;
  // True when a visible launch or show starts off the desktop, as a tab behind in one-window mode
  // (one-window spec D11). Absent, it starts on the desktop.
  startsOffDesktop?: (profileId: string, request: LaunchRequest) => boolean;
}

// What a live move did (agent-display spec 2.7). private_screen and
// no_live_move leave the session as it was; ended means no session runs now.
export type MoveOutcome = "moved" | "private_screen" | "no_live_move" | "ended";

export interface LaunchRequest {
  // Absent launches visible (hidden-display spec D5).
  display?: LaunchDisplay;
  // False turns the form fill off for this launch, whatever the profile option
  // says (agent-windows spec A1). Absent takes the profile option.
  formFill?: false;
  // "ui" records the running session for a later restore (stop-all-restore D10).
  origin?: LaunchOrigin;
  // A stopAllEpoch() reading. A Stop all after it refuses the launch with
  // stopped_by_stop_all, so a show that stopped a hidden session does not relaunch it (D2).
  stopAllEpoch?: number;
  // The launch_profile tool starts the session (agent-display spec 2.7).
  agent?: true;
  // The restart of a show: the window takes the front, whoever asked for it.
  front?: true;
  // The session manager sets it on a visible launch that startsOffDesktop keeps off the desktop.
  offDesktop?: true;
}

export interface SessionManager {
  launch(profileId: string, request?: LaunchRequest): Promise<LaunchedSession>;
  // reason reaches the launch gate; absent is a stop by the user.
  stop(profileId: string, reason?: StopReason): Promise<void>;
  // Runs work, such as a delete of the profile's data, while no session runs
  // and no launch can start. Returns false, with work not run, when a session
  // runs or a launch or another such call is in flight. When the hold is taken,
  // work starts before whileIdle returns its promise. A launch during the hold
  // names the operation (profile-backup-transfer spec 2.10).
  whileIdle(profileId: string, work: () => Promise<void>, operation?: HoldOperation): Promise<boolean>;
  // The operation of the whileIdle call that holds the profile in this process.
  // Optional, so a test stub of this interface may leave it out.
  heldOperation?(profileId: string): HoldOperation | null;
  get(profileId: string): LaunchedSession | undefined;
  // The live tile state (spec section 2.4). The core knows idle and running from
  // the session map; launching and paused come from the launch lifecycle.
  tileStatus(profileId: string): TileStatus;
  // True while a launch of the profile is in flight, before its session runs.
  // Optional, so a test double may leave it out.
  isLaunching?(profileId: string): boolean;
  // The profiles with a launch in flight. Optional, as isLaunching.
  launchingIds?(): string[];
  // Resolves when the launch in flight of the profile has ended, or at once.
  // Optional, as isLaunching.
  launchSettled?(profileId: string): Promise<void>;
  focus(profileId: string): void;
  focused(): LaunchedSession | undefined;
  // Moves the windows of a running session on or off the desktop with no
  // restart (agent-display spec 2.7). A move to the desktop focuses the
  // profile. origin "ui" records a session with no running row, as a UI launch
  // does. agent is a show by the show_profile tool. Optional, as isLaunching.
  move?(profileId: string, display: LaunchDisplay, origin?: LaunchOrigin, agent?: boolean): Promise<MoveOutcome>;
  listActive(): LaunchedSession[];
  // Closes every session and waits for each launch in flight to stop its own engine.
  stopAll(): Promise<void>;
  // The count of Stop all requests, which beginStopAll raises (stop-all-restore D2).
  // Optional, as isLaunching.
  stopAllEpoch?(): number;
  beginStopAll?(): void;
}

// stop-all-restore D13: a logout or a reboot sends SIGTERM to the core and the engines
// at once, so an engine can exit before stopAll. Its row goes only after this grace.
const EXIT_GRACE_MS = 3000;

// A folder path with a comma, or a Windows command line over its limit, is a
// launch the configuration cannot serve (profile-extensions R1).
function launchHttpError(error: unknown): unknown {
  if (error instanceof AutomationEndpointTimeoutError) {
    return new HttpError(503, error.message, { code: "automation_timeout", cause: error });
  }
  if (error instanceof ExtensionPathError || error instanceof CommandLineTooLongError) {
    return unprocessable(error.message, { code: "extension_launch_refused", cause: error });
  }
  return error;
}

const NO_EXTENSIONS: LaunchExtensions = { folders: [], removeData: [], warnings: [] };

export function createSessionManager(deps: SessionManagerDeps): SessionManager {
  const engines = deps.engines ?? staticEngineStore(fakeEngineList(releaseMajors()));
  const now = deps.now ?? (() => new Date());
  const sessions = new Map<string, LaunchedSession>();
  // Launches in flight with their display, so two quick clicks on a profile start one engine.
  const launching = new Map<string, LaunchDisplay>();
  // Counts the stopAll calls, so a launch that ends after one stops its own engine.
  let stopAllCount = 0;
  let stopAllEpoch = 0;
  // The row deletes that wait out EXIT_GRACE_MS after an engine exit.
  const exitRemovals = new Map<string, NodeJS.Timeout>();
  // Launches in flight, so stopAll returns only after each one stopped its engine.
  const launches = new Set<Promise<unknown>>();
  const launchByProfile = new Map<string, Promise<void>>();
  // Stops in flight, so the exit they cause does not count as an engine exit,
  // and a second stop (a show racing a stop) waits for the first close.
  const stopping = new Map<string, Promise<void>>();
  // Profiles in a whileIdle call, with the operation. A launch refuses them.
  const held = new Map<string, HoldOperation>();
  let focusedId: string | undefined;

  // The launch proxy. The TOR flag routes over the local TOR SOCKS endpoint and
  // fails fast when none is configured; otherwise the profile's own proxy applies.
  async function resolveProxy(
    profileId: string,
    proxyId: string | undefined,
    options: ProfileOptions,
  ): Promise<ProxyConfig | null> {
    if (options.tor) {
      const tor = deps.torEndpoint?.();
      if (!tor) {
        throw unprocessable(
          `profile ${profileId} requests TOR, but no TOR SOCKS endpoint is set; set "TOR SOCKS endpoint" in Settings, General (host:port, such as 127.0.0.1:9050 for a local tor daemon), or ANTIDETECT_TOR_SOCKS in the core environment`,
        );
      }
      return { type: "SOCKS5", host: tor.host, port: tor.port };
    }
    return deps.proxyConfigFor(proxyId);
  }

  // A launch runs a proxy check first (spec 2.5, rule 4) and records the exit
  // country and the latency, so the profile's tile shows them (R23). A failed
  // check does not block the launch; the proxy state surfaces on its own. It
  // returns the exit time zone and location, or null when no check read them.
  async function checkAndRecord(proxyId: string | undefined, proxy: ProxyConfig): Promise<ExitRegion | null> {
    if (!proxyId || !deps.checkProxy || !deps.recordProxyCheck) return null;
    const check = await deps.checkProxy(proxy);
    if (!check.reachable) return null;
    const intel = check.intel ?? null;
    deps.recordProxyCheck(proxyId, check.exitIp ?? null, check.country ?? null, check.latencyMs ?? null, intel);
    return { timezone: check.timezone || null, geo: intel?.geo ?? null };
  }

  // A second engine on the same user-data-dir would hand off to the first and
  // leave the sessions map pointing at a dead session.
  function launch(profileId: string, request: LaunchRequest = {}): Promise<LaunchedSession> {
    const wasLaunching = launching.has(profileId);
    const run = runLaunch(profileId, request);
    // The caller gets the error of run; this copy only marks its end.
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    launches.add(settled);
    // runLaunch marks the profile launching before its first await, unless it refused.
    if (!wasLaunching && launching.has(profileId)) launchByProfile.set(profileId, settled);
    void settled.then(() => {
      launches.delete(settled);
      if (launchByProfile.get(profileId) === settled) launchByProfile.delete(profileId);
    });
    return run;
  }

  async function runLaunch(profileId: string, request: LaunchRequest): Promise<LaunchedSession> {
    const running = sessions.get(profileId)?.display ?? launching.get(profileId);
    if (running) {
      throw conflict(`profile ${profileId} is already running`, { code: "already_running", fields: { display: running } });
    }
    refuseHeld(profileId);
    if (request.stopAllEpoch !== undefined && request.stopAllEpoch !== stopAllEpoch) {
      throw conflict(`Stop all stopped profile ${profileId} before it launched again`, { code: "stopped_by_stop_all" });
    }
    const display = request.display ?? "visible";
    const stopsAtStart = stopAllCount;
    launching.set(profileId, display);
    deps.onLaunchStart?.(profileId, { ...request, display });
    const offDesktop = display === "visible" && deps.startsOffDesktop?.(profileId, { ...request, display }) === true;
    const started: LaunchRequest = { ...request, display, ...(offDesktop ? { offDesktop: true as const } : {}) };
    try {
      await deps.launchGate?.beforeLaunch(profileId);
      let session: LaunchedSession;
      try {
        session = await startSession(profileId, display, request.formFill, request.agent === true, offDesktop);
        if (stopAllCount !== stopsAtStart) await stopLateSession(session);
      } catch (error) {
        await deps.launchGate?.launchFailed(profileId);
        throw error;
      }
      deps.launchGate?.afterLaunch(profileId, { pid: session.pid, socketPath: session.socketPath ?? null, display });
      deps.onSessionStarted?.(session, started);
      if (request.origin === "ui") await recordLaunch(session);
      return session;
    } catch (error) {
      // An error after the session started, such as a launch gate write, leaves the session running.
      if (!sessions.has(profileId)) deps.onLaunchFailed?.(profileId);
      throw error;
    } finally {
      launching.delete(profileId);
    }
  }

  // stopAll did not see this session, so no one else would stop its engine.
  async function stopLateSession(session: LaunchedSession): Promise<never> {
    const { profileId } = session;
    if (sessions.get(profileId) === session) forget(profileId);
    else session.cdp?.bridge.close();
    await session.close();
    throw conflict(`the core stopped during the launch of profile ${profileId}; its engine is stopped`, {
      code: "core_stopping",
    });
  }

  // The engine already runs, so a failed write keeps the launch out of the record only.
  // A session that ended during the profile read gets no row.
  async function recordLaunch(session: LaunchedSession): Promise<void> {
    const { profileId } = session;
    if (!deps.runningRecord) return;
    try {
      const ephemeral = (await deps.profiles.get(profileId))?.ephemeral;
      if (ephemeral || sessions.get(profileId) !== session) return;
      cancelExitRemoval(profileId);
      deps.runningRecord.add(profileId, session.display);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`profile ${profileId}: recording the running session failed: ${reason}\n`);
    }
  }

  // An engine that a stopped or crashed core left running still holds the folder.
  async function refuseHeldFolder(profileId: string, userDataDir: string): Promise<void> {
    const pid = await liveEnginePid(userDataDir);
    if (pid === null) return;
    throw conflict(
      `the folder of profile ${profileId} is held by a running engine (pid ${pid}); wait for it to exit or end that process, then launch again`,
      { code: "profile_folder_in_use", fields: { pid } },
    );
  }

  function refuseHeld(profileId: string): void {
    const operation = held.get(profileId) ?? deps.transferBusy?.(profileId) ?? null;
    if (operation === null) return;
    if (operation === "delete") throw conflict(`profile ${profileId} is being deleted`);
    throw conflict(`profile ${profileId} is busy with a running ${operation}; launch it when the ${operation} ends`, {
      code: "profile_busy",
      fields: { operation },
    });
  }

  async function startSession(
    profileId: string,
    display: LaunchDisplay,
    formFill: false | undefined,
    agent: boolean,
    offDesktop: boolean,
  ): Promise<LaunchedSession> {
    const profile = await deps.profiles.get(profileId);
    if (!profile) throw notFound(`no profile ${profileId}`);

    const options = deps.optionsFor ? await deps.optionsFor(profileId) : defaultProfileOptions();

    const engine = resolveLaunchEngine(engines, options.engineMajor ?? null);
    const boundConfig = boundDeviceConfig(profile, options, deps.deviceDb, engine);
    await deps.proxyRules?.assertEngine(profileId, engine);
    await moveDataForward(profile, engine);
    await refuseHeldFolder(profileId, profile.userDataDir);
    const hiddenForm = display === "hidden" ? await (deps.hiddenFormFor?.(engine) ?? "private_screen") : null;
    const leased =
      !options.tor && profile.proxyId && deps.startLease
        ? await deps.startLease(profileId, profile.proxyId, profile.timezoneOverride ?? null)
        : null;
    const proxy = leased ? null : await resolveProxy(profileId, profile.proxyId, options);

    // A failure before the engine host takes the lease manager stops the manager.
    let engineProcess: Awaited<ReturnType<EngineHost["launch"]>>;
    let deviceConfig: ReturnType<typeof applyLocaleAndRegion>;
    let extensions: LaunchExtensions = NO_EXTENSIONS;
    let rules: RuleLaunch | undefined;
    try {
      // A lease launch takes the exit that the check of the installed lease read.
      const exit = leased ? leased.exit : proxy && !options.tor ? await checkAndRecord(profile.proxyId, proxy) : null;
      // The copy changes only this launch, never the stored device.
      deviceConfig = withWebdriverOff(
        applyLocaleAndRegion(boundConfig, {
          options,
          timezoneOverride: profile.timezoneOverride,
          geoOverride: profile.geoOverride,
          exit,
        }),
      );

      const existing = sessions.get(profileId);
      if (existing) await existing.close();

      const socketPath = await prepareSocketPath(deps.socketHost);
      const window = profileWindow(profile, deviceConfig, deps.windowClassFor ? await deps.windowClassFor(profile) : null);
      const fontSet = deps.fontSetFor ? await deps.fontSetFor(deviceConfig, profile.userDataDir, engine) : null;
      extensions = await launchExtensions(profileId, engine);
      const extensionPolicyPath = await writeExtensionPolicyFile(profile.userDataDir, extensions.policy ?? {});
      const cookieImport = deps.cookieImports ? await deps.cookieImports.prepare(profileId) : null;
      // Last, because the relays hold the first requests for a limited time.
      rules = await deps.proxyRules?.start(profileId, engine, profile.userDataDir);
      const proxyRoutesPath = rules?.routesPath ?? null;
      engineProcess = await launchWithCookieImport(cookieImport, (cookieImportPath) => deps.engineHost.launch({
        ...(engine.path ? { enginePath: engine.path } : {}),
        ...(engine.automationEndpoint === undefined ? {} : { automationEndpoint: engine.automationEndpoint }),
        deviceConfig,
        proxy,
        userDataDir: profile.userDataDir,
        socketPath,
        googleServices: options.googleServices,
        hideExtensions: options.hideExtensions,
        formFill: formFill ?? options.formFill,
        cdp: options.automation.cdp.enabled,
        window,
        ...(hiddenForm === "private_screen" ? { display: hiddenScreen(deviceConfig, window) } : {}),
        ...(hiddenForm === "in_place" || offDesktop ? { offDesktop: true as const } : {}),
        ...(fontSet ? { fontSet } : {}),
        ...(leased ? { leaseManager: leased.manager } : {}),
        extensions: extensions.folders,
        removeExtensionData: extensions.removeData,
        ...(cookieImportPath ? { cookieImportPath } : {}),
        ...(extensionPolicyPath ? { extensionPolicyPath } : {}),
        ...(proxyRoutesPath ? { proxyRoutesPath } : {}),
      }));
    } catch (error) {
      leased?.manager.stop();
      await rules?.end();
      throw launchHttpError(displayHttpError(error));
    }

    // The relays and leases of the rules end with the engine, for any cause.
    if (rules) void engineProcess.exited.then(() => endRules(profileId, rules));
    const touch = deviceConfig.navigator.userAgentData.mobile;
    const injector = (deps.injectorFactory ?? engineInjector)(engineProcess.client, { touch });
    const automation = new AutomationClient(engineProcess.client, injector, {
      touch,
      viewport: viewportEstimate(deviceConfig),
    });
    const extensionGate = await startExtensionAutomation(profileId, automation, options.automation.extensions, engineProcess);
    const session: LaunchedSession = {
      profileId,
      sessionId: engineProcess.sessionId,
      pid: engineProcess.pid,
      engineVersion: engine.version,
      display,
      agentSession: agent,
      privateScreen: hiddenForm === "private_screen",
      socketPath: engineProcess.socketPath,
      automation,
      controller: automationController(automation, extensionGate, (tab) => deps.tabLabel?.(profileId, tab) ?? tab),
      injector,
      extensionFolders: [...extensions.folders],
      async loadExtensions(folders) {
        const result = await loadExtensions(engineProcess.client, folders);
        for (const { folder } of result.loaded) {
          if (!session.extensionFolders.includes(folder)) session.extensionFolders.push(folder);
        }
        return result;
      },
      async unloadExtensions(ids) {
        const result = await gatedExtensionCall("unloadExtensions", extensionGate, () => automation.unloadExtensions(ids));
        const unloaded = new Set(result.unloaded);
        session.extensionFolders = session.extensionFolders.filter((folder) => !unloaded.has(basename(dirname(folder))));
        return result;
      },
      async setExtensionPolicy(policy) {
        await engineProcess.client.call("setExtensionPolicy", { policy });
      },
      get extensionAutomationEngine() {
        return extensionGate.extensionAutomationEngine;
      },
      get extensionAutomation() {
        return extensionGate.enabled;
      },
      async setExtensionAutomation(enabled) {
        extensionGate.enabled = enabled;
        if (extensionGate.extensionAutomationEngine === "missing") return;
        extensionGate.extensionAutomationEngine = await sendExtensionAutomation(automation, enabled);
      },
      warnings: extensions.warnings,
      cdp: engineProcess.cdp
        ? openSessionCdp(profileId, engineProcess.cdp, deviceConfig, automation, options.automation.cdp, () => extensionGate.enabled)
        : null,
      fixedProxy: options.tor ? null : proxy,
      userAgent: deviceConfig.navigator.userAgent,
      async close() {
        rules?.detach();
        try {
          await engineProcess.close();
        } finally {
          await rules?.end();
        }
      },
    };
    rules?.attach(automation, deviceConfig.timezone);

    sessions.set(profileId, session);
    focusedId = profileId;
    // The user can close the browser window; the tile then reads idle.
    void engineProcess.exited.then(() => {
      if (sessions.get(profileId) !== session || stopping.has(profileId)) return;
      forget(profileId);
      removeAfterGrace(profileId);
      deps.onEngineExit?.(profileId);
      deps.launchGate?.afterStop(profileId, "engine_exit");
      deps.onSessionEnded?.(profileId);
    });
    await deps.profiles.update(profileId, { lastLaunchedAt: new Date().toISOString() });
    const cleared = engineProcess.removedExtensionData ?? [];
    if (cleared.length > 0) await recordRemovedData(profileId, cleared);
    return session;
  }

  // The engine is gone, so a failed end has no caller to take it.
  async function endRules(profileId: string, rules: RuleLaunch): Promise<void> {
    try {
      await rules.end();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`profile ${profileId}: closing the proxy rules after the engine exit failed: ${reason}\n`);
    }
  }

  // A refused downgrade leaves the data untouched. The first launch on a newer
  // major copies the data first; an ephemeral profile keeps no snapshot.
  async function moveDataForward(profile: { id: string; userDataDir: string; ephemeral?: true }, engine: InstalledEngine): Promise<void> {
    const dataVersion = await readLastVersion(profile.userDataDir);
    if (assertForward(dataVersion, engine) !== "upgrade" || profile.ephemeral || dataVersion === null) return;
    if (!deps.dataRoot) throw new Error(`profile ${profile.id} needs an engine snapshot, and this session manager has no data root`);
    const input = { dataRoot: deps.dataRoot, profileId: profile.id, userDataDir: profile.userDataDir, version: dataVersion, now: now() };
    // 507: the copy needs disk space or access the core does not have; the message names the path.
    await takeSnapshot(input).catch((error: unknown) => {
      throw new HttpError(507, (error as Error).message, { code: "engine_snapshot_failed", cause: error });
    });
  }

  // The engine already runs, so a failed record keeps the launch. The flag
  // stays set and the next launch clears the data again.
  async function recordRemovedData(profileId: string, ids: string[]): Promise<void> {
    try {
      await deps.onRemovedExtensionData?.(profileId, ids);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`profile ${profileId}: recording the cleared extension data of ${ids.join(",")} failed: ${reason}\n`);
    }
  }

  // A failed send stops the engine: the launch must not answer with an engine
  // whose switch differs from the profile option.
  async function startExtensionAutomation(
    profileId: string,
    automation: AutomationClient,
    enabled: boolean,
    engineProcess: { close(): Promise<void> },
  ): Promise<ExtensionGate> {
    try {
      return { extensionAutomationEngine: await sendExtensionAutomation(automation, enabled), enabled };
    } catch (error) {
      await engineProcess.close();
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`profile ${profileId}: the engine refused setExtensionAutomation ${enabled} after the launch: ${reason}`, {
        cause: error,
      });
    }
  }

  // The launch set checks each extension against the engine of this launch.
  function launchExtensions(profileId: string, engine: InstalledEngine): Promise<LaunchExtensions> {
    if (!deps.extensionsFor) return Promise.resolve(NO_EXTENSIONS);
    return deps.extensionsFor(profileId, engine.version);
  }

  function stop(profileId: string, reason: StopReason = "user"): Promise<void> {
    const inFlight = stopping.get(profileId);
    if (inFlight) return inFlight;
    const session = sessions.get(profileId);
    if (!session) return Promise.resolve();
    const closing = Promise.resolve()
      .then(() => session.close())
      .finally(() => stopping.delete(profileId))
      .then(() => {
        forget(profileId);
        deps.runningRecord?.remove(profileId);
        deps.launchGate?.afterStop(profileId, reason);
        deps.onSessionEnded?.(profileId);
      });
    stopping.set(profileId, closing);
    return closing;
  }

  // A show that startsOffDesktop keeps off the desktop sends the engine onDesktop false.
  async function move(profileId: string, display: LaunchDisplay, origin?: LaunchOrigin, agent = false): Promise<MoveOutcome> {
    const session = sessions.get(profileId);
    if (!session || stopping.has(profileId)) return "ended";
    if (session.privateScreen) return "private_screen";
    const request: LaunchRequest = { display, ...(origin ? { origin } : {}), ...(agent ? { agent: true as const } : { front: true as const }) };
    const offDesktop = display === "visible" && deps.startsOffDesktop?.(profileId, request) === true;
    let outcome: EngineMoveOutcome;
    try {
      outcome = await moveEngine(session.automation, offDesktop ? "hidden" : display);
    } catch (error) {
      session.displayUncertain = true;
      throw error;
    }
    if (sessions.get(profileId) !== session || stopping.has(profileId)) return "ended";
    if (outcome !== "moved") return outcome;
    session.display = display;
    session.displayUncertain = false;
    if (display === "visible") focusedId = profileId;
    deps.onSessionMoved?.(session, offDesktop ? { ...request, offDesktop: true } : request);
    await recordMove(session, origin);
    return "moved";
  }

  // The engine already moved, so a failed write keeps the move out of the record only.
  async function recordMove(session: LaunchedSession, origin: LaunchOrigin | undefined): Promise<void> {
    const record = deps.runningRecord;
    if (!record) return;
    let updated: boolean;
    try {
      updated = record.setDisplay(session.profileId, session.display);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`profile ${session.profileId}: recording the display after a move failed: ${reason}\n`);
      return;
    }
    // Only a show makes it a window of the person (stop-all-restore D10).
    if (!updated && origin === "ui" && session.display === "visible") await recordLaunch(session);
  }

  function removeAfterGrace(profileId: string): void {
    const record = deps.runningRecord;
    if (!record) return;
    cancelExitRemoval(profileId);
    const timer = setTimeout(() => {
      exitRemovals.delete(profileId);
      try {
        record.remove(profileId);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        process.stderr.write(`profile ${profileId}: deleting the running row after the engine exit failed: ${reason}\n`);
      }
    }, EXIT_GRACE_MS);
    timer.unref();
    exitRemovals.set(profileId, timer);
  }

  function cancelExitRemoval(profileId: string): void {
    clearTimeout(exitRemovals.get(profileId));
    exitRemovals.delete(profileId);
  }

  async function whileIdle(
    profileId: string,
    work: () => Promise<void>,
    operation: HoldOperation = "delete",
  ): Promise<boolean> {
    if (sessions.has(profileId) || launching.has(profileId) || held.has(profileId)) return false;
    held.set(profileId, operation);
    try {
      await work();
      return true;
    } finally {
      held.delete(profileId);
    }
  }

  // The bridge reads the session's target map, so the router gets it late.
  function openSessionCdp(
    profileId: string,
    pipe: CdpPipe,
    deviceConfig: DeviceConfig,
    automation: AutomationClient,
    config: CdpConfig,
    extensionAutomation: () => boolean,
  ): SessionCdp {
    const access = createCdpAccess(profileId, deps.listenPort ?? (() => null));
    const interceptors: CdpInterceptor[] = [guardMethod];
    // Before the input router, which answers Input.* itself.
    if (deps.inputGuard) interceptors.push(cdpSyncGuard(profileId, deps.inputGuard));
    if (config.humanInput) {
      interceptors.push(
        cdpInputRouter({
          profileId,
          automation,
          lanes: { runOnTab: deps.runOnTab ?? runWithoutLane },
          touch: deviceConfig.navigator.userAgentData.mobile,
          targetOf: (sessionId) => bridge.targetOf(sessionId),
          urlOf: (sessionId) => bridge.urlOf(sessionId),
          extensionAutomation,
        }),
      );
    }
    const bridge = new CdpBridge(pipe, { interceptors });
    return {
      access,
      bridge,
      browser: browserName(deviceConfig),
      userAgent: deviceConfig.navigator.userAgent,
      endpoint: () => access.endpoint(bridge.connected),
    };
  }

  function forget(profileId: string): void {
    sessions.get(profileId)?.cdp?.bridge.close();
    sessions.delete(profileId);
    if (focusedId === profileId) {
      const remaining = [...sessions.keys()];
      focusedId = remaining[remaining.length - 1];
    }
  }

  return {
    launch,
    stop,
    whileIdle,
    heldOperation: (profileId) => held.get(profileId) ?? null,
    get: (profileId) => sessions.get(profileId),
    tileStatus: (profileId) => (sessions.has(profileId) ? "running" : "idle"),
    isLaunching: (profileId) => launching.has(profileId),
    launchingIds: () => [...launching.keys()],
    launchSettled: (profileId) => launchByProfile.get(profileId) ?? Promise.resolve(),
    focus(profileId: string): void {
      if (!sessions.has(profileId)) throw notFound(`profile ${profileId} is not launched`);
      focusedId = profileId;
    },
    focused: () => (focusedId ? sessions.get(focusedId) : undefined),
    move,
    listActive: () => [...sessions.values()],
    stopAllEpoch: () => stopAllEpoch,
    beginStopAll: () => {
      stopAllEpoch += 1;
    },
    async stopAll(): Promise<void> {
      stopAllCount += 1;
      // The core stop began within the grace, so each pending row stays (D13).
      for (const profileId of [...exitRemovals.keys()]) cancelExitRemoval(profileId);
      const active = [...sessions.values()];
      for (const session of active) session.cdp?.bridge.close();
      sessions.clear();
      focusedId = undefined;
      await Promise.all([...active.map((session) => session.close()), ...launches]);
    },
  };
}

// The extension automation state of one session, which its controller reads.
interface ExtensionGate {
  extensionAutomationEngine: ExtensionAutomationEngine;
  enabled: boolean;
}

const runWithoutLane: ToolDispatcher["runOnTab"] = (_profileId, _tab, task) => task();

// The Browser value of /json/version, as Chrome writes it.
function browserName(config: DeviceConfig): string {
  return "Chrome/" + config.chromeVersion;
}
