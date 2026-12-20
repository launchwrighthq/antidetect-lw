// Wire the real subsystems into a running core service from a config (spec
// section 2.6). It opens the app and device databases, builds the profile, proxy,
// settings and self-test stores, the engine store, the engine host, the session
// manager, the transfer services, the MCP server and the warm-up service, and
// returns a CoreService. Each launch runs the engine its profile resolves
// (engine-version-updates 2.8); with no real engine installed, the reference fake
// engine runs. buildCoreParts gives the same parts to a test that drives the HTTP
// API without a socket.
//
// v1 gap, stated here so it is not hidden: the OS keychain adapter is not built,
// so secrets live in <dataDir>/secrets.json with mode 0600.

import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  assertSharedPasswordStore,
  createEngineHost,
  type EngineHost,
  currentHiddenDisplayHost,
  desktopSessionGap,
  engineHasLiveMove,
  hiddenDisplayTools,
  HiddenDisplayUnavailableError,
} from "@antidetect/engine-host";
import { createMcpServerHost, createToolDispatcher } from "@antidetect/mcp";
import { openDatabase, SqliteProfileStore, type Db, type ProfileStore } from "@antidetect/profiles";
import {
  BUILTIN_SCRIPTS,
  createIpIntelLookup,
  createProviderClient,
  openFileKeychain,
  type KeychainStore,
  type ProxyChecker,
} from "@antidetect/proxy";
import type { ProxyConfig } from "@antidetect/contracts";
import { loadProfiles } from "@antidetect/device-catalog";
import { settingsDefaults, type CoreConfig } from "./config.ts";
import { openDeviceDb, type DeviceDb } from "./deviceDb.ts";
import { withProfileJoin } from "./deviceRowProfiles.ts";
import {
  defaultLinuxProfileLauncher,
  defaultLinuxWindowIconPaths,
  linuxGroupAppId,
  linuxWindowClass,
  removeLinuxWindowIcon,
  writeLinuxWindowIcon,
} from "./linuxWindowIcon.ts";
import { withCatalog } from "./deviceCatalog.ts";
import { launchFontSet } from "./fontSet.ts";
import { HostCapabilityStore } from "./hostCapabilityStore.ts";
import { createEngineCompatibility, type HostCompatibility } from "./hostCompatibility.ts";
import { pruneSnapshots } from "./engineSnapshot.ts";
import { releaseMajors } from "./engineRelease.ts";
import { openEngineStore, type EngineStore } from "./engineStore.ts";
import { runHostProbe } from "./hostProbe.ts";
import { createMachineChecks } from "./machineChecks.ts";
import { resolveLaunchEngine } from "./engineResolve.ts";
import { deviceCatalog } from "./hardwarePresets.ts";
import { probeIdentityReader } from "./launchDevice.ts";
import { ProfileOptionsStore } from "./profileOptionsStore.ts";
import { ProxyStore } from "./proxyStore.ts";
import { SettingsStore } from "./settingsStore.ts";
import { SelfTestStore } from "./selfTestStore.ts";
import { createSessionManager, type SessionManager } from "./sessionManager.ts";
import { allowAgentsGuard, profileLifecycle, sessionResolver } from "./mcpTarget.ts";
import { profileNameReader } from "./profileNames.ts";
import { createProxyChecker as createCheckerForConfig, withIpIntel } from "./proxyChecker.ts";
import { createProxyControl } from "./proxyControl.ts";
import { proxyRuleActions } from "./proxyRules/ruleActions.ts";
import type { RuleRecords } from "./proxyRules/ruleRecords.ts";
import { createTabProxyRequests } from "./proxyRules/tabProxyRequests.ts";
import { IpIntelCache } from "./ipIntelCache.ts";
import { createCoreService, type CoreService, type CoreServiceDeps } from "./service.ts";
import { createBatchJobs } from "./batchRunner.ts";
import { RunningRecordStore } from "./runningRecordStore.ts";
import { createRestoreSetService } from "./restoreSetService.ts";
import { availableMemoryBytes } from "./memoryGuard.ts";
import { removeEphemeralProfile, removeTeamCopy } from "./profileRemoval.ts";
import { CoreApi, type CoreContext, type CoreTeam, type TransferContext } from "./coreApi.ts";
import { CookieImportStore } from "./cookieImportStore.ts";
import { cookieImportPort } from "./cookieImportPort.ts";
import { TeamCookieService } from "./team/teamCookieService.ts";
import { pendingCookieImports } from "./pendingCookieImport.ts";
import { organisationPort } from "./organisationPort.ts";
import { createListenPort } from "./cdpToken.ts";
import { createHiddenDisplays } from "./hiddenDisplays.ts";
import { createWarmupService } from "./warmup/warmupService.ts";
import { buildSolvers } from "./solvers/buildSolvers.ts";
import { createSyncService, stopSyncFirst } from "./sync/syncService.ts";
import { SyncSetupStore } from "./sync/syncSetupStore.ts";
import { createKwinPlacer } from "./sync/kwinPlacement.ts";
import { createProfileBarService } from "./profileBar/profileBarService.ts";
import { withTransferredDevices } from "./transferredDevices.ts";
import { TransferredDeviceStore } from "./transfer/transferredDeviceStore.ts";
import { TransferJobStore } from "./transfer/transferJobStore.ts";
import { ExportService, type ArchiveJobDeps } from "./transfer/exportService.ts";
import { CookieReads } from "./transfer/cookieRead.ts";
import { BackupService } from "./transfer/backupService.ts";
import { BackupStore } from "./transfer/backupStore.ts";
import { createBackupScheduler } from "./transfer/backupScheduler.ts";
import { createRestoreService } from "./transfer/restoreService.ts";
import { extensionLibraryDir } from "./transfer/extensionArchive.ts";
import type { CoreServiceTeam } from "./service.ts";
import { currentRequestActor } from "./httpApi.ts";
import { createActivityLog, type ActivityLog } from "./team/activityLog.ts";
import { activityViaOverride, sessionsWithVia } from "./team/activityVia.ts";
import { createActivityQuery } from "./team/activityQuery.ts";
import { registerActivityRoutes } from "./team/activityRoutes.ts";
import { createAgentTokens } from "./team/agentTokens.ts";
import { runKeyMaintenance } from "./team/keyMaintenance.ts";
import { reapOrphans } from "./team/orphanReaper.ts";
import { createRunLock, type LockClock } from "./team/runLock.ts";
import { createTeamStack, type TeamAccount } from "./team/teamAccount.ts";
import { createTeamAdmin } from "./team/teamAdmin.ts";
import { createTeamArchiver, type TeamArchiver } from "./team/teamArchive.ts";
import { createMcpAuthorize, createTeamAuthHook, systemActor } from "./team/teamAuth.ts";
import { createTransferProgress } from "./team/teamTransferProgress.ts";
import { createTeamCheckout } from "./team/teamCheckout.ts";
import { createTeamConflicts } from "./team/teamConflicts.ts";
import { archiveKey, decryptRecord, encryptRecord } from "./team/teamCrypto.ts";
import { createTeamLaunchGate } from "./team/teamLaunchGate.ts";
import { createTeamPoller, type TeamPollTask } from "./team/teamPoller.ts";
import { createTeamProfileClient, type TeamProfileClient } from "./team/teamProfileClient.ts";
import { createTeamProfileList } from "./team/teamProfileList.ts";
import { registerTeamProfileRoutes } from "./team/teamProfileRoutes.ts";
import { TeamProfileStore } from "./team/teamProfileStore.ts";
import { createTeamRevisions } from "./team/teamRevisions.ts";
import { registerTeamRoutes } from "./team/teamRoutes.ts";
import {
  createTeamSync,
  type TeamActivity,
  type TeamCipher,
  type TeamIdentity,
  type TeamKeys,
} from "./team/teamSync.ts";
import { createExtensionLibrary, type ExtensionLibraryService } from "./extensionLibrary.ts";
import { createExtensionStager } from "./extensionStager.ts";
import { extensionLifecycle } from "./extensionLifecycle.ts";
import { backupToolPort } from "./backupToolPort.ts";
import { createStagingArea } from "./extensionStaging.ts";
import { ExtensionStore } from "./extensionStore.ts";
import { createWebStoreClient } from "./webStoreClient.ts";
import { createStoreCatalog, type StoreCatalog } from "./storeCatalog/storeCatalog.ts";

