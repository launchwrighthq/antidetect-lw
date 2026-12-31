// A running core daemon over real stores and the reference fake engine, with
// two seeded device profiles: dev-desktop and dev-mobile. The engine store over
// <dir>/engines is empty by default, so the fake engines of Chrome 141, 152 and 159
// register. The end-to-end tests share it. The MCP server and the HTTP tool
// route share one dispatcher, as in buildCore, and an engine exit deletes an
// ephemeral profile. With the warmup option the core also runs the warm-up
// service, with a test clock and stubbed proxy check and hidden display support.
// startApiHarness gives the same stores behind buildHttpApi for app.inject, with
// a stub session manager.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import type { DeviceConfig, ProfileOptions } from "@antidetect/contracts";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { randomUUID } from "node:crypto";
import {
  createEngineHost,
  EngineCallError,
  NO_AUTOMATION_ENDPOINT_CODE,
  type EngineClient,
  type EngineHost,
  type EngineLaunchOptions,
  type EngineProcess,
} from "@antidetect/engine-host";
import { createMcpServerHost, createToolDispatcher, type ControllerResolver, type ToolDispatcher } from "@antidetect/mcp";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, createProviderClient, type JsonHttpClient, type KeychainStore, type LeaseClock, type ProxyChecker } from "@antidetect/proxy";
import {
  CoreApi,
  ProfileOptionsStore,
  SettingsStore,
  SelfTestStore,
  ProxyStore,
  buildHttpApi,
  createBatchJobs,
  createCoreService,
  createRestoreSetService,
  RunningRecordStore,
  createMachineChecks,
  createProxyChecker,
  createProxyControl,
  createListenPort,
  createSessionManager,
  fakeEngineList,
  openDeviceDb,
  openEngineStore,
  pruneSnapshots,
  releaseMajors,
  removeEphemeralProfile,
  probeIdentityReader,
  allowAgentsGuard,
  profileLifecycle,
  profileNameReader,
  resolveConfig,
  sessionResolver,
  settingsDefaults,
  staticEngineStore,
  type BatchJobs,
  type CoreAddresses,
  type CoreConfig,
  type McpConfig,
  type CoreContext,
  type DeviceDb,
  type CoreService,
  type EngineStore,
  type HiddenDisplays,
  type InjectorFactory,
  type LifecycleDeps,
  type SessionManager,
} from "../../src/index.ts";
import { CookieImportStore } from "../../src/cookieImportStore.ts";
import { CookieService } from "../../src/cookieService.ts";
import { pendingCookieImports } from "../../src/pendingCookieImport.ts";
import type { ProxyCheckResult } from "../../src/dto.ts";
import type { WarmupClock } from "../../src/warmup/clock.ts";
import { createWarmupService, type WarmupService } from "../../src/warmup/warmupService.ts";
import { createSyncService, stopSyncFirst, type SyncService, type SyncServiceDeps } from "../../src/sync/syncService.ts";
import { SyncSetupStore } from "../../src/sync/syncSetupStore.ts";
import { buildSolvers, type Solvers, type SolverWiring } from "../../src/solvers/buildSolvers.ts";
import { proxyRuleActions } from "../../src/proxyRules/ruleActions.ts";
import { createTabProxyRequests } from "../../src/proxyRules/tabProxyRequests.ts";
import type { ProxyControlDeps } from "../../src/proxyControl.ts";
import type { ProxyControl } from "../../src/index.ts";
import { createProfileBarService, type ProfileBarDeps, type ProfileBarService } from "../../src/profileBar/profileBarService.ts";

const requireFromHere = createRequire(import.meta.url);

function seedDevice(dbPath: string, id: string, deviceClass: string, os: string, config: DeviceConfig): void {
  const schema = readFileSync(requireFromHere.resolve("@antidetect/contracts/db/device-schema.sql"), "utf8");
  const db = new Database(dbPath);
  db.exec(schema);
  db.prepare(
    `INSERT OR REPLACE INTO device_profiles
     (id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run(id, deviceClass, os, config.chromeVersion, "141.0.0.0", "141.9999.0.0", "generator", new Date().toISOString(), JSON.stringify(config)); // publish-audit: allow version string
  db.close();
}

export interface CoreHarness {
  service: CoreService;
  sessions: SessionManager;
  sync: SyncService;
  profiles: SqliteProfileStore;
  resolver: ControllerResolver;
  tools: ToolDispatcher;
  keychain: KeychainStore;
  batches: BatchJobs;
  runningRecord: RunningRecordStore;
  addresses: CoreAddresses;
  base: string;
  engines: EngineStore;
  // The engine socket of the profile's last launch.
  socketOf(profileId: string): Promise<string>;
  db: Db;
  context: CoreContext;
  // Set with the warmup option.
  warmup: WarmupService | undefined;
  // Set with the solvers option. The test ticks the watchers; no timer runs.
  solvers: Solvers | undefined;
  // Set with the profileBar option.
  profileBar: ProfileBarService | undefined;
}

// The parts of the solver wiring a test may replace, such as an instant clock.
export type SolverHarnessOptions = Pick<SolverWiring, "clock" | "random" | "providerEntries" | "http" | "log">;

export interface WarmupHarnessOptions {
  clock?: WarmupClock;
  // Absent, every proxy check reaches an exit in exitCountry.
  checkProfileProxy?: (profileId: string) => Promise<ProxyCheckResult>;
  exitCountry?: string;
  // Absent, the host supports the hidden display, as with the fake engine.
  hiddenDisplayGap?: () => string | null;
  sitesDir?: string;
  owner?: string;
}

export function reachableExit(country: string | null): ProxyCheckResult {
  return {
    reachable: true,
    exitIp: "203.0.113.7",
    country,
    timezone: null,
    timezoneMismatch: false,
    latencyMs: 40,
    dnsThroughProxy: true,
    webrtcExitOnly: true,
    error: null,
    intel: null,
  };
}

export interface CoreHarnessOptions {
  // A keychain a second harness on the same folder reads, as a restart does.
  keychain?: KeychainStore;
  removeWindowIcon?: (profileId: string) => Promise<void>;
  // Wraps the fake engine host, so a test reads or refuses each launch.
  wrapEngineHost?: (host: EngineHost) => EngineHost;
  // Absent, a store over <dir>/engines with the fake engines of every release major.
  engines?: EngineStore;
  now?: () => Date;
  // Changes the stored options of each launch, such as an engine pin.
  wrapOptions?: (profileId: string, options: ProfileOptions) => ProfileOptions;
  warmup?: WarmupHarnessOptions;
  // Overrides of the sync service deps, such as a seeded random source or a log sink.
  sync?: Partial<SyncServiceDeps>;
  // The memory a batch launch item reads. Absent, 64 GiB, so the guard never trips.
  availableMemoryBytes?: () => Promise<number>;
  // Builds the captcha solver service, as buildCore does, behind the routes and the tools.
  solvers?: SolverHarnessOptions;
  // Absent, the MCP server is on through the environment override, on a free port.
  mcp?: Partial<McpConfig>;
  // ANTIDETECT_TOR_SOCKS of the core.
  torSocksEndpoint?: string;
  // The hidden form and the gaps of the host (agent-display spec 2.8). Absent,
  // a hidden launch takes the private screen and no gap exists.
  hiddenDisplays?: HiddenDisplays;
  // Builds the profile bar, as buildCore does, with these desktop parts.
  profileBar?: Pick<ProfileBarDeps, "env" | "log" | "keyWaitMs" | "appIdFor">;
  // The engine arguments of every launch, such as a --fake-engine- switch.
  engineArgs?: readonly string[];
  proxy?: ProxyHarnessOptions;
}

// The outside parts of the proxy layer. Absent, the real check services run.
export interface ProxyHarnessOptions {
  checker?: ProxyChecker;
  // The API of a proxy provider.
  http?: JsonHttpClient;
  clock?: LeaseClock;
  ruleTimes?: ProxyControlDeps["ruleTimes"];
}

interface Stores {
  config: CoreConfig;
  appDb: Db;
  deviceDb: DeviceDb;
  profiles: SqliteProfileStore;
  profileOptions: ProfileOptionsStore;
  proxyStore: ProxyStore;
  settings: SettingsStore;
  selfTest: SelfTestStore;
}

function openStores(dir: string, keychain: KeychainStore, options: Pick<CoreHarnessOptions, "mcp" | "torSocksEndpoint"> = {}): Stores {
  const deviceDbPath = join(dir, "devices.db");
  const mcp = { enabled: true, port: 0, ...options.mcp };
  const config = resolveConfig({ dataDir: dir, deviceDbPath, port: 0, mcp, torSocksEndpoint: options.torSocksEndpoint });
  seedDevice(deviceDbPath, "dev-desktop", "windows-laptop", "Windows 11", sampleDesktopConfig());
  seedDevice(deviceDbPath, "dev-mobile", "android-phone", "Android 15", sampleMobileConfig());
  const appDb = openDatabase(join(dir, "app.db"));
  const deviceDb = openDeviceDb(deviceDbPath);
  const profiles = new SqliteProfileStore({ db: appDb, dataRoot: dir });
  return {
    config,
    appDb,
    deviceDb,
    profiles,
    profileOptions: new ProfileOptionsStore(appDb),
    proxyStore: new ProxyStore(appDb, keychain),
    settings: new SettingsStore(appDb, config, settingsDefaults),
    selfTest: new SelfTestStore(appDb, profiles, deviceDb),
  };
}

// The engine side of a context (engine-version-updates 2.7): the store, the
// clock and the options each launch reads.
interface EngineParts {
  engines: EngineStore;
  now: () => Date;
  optionsFor: (profileId: string) => ProfileOptions;
  checker: ProxyChecker;
  control: ProxyControl;
}

function controlFor(
  stores: Stores,
  keychain: KeychainStore,
  engine: Pick<EngineParts, "engines" | "optionsFor" | "checker">,
  options: Pick<CoreHarnessOptions, "engineArgs" | "proxy"> = {},
): ProxyControl {
  const { appDb, deviceDb, profiles, proxyStore } = stores;
  const { http, clock, ruleTimes } = options.proxy ?? {};
  return createProxyControl({
    db: appDb,
    keychain,
    proxyStore,
    checker: engine.checker,
    identityFor: probeIdentityReader({ profiles, deviceDb, engines: engine.engines, optionsFor: engine.optionsFor }),
    ...(options.engineArgs ? { engineArgs: options.engineArgs } : {}),
    ...(http ? { http } : {}),
    ...(clock ? { clock, sleep: async () => {} } : {}),
    ...(ruleTimes ? { ruleTimes } : {}),
  });
}

function contextFor(
  stores: Stores,
  keychain: KeychainStore,
  sessions: SessionManager,
  tools: ToolDispatcher,
  engine: EngineParts,
): CoreContext {
  const { config, deviceDb, profiles, profileOptions, proxyStore } = stores;
  const { engines, now, checker, control } = engine;
  return {
    profiles,
    profileOptions,
    deviceDb,
    proxyStore,
    settings: stores.settings,
    selfTest: stores.selfTest,
    sessions,
    tools,
    proxyChecker: checker,
    providerClient: createProviderClient(),
    keychain,
    engines,
    dataRoot: config.dataRoot,
    now,
    machineChecks: createMachineChecks({
      hostCompatibility: null,
      fontStoreDir: config.fontStoreDir,
      deviceDb,
      latestEngine: () => engines.latest(),
      now,
    }),
    ...control,
  };
}

export async function startCoreHarness(
  dir: string,
  injectorFactory?: InjectorFactory,
  options: CoreHarnessOptions = {},
): Promise<CoreHarness> {
  const keychain = options.keychain ?? createInMemoryKeychain();
  const stores = openStores(dir, keychain, options);
  const { appDb, config, deviceDb, profiles, profileOptions, proxyStore, settings, selfTest } = stores;
  const now = options.now ?? (() => new Date());
  const engines =
    options.engines ??
    (await openEngineStore({ dir: config.engineDir, releaseMajors: releaseMajors(), fakeWhenEmpty: true }));
  await pruneSnapshots(dir, now());
  const optionsFor = (profileId: string): ProfileOptions => {
    const stored = profileOptions.get(profileId);
    return options.wrapOptions ? options.wrapOptions(profileId, stored) : stored;
  };
  const cookieImports = new CookieImportStore(appDb, keychain);
  const checker = options.proxy?.checker ?? createProxyChecker(config);
  const control = controlFor(stores, keychain, { engines, optionsFor, checker }, options);
  const fakeHost = createEngineHost(options.engineArgs ? { engineArgs: options.engineArgs } : {});
  const wrappedHost = options.wrapEngineHost ? options.wrapEngineHost(fakeHost) : fakeHost;
  const listenPort = createListenPort();
  // The socket of each launch by profile folder, for the test-only fakePersonInput.
  const sockets = new Map<string, string>();
  const engineHost: EngineHost = {
    async launch(launchOptions) {
      const process = await wrappedHost.launch(launchOptions);
      sockets.set(launchOptions.userDataDir, process.socketPath);
      return process;
    },
  };

  const runningRecord = new RunningRecordStore(appDb);
  const sessions = createSessionManager({
    engineHost,
    engines,
    dataRoot: dir,
    now,
    injectorFactory,
    profiles,
    deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor,
    torEndpoint: () => settings.torEndpoint(),
    onEngineExit: (profileId) => {
      sync.sessionChanged(profileId);
      profileBar?.engineExited(profileId);
      void removeEphemeralProfile(context, profileId);
    },
    onSessionEnded: (profileId) => profileBar?.sessionEnded(profileId),
    onLaunchStart: (profileId, request) => profileBar?.launchStarted(profileId, request),
    onSessionStarted: (session, request) => {
      profileBar?.sessionStarted(session, request);
      tabProxyRequests.watch(session);
    },
    onSessionMoved: (session, request) => profileBar?.sessionMoved(session, request),
    startsOffDesktop: (profileId, request) => profileBar?.startsOffDesktop(profileId, request) === true,
    onLaunchFailed: (profileId) => profileBar?.launchFailed(profileId),
    listenPort: listenPort.get,
    runOnTab: (profileId, tab, task) => tools.runOnTab(profileId, tab, task),
    inputGuard: (profileId) => sync.guardInput(profileId),
    cookieImports: pendingCookieImports(cookieImports),
    runningRecord,
    proxyRules: control.proxyRuleLifecycle,
    tabLabel: (profileId, tab) => control.proxyRules.labelled(profileId, tab),
    ...(options.hiddenDisplays ? { hiddenFormFor: options.hiddenDisplays.formFor } : {}),
  });
  const tabProxyRequests = createTabProxyRequests({
    isLive: (session) =>
      sessions.get(session.profileId) === session && control.proxyRuleLifecycle.attached(session.profileId) !== undefined,
    log: (line) => process.stderr.write(`${line}\n`),
  });
  const cookies = new CookieService({ profiles, sessions, store: cookieImports, proxyStore });

  const sync = createSyncService({
    sessions,
    profiles,
    deviceDb,
    optionsFor,
    engines,
    setup: new SyncSetupStore(settings),
    windowClassFor: () => null,
    kwin: { place: () => Promise.reject(new Error("the test harness has no KWin")) },
    env: {},
    onRunChanged: (profileIds, running) => profileBar?.syncChanged(profileIds, running),
    ...options.sync,
  });
  const resolver = sessionResolver({
    sessions,
    profileNames: profileNameReader(appDb),
    engine: "fake",
    queryProfiles: (query) => new CoreApi(context).listProfiles(query),
  });
  const solverOptions = options.solvers;
  const tools = createToolDispatcher(resolver, {
    inputGuard: (profileId) => sync.guardInput(profileId),
    agentGuard: allowAgentsGuard(profileOptions, appDb),
    cookieFiles: cookies,
    proxyRules: proxyRuleActions(() => context),
    profiles: profileLifecycle({
      profileNames: profileNameReader(appDb),
      api: () => new CoreApi(context),
      sessions,
      agentDisplay: () => settings.agentDisplay(),
    }),
    // solvers is set below, before a tool can run.
    ...(solverOptions
      ? {
          captcha: {
            state: (profileId: string, tabId: string) => solvers!.service.state(profileId, tabId),
            solveNow: (profileId: string, tabId: string, timeoutMs: number) => solvers!.service.solveNow(profileId, tabId, timeoutMs),
          },
        }
      : {}),
  });
  const mcpServer = createMcpServerHost(tools);
  const solvers: Solvers | undefined = solverOptions
    ? buildSolvers({
        db: appDb,
        keychain,
        sessions,
        lane: (profileId, tabId, task) => tools.runOnTab(profileId, tabId, task),
        modeOf: (profileId) => profileOptions.get(profileId).solverMode,
        isSyncFollower: (profileId) => sync.roleOf(profileId) === "follower",
        routedUpstream: (profileId, tab) => control.proxyRules.routedUpstream(profileId, tab),
        now,
        ...solverOptions,
      })
    : undefined;
  const context: CoreContext = {
    ...contextFor(stores, keychain, sessions, tools, { engines, now, optionsFor, checker, control }),
    tabProxyRequests,
    sync,
    removeWindowIcon: options.removeWindowIcon,
    cookieImports,
    cookies,
    listenPort,
    ...(options.hiddenDisplays ? { hiddenDisplays: options.hiddenDisplays } : {}),
  };
  const profileBar = options.profileBar
    ? createProfileBarService({
        sessions,
        mode: () => settings.windowMode(),
        dock: () => settings.profileBarDock(),
        relaunch: (profileId) => new CoreApi(context).launchProfile(profileId, "visible", true, false, "ui"),
        stop: (profileId) => new CoreApi(context).stopProfile(profileId, "ui"),
        inSync: (profileId) => sync.roleOf(profileId) !== undefined,
        corePort: listenPort.get,
        ...options.profileBar,
      })
    : undefined;
  context.profileBar = profileBar;
  const warmup = options.warmup;
  if (warmup) {
    context.warmup = createWarmupService({
      db: appDb,
      profiles,
      profileOptions,
      deviceDb,
      sessions,
      tools,
      proxyStore,
      proxyLeases: context.proxyLeases,
      checkProfileProxy: warmup.checkProfileProxy ?? (async () => reachableExit(warmup.exitCountry ?? "DE")),
      selfTest,
      hiddenDisplayGap: warmup.hiddenDisplayGap ?? (() => null),
      concurrency: () => settings.warmupConcurrency(),
      ...(warmup.clock ? { clock: warmup.clock } : {}),
      ...(warmup.sitesDir ? { sitesDir: warmup.sitesDir } : {}),
      ...(warmup.owner ? { owner: warmup.owner } : {}),
    });
  }
  const batches = createBatchJobs({
    db: appDb,
    ctx: context,
    availableMemoryBytes: options.availableMemoryBytes ?? (() => Promise.resolve(64 * 1024 ** 3)),
  });
  const service = createCoreService(
    {
      context,
      mcpServer,
      sessions: stopSyncFirst(sessions, sync),
      batches,
      restore: createRestoreSetService(runningRecord, batches),
      ...(solvers ? { solvers: solvers.service } : {}),
      dispose: async () => {
        await solvers?.watchers.stop();
        appDb.close();
        deviceDb.close();
      },
    },
    { host: config.host, port: config.port, mcp: config.mcp, engine: "fake" },
  );
  const addresses = await service.start();
  return {
    service,
    sessions,
    sync,
    profiles,
    resolver,
    tools,
    keychain,
    batches,
    runningRecord,
    addresses,
    engines,
    base: `http://${addresses.http.host}:${addresses.http.port}`,
    db: appDb,
    context,
    warmup: context.warmup,
    solvers,
    profileBar,
    async socketOf(profileId) {
      const profile = await profiles.get(profileId);
      const socket = profile ? sockets.get(profile.userDataDir) : undefined;
      if (!socket) throw new Error(`profile ${profileId} has no launched engine socket`);
      return socket;
    },
  };
}