// The bound of one warm-up captcha run: the chain's own attempt limits end it sooner.
const WARMUP_SOLVE_TIMEOUT_MS = 10 * 60_000;

export async function buildCoreService(config: CoreConfig): Promise<CoreService> {
  const parts = await buildCoreParts(config);
  return createCoreService(parts, {
    host: config.host,
    port: config.port,
    mcp: config.mcp,
    uiDir: config.uiDir,
    engine: parts.context.engines.list().some((engine) => engine.path !== null) ? "real" : "fake",
    // The health route is "ok" only when a real engine can launch now
    // (server-no-gpu spec 2.6). The fake engine has a null path.
    engineReady: () => parts.context.engines.latest()?.path != null,
  });
}

export async function buildCoreParts(config: CoreConfig): Promise<CoreServiceDeps> {
  await mkdir(config.dataRoot, { recursive: true });

  // Opened first: a secrets file open to group or others stops the start here.
  const keychain = await openFileKeychain(join(config.dataRoot, "secrets.json"));
  const db = openDatabase(config.appDbPath);
  const transferredDevices = new TransferredDeviceStore(db);
  // Every consumer resolves a device a restore carried (profile-backup-transfer spec 2.7).
  const deviceDb = withTransferredDevices(
    withCatalog(withProfileJoin(openDeviceDb(config.deviceDbPath), loadProfiles()), deviceCatalog),
    transferredDevices,
  );
  // The owner id marks the jobs of this process in transfer_jobs.
  const jobs = new TransferJobStore(db, `core-${process.pid}-${randomUUID()}`);
  const cookieReads = new CookieReads();

  const profiles = new SqliteProfileStore({ db, dataRoot: config.dataRoot });
  const profileOptions = new ProfileOptionsStore(db);
  const proxyStore = new ProxyStore(db, keychain);
  const settings = new SettingsStore(db, config, settingsDefaults);
  const team = buildTeam({
    db,
    keychain,
    profiles,
    profileOptions,
    proxyStore,
    // proxyControl is set below, before the first record.
    ruleRecords: () => proxyControl.proxyRuleRecords,
    dataRoot: config.dataRoot,
    archiveDeps: () => ({ db, profiles, profileOptions, deviceDb, sessions, jobs, settings, keychain, engineHost, engines, cookieReads }),
  });
  const selfTest = new SelfTestStore(db, profiles, deviceDb);
  const cookieImports = new CookieImportStore(db, keychain);

  const now = (): Date => new Date();
  const engines = await openEngineStore({
    dir: config.engineDir,
    envEnginePath: config.enginePath,
    releaseMajors: releaseMajors(),
    fakeWhenEmpty: true,
  });
  await pruneSnapshots(config.dataRoot, now());
  const realEngine = engines.list().some((engine) => engine.path !== null);
  const engineHost = createEngineHost({ engineArgs: config.engineArgs });
  const intelLookup = createIpIntelLookup();
  const intelCache = new IpIntelCache(db, (ip) => intelLookup.lookup(ip));
  const proxyChecker: ProxyChecker = withIpIntel(createCheckerForConfig(config), (ip) => intelCache.intelFor(ip));
  const identityFor = probeIdentityReader({ profiles, deviceDb, engines, optionsFor: (profileId) => profileOptions.get(profileId) });
  const proxyControl = createProxyControl({
    db,
    keychain,
    proxyStore,
    checker: proxyChecker,
    identityFor,
    recoverySettings: () => settings.leaseRecovery(),
    engineArgs: config.engineArgs,
  });
  await proxyControl.proxyScripts.seedBuiltins(BUILTIN_SCRIPTS);
  // Linux desktops pick a window's dock icon from a desktop entry, so each
  // profile window gets its own class and icon there (spec D37).
  const iconPaths = process.platform === "linux" ? defaultLinuxWindowIconPaths(config.dataRoot) : null;
  const launcher = defaultLinuxProfileLauncher(`http://${config.host}:${config.port}`);
  const hostCompatibility = realEngine ? startHostCompatibility(engines, config, db) : undefined;
  // The library reads the running sessions only when called, after sessions exists.
  const { extensions, storeCatalog } = buildExtensionLibrary(config, db, {
    profiles,
    deviceDb,
    optionsFor: (profileId) => profileOptions.get(profileId),
    // Staging checks a package against the Latest engine (engine-version-updates 2.8).
    engineChromeVersion: () => resolveLaunchEngine(engines, null).version,
    runningSessions: () => sessions.listActive(),
  });
  // The HTTP API sets it when the listener is bound (automation-port 2.9).
  const listenPort = createListenPort();
  const hiddenDisplays = createHiddenDisplays({
    realEngine,
    desktopSessionGap: () => desktopSessionGap(),
    privateScreenGap: privateScreenGap(config),
    hasLiveMove: (binary) => engineHasLiveMove(binary),
  });
  const runningRecord = new RunningRecordStore(db);
  const sessions = createSessionManager({
    engineHost,
    engines,
    dataRoot: config.dataRoot,
    now,
    // The fake engine draws no text, so it gets no font set.
    fontSetFor: async (deviceConfig, userDataDir, launchEngine) =>
      launchEngine.path
        ? launchFontSet(deviceConfig, userDataDir, { storeDir: config.fontStoreDir, platform: process.platform })
        : null,
    extensionsFor: (profileId, engineChromeVersion) => extensions.launchExtensions(profileId, engineChromeVersion),
    onRemovedExtensionData: (profileId, ids) => extensions.removedExtensionData(profileId, ids),
    windowClassFor: iconPaths ? (profile) => writeLinuxWindowIcon(profile, iconPaths, launcher) : undefined,
    profiles,
    deviceDb,
    proxyConfigFor: (proxyId: string | undefined): Promise<ProxyConfig | null> =>
      proxyId ? proxyStore.toProxyConfig(proxyId) : Promise.resolve(null),
    optionsFor: (profileId: string) => profileOptions.get(profileId),
    torEndpoint: () => settings.torEndpoint(),
    checkProxy: (proxyConfig: ProxyConfig) => proxyChecker.check(proxyConfig),
    recordProxyCheck: (proxyId, exitIp, country, latencyMs, intel) =>
      proxyStore.recordCheck(proxyId, exitIp, country, latencyMs, new Date().toISOString(), intel),
    startLease: (profileId, proxyId, timezoneOverride) =>
      proxyControl.proxyLeases.launch(profileId, proxyId, timezoneOverride),
    proxyRules: proxyControl.proxyRuleLifecycle,
    tabLabel: (profileId, tab) => proxyControl.proxyRules.labelled(profileId, tab),
    // context, sync and profileBar are set below, before any engine can exit.
    onEngineExit: (profileId) => {
      sync.sessionChanged(profileId);
      profileBar.engineExited(profileId);
      void removeEphemeralProfile(context, profileId);
    },
    launchGate: team.profiles.gate,
    transferBusy: (profileId) => jobs.launchBlocking(profileId),
    // transfer and solvers are set below, before any session can end.
    onSessionEnded: (profileId) => {
      transfer.scheduler.onProfileStopped(profileId);
      solvers.watchers.sessionEnded(profileId);
      profileBar.sessionEnded(profileId);
    },
    // profileBar is set below, before any launch can start.
    onLaunchStart: (profileId, request) => profileBar.launchStarted(profileId, request),
    onSessionStarted: (session, request) => {
      profileBar.sessionStarted(session, request);
      tabProxyRequests.watch(session);
    },
    onLaunchFailed: (profileId) => profileBar.launchFailed(profileId),
    onSessionMoved: (session, request) => profileBar.sessionMoved(session, request),
    startsOffDesktop: (profileId, request) => profileBar.startsOffDesktop(profileId, request),
    listenPort: listenPort.get,
    // tools is set below, before any launch can start.
    runOnTab: (profileId, tab, task) => tools.runOnTab(profileId, tab, task),
    // sync is set below, before any launch can start.
    inputGuard: (profileId) => sync.guardInput(profileId),
    cookieImports: pendingCookieImports(cookieImports),
    runningRecord,
    hiddenFormFor: (launchEngine) => hiddenDisplays.formFor(launchEngine),
  });
  const tabProxyRequests = createTabProxyRequests({
    // The rules detach when the engine starts to close, which fails the read in flight.
    isLive: (session) =>
      sessions.get(session.profileId) === session && proxyControl.proxyRuleLifecycle.attached(session.profileId) !== undefined,
    log: (line) => process.stderr.write(`${line}\n`),
  });
  const transfer = buildTransfer({
    db,
    dataRoot: config.dataRoot,
    profiles,
    profileOptions,
    deviceDb,
    sessions,
    jobs,
    settings,
    keychain,
    engineHost,
    engines,
    transferredDevices,
    hostCompatibility,
    cookieReads,
  });
  team.profiles.attach(sessions, (profileId) => removeTeamCopy(context, profileId));
  const cookies = new TeamCookieService({ profiles, sessions, store: cookieImports, proxyStore }, team.context);

  const windowClassFor = iconPaths ? linuxWindowClass : () => null;
  const sync = createSyncService({
    sessions,
    profiles,
    deviceDb,
    optionsFor: (profileId) => profileOptions.get(profileId),
    engines,
    setup: new SyncSetupStore(settings),
    windowClassFor,
    kwin: createKwinPlacer(),
    env: process.env,
    // profileBar is set below, before any sync can start.
    onRunChanged: (profileIds, running) => profileBar.syncChanged(profileIds, running),
  });
  const engine = realEngine ? "real" : "fake";
  // One dispatcher for the MCP server and the HTTP tool route (python-client D2).
  // A sync refuses agent input on its profiles (window-synchronizer spec D14).
  // An MCP call needs the profile's Allow agents switch (app spec D26).
  const profileNames = profileNameReader(db);
  const tools = createToolDispatcher(
    sessionResolver({
      sessions,
      profileNames,
      engine,
      // context is set below, before an MCP client can connect.
      queryProfiles: (query) => new CoreApi(context).listProfiles(query),
    }),
    {
      inputGuard: (profileId) => sync.guardInput(profileId),
      agentGuard: allowAgentsGuard(profileOptions, db),
      cookieFiles: cookies,
      profiles: profileLifecycle({
        profileNames,
        api: () => new CoreApi(context),
        sessions,
        agentDisplay: () => settings.agentDisplay(),
      }),
      backups: backupToolPort({ api: () => new CoreApi(context) }),
      proxyRules: proxyRuleActions(() => context),
      extensionLifecycle: extensionLifecycle({
        library: extensions,
        optionsFor: (profileId) => profileOptions.get(profileId),
        session: (profileId) => sessions.get(profileId),
        libraryDir: extensionLibraryDir(config.dataRoot),
      }),
      // solvers is set below, before an MCP client can connect.
      captcha: {
        state: (profileId, tabId) => solvers.service.state(profileId, tabId),
        solveNow: (profileId, tabId, timeoutMs) => solvers.service.solveNow(profileId, tabId, timeoutMs),
      },
    },
  );
  const mcpServer = createMcpServerHost(tools);
  // The watcher acts on the tab lane of the agents' dispatcher (captcha-solvers D9).
  const solvers = buildSolvers({
    db,
    keychain,
    sessions,
    lane: (profileId, tabId, task) => tools.runOnTab(profileId, tabId, task),
    modeOf: (profileId) => profileOptions.get(profileId).solverMode,
    isSyncFollower: (profileId) => sync.roleOf(profileId) === "follower",
    routedUpstream: (profileId, tab) => proxyControl.proxyRules.routedUpstream(profileId, tab),
    now,
  });
  solvers.watchers.start();
  const providerClient = createProviderClient();

  const context: CoreContext = {
    profiles,
    profileOptions,
    deviceDb,
    proxyStore,
    settings,
    selfTest,
    sessions,
    proxyChecker,
    providerClient,
    keychain,
    engines,
    dataRoot: config.dataRoot,
    now,
    ...proxyControl,
    tabProxyRequests,
    removeWindowIcon: iconPaths ? (profileId) => removeLinuxWindowIcon(profileId, iconPaths) : undefined,
    hostCompatibility,
    machineChecks: createMachineChecks({
      hostCompatibility: hostCompatibility ?? null,
      fontStoreDir: config.fontStoreDir,
      deviceDb,
      latestEngine: () => engines.latest(),
      now,
    }),
    tools,
    extensions,
    cookieImports,
    cookies,
    listenPort,
    sync,
    transfer,
    team: team.context,
    hiddenDisplays,
  };
  const profileBar = createProfileBarService({
    sessions,
    mode: () => settings.windowMode(),
    dock: () => settings.profileBarDock(),
    relaunch: (profileId) => new CoreApi(context).launchProfile(profileId, "visible", true, false, "ui"),
    stop: (profileId) => new CoreApi(context).stopProfile(profileId, "ui"),
    inSync: (profileId) => sync.roleOf(profileId) !== undefined,
    corePort: listenPort.get,
    ...(iconPaths ? { appIdFor: (profileIds: readonly string[]) => linuxGroupAppId(profileIds, iconPaths, launcher) } : {}),
    env: process.env,
  });
  context.profileBar = profileBar;
  // The warm-up gate checks a static proxy as the check route does, so the
  // tile shows the exit it read (profile-warmup spec 2.8).
  const api = new CoreApi(context);
  context.warmup = createWarmupService({
    db,
    profiles,
    profileOptions,
    deviceDb,
    sessions: sessionsWithVia(sessions, "warmup"),
    tools,
    proxyStore,
    proxyLeases: proxyControl.proxyLeases,
    checkProfileProxy: (profileId) => api.checkProfileProxy(profileId),
    selfTest,
    hiddenDisplayGap: (profileId) => api.hiddenDisplayGap(profileId),
    concurrency: () => settings.warmupConcurrency(),
    captcha: {
      solvingOn: (profileId) => solvers.service.solvingOn(profileId),
      solve: (profileId) => solvers.service.solveForWarmup(profileId, WARMUP_SOLVE_TIMEOUT_MS),
    },
  });

  const batches = createBatchJobs({
    db,
    ctx: { ...context, sessions: sessionsWithVia(sessions, "bulk") },
    availableMemoryBytes,
    organisation: organisationPort(profiles, profileOptions),
    cookies: cookieImportPort(cookies),
  });

  return {
    context,
    mcpServer,
    sessions: stopSyncFirst(sessions, sync),
    batches,
    restore: createRestoreSetService(runningRecord, batches),
    team: team.service(context),
    solvers: solvers.service,
    storeCatalog,
    // The watchers stop before the database closes, so no run writes an event after it.
    dispose: async () => {
      await solvers.watchers.stop();
      transfer.scheduler.stop();
      db.close();
      deviceDb.close();
    },
  };
}