// The lifecycle port that buildCore wires, over the harness context.
export function harnessLifecycle(harness: CoreHarness, api: CoreApi = new CoreApi(harness.context)): LifecycleDeps {
  return {
    profileNames: profileNameReader(harness.db),
    api: () => api,
    sessions: harness.sessions,
    agentDisplay: () => harness.context.settings.agentDisplay(),
  };
}

// A session manager with no engine. A test sets running or hidden profiles in
// the maps; a launch is refused, so a launch reaches the engine only in startCoreHarness.
export interface StubSessions extends SessionManager {
  running: Map<string, "visible" | "hidden">;
}

export function stubSessions(): StubSessions {
  const running = new Map<string, "visible" | "hidden">();
  return {
    running,
    launch: () => Promise.reject(new Error("no engine in the API harness")),
    stop: async (profileId) => {
      running.delete(profileId);
    },
    whileIdle: async (_profileId, work) => {
      await work();
      return true;
    },
    get: (profileId) => {
      const display = running.get(profileId);
      return display === undefined ? undefined : ({ profileId, display } as ReturnType<SessionManager["get"]>);
    },
    tileStatus: (profileId) => (running.has(profileId) ? "running" : "idle"),
    focus: () => {},
    focused: () => undefined,
    listActive: () => [],
    stopAll: async () => {
      running.clear();
    },
  };
}