interface TransferWiring {
  db: Db;
  dataRoot: string;
  profiles: SqliteProfileStore;
  profileOptions: ProfileOptionsStore;
  deviceDb: DeviceDb;
  sessions: SessionManager;
  jobs: TransferJobStore;
  settings: SettingsStore;
  keychain: KeychainStore;
  engineHost: EngineHost;
  engines: EngineStore;
  transferredDevices: TransferredDeviceStore;
  hostCompatibility: HostCompatibility | undefined;
  cookieReads: CookieReads;
}

// Export, backup, restore and the backup schedule over one job store
// (profile-backup-transfer spec 2.10 to 2.14).
function buildTransfer(wiring: TransferWiring): TransferContext {
  const { db, jobs, keychain, sessions, settings, deviceDb, hostCompatibility } = wiring;
  const archive: ArchiveJobDeps = {
    cookieReads: wiring.cookieReads,
    db,
    profiles: wiring.profiles,
    profileOptions: wiring.profileOptions,
    deviceDb,
    sessions,
    jobs,
    settings,
    keychain,
    engineHost: wiring.engineHost,
    engines: wiring.engines,
  };
  const backups = new BackupService({ ...archive, store: new BackupStore(db) });
  const restore = createRestoreService({
    db,
    dataRoot: wiring.dataRoot,
    keychain,
    deviceDb,
    transferredDevices: wiring.transferredDevices,
    settings,
    sessions,
    jobs,
    backups,
    fitter: hostCompatibility ? () => hostCompatibility.fitter() : undefined,
    latestEngine: () => wiring.engines.latest(),
  });
  const scheduler = createBackupScheduler({ db, profiles: wiring.profiles, sessions, backups, settings, clock: () => new Date() });
  return { jobs, cookieReads: wiring.cookieReads, exports: new ExportService(archive), backups, restore, scheduler };
}

type LibraryParts = Pick<
  Parameters<typeof createExtensionLibrary>[0],
  "profiles" | "deviceDb" | "optionsFor" | "engineChromeVersion" | "runningSessions"
>;

// The library lives in <dataDir>/extensions (profile-extensions spec 2.4). The
// Web Store client uses the machine's direct connection (D6).
function buildExtensionLibrary(
  config: CoreConfig,
  db: Db,
  parts: LibraryParts,
): { extensions: ExtensionLibraryService; storeCatalog: StoreCatalog } {
  const libraryDir = extensionLibraryDir(config.dataRoot);
  const staging = createStagingArea({ root: join(libraryDir, ".staging") });
  const webStore = createWebStoreClient();
  const stager = createExtensionStager({ staging, webStore, engineChromeVersion: parts.engineChromeVersion });
  const store = new ExtensionStore(db);
  const storeCatalog = createStoreCatalog({
    db,
    libraryDir,
    installedIds: () => new Set(store.list().map((row) => row.id)),
    readStaged: (stageId) => stager.readStaged(stageId),
    chromeVersion: parts.engineChromeVersion,
  });
  return {
    extensions: createExtensionLibrary({ ...parts, store, staging, stager, webStore, libraryDir }),
    storeCatalog,
  };
}

// The first start of each engine binary probes it in the background (hardware-
// leaks spec 2.9, engine-version-updates R2); the device list waits for the probe
// of the Latest engine. The fake engine draws nothing, so it runs every device.
function startHostCompatibility(engines: EngineStore, config: CoreConfig, db: Db): HostCompatibility {
  const compatibility = createEngineCompatibility({
    engines,
    engineArgs: config.engineArgs,
    store: new HostCapabilityStore(db),
    fontStoreDir: config.fontStoreDir,
    probe: runHostProbe,
  });
  compatibility.probeAll().then(
    (states) => {
      for (const state of states) if (state.problem) process.stderr.write(`host compatibility: ${state.problem}\n`);
    },
    (error: unknown) => {
      process.stderr.write(`host compatibility probe failed: ${error instanceof Error ? error.message : String(error)}\n`);
    },
  );
  return compatibility;
}