export interface ApiHarness {
  app: FastifyInstance;
  api: CoreApi;
  context: CoreContext;
  sessions: StubSessions;
  profiles: SqliteProfileStore;
  appDb: Db;
  close(): Promise<void>;
}

export async function startApiHarness(dir: string): Promise<ApiHarness> {
  const keychain = createInMemoryKeychain();
  const stores = openStores(dir, keychain);
  const sessions = stubSessions();
  const tools = createToolDispatcher(
    sessionResolver({
      sessions,
      profileNames: profileNameReader(stores.appDb),
      engine: "fake",
      queryProfiles: (query) => new CoreApi(context).listProfiles(query),
    }),
  );
  const engines = staticEngineStore(fakeEngineList(releaseMajors()));
  const optionsFor = (profileId: string): ProfileOptions => stores.profileOptions.get(profileId);
  const checker = createProxyChecker(stores.config);
  const control = controlFor(stores, keychain, { engines, optionsFor, checker });
  const context = contextFor(stores, keychain, sessions, tools, { engines, now: () => new Date(), optionsFor, checker, control });
  const api = new CoreApi(context);
  const app = buildHttpApi(api);
  await app.ready();
  return {
    app,
    api,
    context,
    sessions,
    profiles: stores.profiles,
    appDb: stores.appDb,
    close: async () => {
      await app.close();
      stores.appDb.close();
      stores.deviceDb.close();
    },
  };
}

// The warm-up tick runs every 30 s of real time; a restart of the service runs
// one tick now. The stop ends a running warm-up session, so call it between sessions.
export async function tickWarmup(harness: CoreHarness): Promise<void> {
  if (!harness.warmup) throw new Error("this harness runs no warm-up service; pass the warmup option");
  await harness.warmup.tick();
}

// Profile options that let an MCP agent drive the profile (app spec D26).
export const AGENTS_ALLOWED = { automation: { allowAgents: true, connectors: { playwright: true, google: false, customHttp: false } } };

export async function postJson<T>(base: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`POST ${path} failed: ${response.status}`);
  return (await response.json()) as T;
}

// Installs an engine folder with engine.json in a store, as tools/engine-install.sh
// does. The binary is a text file, so a test launches it only through a spawner
// double or a host that runs the fake engine. Returns the binary path.
export async function installTestEngine(storeDir: string, version: string, binaryText = `engine ${version}`, checks: Record<string, string> = { "verify-spoof": "pass" }): Promise<string> {
  const folder = join(storeDir, version);
  await mkdir(folder, { recursive: true });
  const binary = join(folder, "chrome");
  await writeFile(binary, binaryText, { mode: 0o755 });
  const major = Number(version.split(".")[0]);
  const manifest = {
    version,
    major,
    target: "linux-x64",
    binary: "chrome",
    sha256: createHash("sha256").update(binaryText).digest("hex"),
    commit: "0123456789abcdef0123456789abcdef01234567",
    stableDate: "2026-11-17",
    nextStableDate: "2026-12-08",
    checks,
  };
  await writeFile(join(folder, "engine.json"), JSON.stringify(manifest));
  return binary;
}