// The reason the private screen cannot run on this host, or null
// (hidden-display spec 2.7).
function privateScreenGap(config: CoreConfig): () => string | null {
  return () => {
    try {
      assertSharedPasswordStore(config.engineArgs);
      hiddenDisplayTools(currentHiddenDisplayHost());
      return null;
    } catch (error) {
      if (error instanceof HiddenDisplayUnavailableError) return error.message;
      throw error;
    }
  };
}

// Parse the "host:port" TOR SOCKS endpoint from the config. An unset or malformed
// value yields undefined, so a TOR launch fails with a clear error instead of a
// silent route over a wrong address.
interface TeamInputs {
  db: Db;
  keychain: KeychainStore;
  profiles: ProfileStore;
  profileOptions: ProfileOptionsStore;
  proxyStore: ProxyStore;
  ruleRecords: () => RuleRecords;
  dataRoot: string;
  // The archive job deps of the profile-backup-transfer pack, read at each pack.
  archiveDeps(): ArchiveJobDeps;
}

// The team of a core (team-sharing spec 2.3 to 2.12). With no team configured
// every part is idle: the auth hook passes, no profile has a team row, and each
// poll task returns at once (R113).
function buildTeam(inputs: TeamInputs) {
  const stack = createTeamStack({ db: inputs.db, keychain: inputs.keychain });
  const { http, keyring, account } = stack;
  const tokens = createAgentTokens({ http });
  const admin = createTeamAdmin({ http, keyring, account });
  const activityLog = createActivityLog({ db: inputs.db, http, keyring, account });
  const identity = teamIdentity(account);
  const profiles = buildTeamProfiles({
    db: inputs.db,
    client: createTeamProfileClient(http),
    identity,
    keys: keyring,
    cipher: { encryptRecord, decryptRecord, archiveKey },
    activity: teamActivity(activityLog, account),
    profiles: inputs.profiles,
    profileOptions: inputs.profileOptions,
    proxyStore: inputs.proxyStore,
    ruleRecords: inputs.ruleRecords,
    dataRoot: inputs.dataRoot,
    archiver: createTeamArchiver(inputs.archiveDeps),
  });
  const whenActive = (task: () => Promise<unknown>): TeamPollTask => async () => {
    if (account.isTeamActive()) await task();
  };
  const whenOnline = (task: () => Promise<unknown>): TeamPollTask => async () => {
    if (identity.isOnline()) await task();
  };
  const poller = createTeamPoller({
    tasks: [
      whenActive(() => account.refresh()),
      whenOnline(() => runKeyMaintenance({ http, keyring, account })),
      whenActive(() => profiles.list.refresh()),
      whenOnline(() => activityLog.flush()),
      whenOnline(profiles.retryTask),
    ],
  });
  const context: CoreTeam = {
    store: profiles.store,
    identity,
    keys: keyring,
    sync: profiles.sync,
    progress: profiles.progress,
    launchReport: (profileId) => profiles.launch.takeLaunchReport(profileId),
    activity: profiles.activity,
    client: profiles.client,
    now: () => Date.now(),
  };
  const auth = { account, tokens };
  function service(core: CoreContext): CoreServiceTeam {
    const api = new CoreApi(core);
    return {
      http: {
        authHook: createTeamAuthHook(auth),
        routes: [
          (app) => registerTeamRoutes(app, { account, admin, activity: activityLog }),
          (app) =>
            registerTeamProfileRoutes(app, {
              store: profiles.store,
              sync: profiles.sync,
              gate: profiles.launch,
              conflicts: profiles.conflicts,
              revisions: profiles.revisions,
              checkout: profiles.checkout,
              launch: (profileId, display) => api.launchProfile(profileId, display),
              summary: (profileId) => api.profileSummaryOf(profileId),
            }),
          (app) =>
            registerActivityRoutes(app, { query: createActivityQuery({ http, keyring, account }), account }),
        ],
      },
      mcpAuthorize: createMcpAuthorize(auth),
      async beforeListen() {
        await account.init();
        await profiles.reap();
      },
      afterListen: () => poller.start(),
      beforeStop() {
        poller.stop();
        profiles.dispose();
      },
    };
  }
  return { context, profiles, service };
}