export interface WarmupProfileSetup {
  name?: string;
  locale?: string;
  // false creates the profile with no proxy.
  proxy?: boolean;
}

// A profile a warm-up plan accepts: the desktop device, a locale, a static proxy
// and the default options, so automation.allowAgents stays off.
export async function createWarmupProfile(base: string, setup: WarmupProfileSetup = {}): Promise<string> {
  const body: Record<string, unknown> = {
    name: setup.name ?? "warm",
    deviceProfileId: "dev-desktop",
    options: { locale: setup.locale ?? "de-DE" },
  };
  if (setup.proxy !== false) body.proxy = { type: "HTTP", host: "203.0.113.9", port: 8080 };
  return (await postJson<{ id: string }>(base, "/api/profiles", body)).id;
}

// The fake engine runs under a tsx wrapper. A crash of the engine is a kill of
// the node child; tsx then exits with it. A kill of the wrapper alone would
// leave the child and its pipes open.
export function crashEngine(wrapperPid: number): void {
  const children = execFileSync("pgrep", ["-P", String(wrapperPid)], { encoding: "utf8" }).trim().split("\n");
  for (const child of children) process.kill(Number(child), "SIGKILL");
}

// An engine host that spawns nothing. Each launch waits while `hold` is on and
// the launch matches `holdIf`, so a test sees launches in flight and frees them.
export interface HeldEngineHost {
  host: EngineHost;
  // Launches that passed the hold, in order.
  launches: EngineLaunchOptions[];
  waiting(): number;
  maxInFlight(): number;
  hold: boolean;
  holdIf?: (options: EngineLaunchOptions) => boolean;
  // A launch throws this in place of the engine host, such as a hidden display error.
  refusal?: Error;
  releaseOne(): void;
  releaseAll(): void;
}