function teamIdentity(account: TeamAccount): TeamIdentity {
  return {
    isActive: () => !["off", "signed_out"].includes(account.status().state),
    isOnline: () => account.status().state === "online",
    // An agent token acts with its capped subject (spec 2.4 step 6).
    subject: () => currentRequestActor()?.subject ?? account.subject(),
    machine: () => {
      const machine = account.status().machine;
      return machine ? { id: machine.id, name: machine.name } : null;
    },
    user: () => account.status().user,
  };
}

// Each event also starts a flush, so it reaches the server with no wait for the
// next poll; the flush runs after the open transaction commits.
function teamActivity(log: ActivityLog, account: TeamAccount): TeamActivity {
  const actorNow = () => {
    const actor = currentRequestActor() ?? systemActor(account);
    const via = activityViaOverride();
    return via ? { ...actor, via } : actor;
  };
  const local = (event: Parameters<TeamActivity["record"]>[0]) => ({
    action: event.action,
    actor: actorNow(),
    profileId: event.profileId,
    groupId: event.groupId,
    ...(event.profileName === null ? {} : { profileName: event.profileName }),
    detail: event.detail,
  });
  const flushSoon = () =>
    setImmediate(() => {
      log.flush().catch((error: unknown) => process.stderr.write(`activity flush failed: ${String(error)}\n`));
    });
  return {
    record: (event) => {
      log.record(local(event));
      flushSoon();
    },
    recordInTx: (event) => {
      log.recordInTx(local(event));
      flushSoon();
    },
  };
}