// An engine with no automation endpoint: the launch runs and every call fails.
function stubEngineProcess(options: EngineLaunchOptions): EngineProcess {
  let exit: (value: { code: number | null; signal: NodeJS.Signals | null }) => void = () => undefined;
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => (exit = resolve));
  const client: EngineClient = {
    call: () => Promise.reject(new EngineCallError(NO_AUTOMATION_ENDPOINT_CODE, "the stub engine answers no call")),
    close: () => Promise.resolve(),
  };
  return {
    sessionId: randomUUID(),
    socketPath: options.socketPath,
    pid: 0,
    client,
    exited,
    close: async () => exit({ code: 0, signal: null }),
    cdp: null,
  };
}

export function heldEngineHost(hold = true): HeldEngineHost {
  const waiters: Array<() => void> = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const held: HeldEngineHost = {
    launches: [],
    hold,
    waiting: () => waiters.length,
    maxInFlight: () => maxInFlight,
    releaseOne: () => waiters.shift()?.(),
    releaseAll: () => {
      held.hold = false;
      for (const wake of waiters.splice(0)) wake();
    },
    host: {
      launch: async (options) => {
        if (held.refusal) throw held.refusal;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          if (held.hold && (!held.holdIf || held.holdIf(options))) await new Promise<void>((wake) => waiters.push(wake));
        } finally {
          inFlight -= 1;
        }
        held.launches.push(options);
        return stubEngineProcess(options);
      },
    },
  };
  return held;
}

export interface JsonReply<T = Record<string, unknown>> {
  status: number;
  body: T;
}

// Any method and status; a 204 reads as an empty body.
export async function requestJson<T = Record<string, unknown>>(
  base: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<JsonReply<T>> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: (text === "" ? {} : JSON.parse(text)) as T };
}

export async function waitFor(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