export interface TeamProfileParts {
  db: Db;
  client: TeamProfileClient;
  identity: TeamIdentity;
  keys: TeamKeys;
  cipher: TeamCipher;
  activity: TeamActivity;
  profiles: ProfileStore;
  profileOptions: ProfileOptionsStore;
  proxyStore: ProxyStore;
  ruleRecords?: () => RuleRecords;
  dataRoot: string;
  clock?: LockClock;
  archiver: TeamArchiver;
}

// The team profile services over one app.db: the run lock, sync, conflicts,
// revisions, checkout, the launch gate and the list poll. attach gives them
// the session manager, which takes the gate, so the two link after both exist.
export function buildTeamProfiles(parts: TeamProfileParts) {
  const store = new TeamProfileStore(parts.db);
  let sessions: SessionManager | null = null;
  let removeLocal: (profileId: string) => Promise<void> = async () => {};
  const isRunning = (profileId: string) => sessions?.get(profileId) !== undefined;
  const common = { store, identity: parts.identity, activity: parts.activity, profiles: parts.profiles, isRunning };
  const runLock = createRunLock({
    client: parts.client,
    ...(parts.clock ? { clock: parts.clock } : {}),
    handlers: {
      onStopRequested: (profileId) => void stopHeld(profileId, "takeover"),
      onSelfStop: (profileId) => void stopHeld(profileId, "self_stop"),
    },
  });
  const conflicts = createTeamConflicts({ ...common, client: parts.client, runLock, dataRoot: parts.dataRoot }, () => sync);
  const progress = createTransferProgress();
  const sync = createTeamSync({
    ...common,
    client: parts.client,
    runLock,
    archiver: parts.archiver,
    progress,
    keys: parts.keys,
    cipher: parts.cipher,
    profileOptions: parts.profileOptions,
    proxyStore: parts.proxyStore,
    ...(parts.ruleRecords ? { ruleRecords: parts.ruleRecords } : {}),
    dataRoot: parts.dataRoot,
    onConflict: (profileId, error) => conflicts.mark(profileId, error),
  });
  const revisions = createTeamRevisions({ ...common, client: parts.client, runLock }, sync);
  const checkout = createTeamCheckout({ ...common, client: parts.client, runLock }, sync);
  const launch = createTeamLaunchGate({ ...common, client: parts.client, runLock }, sync);
  const list = createTeamProfileList({ store, client: parts.client, identity: parts.identity, sync, removeLocal: (id) => removeLocal(id) });

  // A heartbeat that asks for a stop, or a server silent for 120 s, ends the session.
  async function stopHeld(profileId: string, reason: "takeover" | "self_stop"): Promise<void> {
    if (sessions?.get(profileId)) return sessions.stop(profileId, reason);
    if (reason === "takeover") await sync.upload(profileId, { release: true });
  }

  let lastRetryAt = 0;
  return {
    store,
    client: parts.client,
    activity: parts.activity,
    runLock,
    sync,
    progress,
    conflicts,
    revisions,
    checkout,
    launch,
    list,
    gate: launch.gate,
    attach(manager: SessionManager, remove: (profileId: string) => Promise<void>): void {
      sessions = manager;
      removeLocal = remove;
    },
    // Upload retry every 60 s and the 30-day conflict folder sweep (spec 2.8, 2.9).
    async retryTask(): Promise<void> {
      if (Date.now() - lastRetryAt < 60_000) return;
      lastRetryAt = Date.now();
      await sync.retryPending();
      await conflicts.sweep();
    },
    reap: () => reapOrphans({ store }),
    dispose: () => runLock.dispose(),
  };
}

export type TeamProfiles = ReturnType<typeof buildTeamProfiles>;
