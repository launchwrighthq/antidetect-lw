// One core of a team test: real app and device databases, the reference fake
// engine, the team profile services of buildCore over a StubTeamServer, and a
// stub identity a test sets online or offline. Two cores on one stub server
// play two machines. The group key and its name are the same on every core.

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { DeviceConfig, GroupLevel, TeamRole } from "@antidetect/contracts";
import { createEngineHost } from "@antidetect/engine-host";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createMcpServerHost, createToolDispatcher } from "@antidetect/mcp";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, createProviderClient, type ProxyChecker } from "@antidetect/proxy";
import { buildTeamProfiles, type TeamProfiles } from "../../src/buildCore.ts";
import { CoreApi, type CoreContext } from "../../src/coreApi.ts";
import { resolveConfig, settingsDefaults } from "../../src/config.ts";
import { openDeviceDb, type DeviceDb } from "../../src/deviceDb.ts";
import { ProfileOptionsStore } from "../../src/profileOptionsStore.ts";
import { createProxyChecker } from "../../src/proxyChecker.ts";
import { createProxyControl } from "../../src/proxyControl.ts";
import { probeIdentityReader } from "../../src/launchDevice.ts";
import { ProxyStore } from "../../src/proxyStore.ts";
import { removeTeamCopy } from "../../src/profileRemoval.ts";
import { createCoreService, type CoreService } from "../../src/service.ts";
import { SelfTestStore } from "../../src/selfTestStore.ts";
import { createSessionManager, type SessionManager } from "../../src/sessionManager.ts";
import { sessionResolver } from "../../src/mcpTarget.ts";
import { profileNameReader } from "../../src/profileNames.ts";
import { SettingsStore } from "../../src/settingsStore.ts";
import { fakeEngineList, staticEngineStore } from "../../src/engineStore.ts";
import { releaseMajors } from "../../src/engineRelease.ts";
import type { LockClock } from "../../src/team/runLock.ts";
import { createTeamArchiver } from "../../src/team/teamArchive.ts";
import { TransferJobStore } from "../../src/transfer/transferJobStore.ts";
import { archiveKey, decryptRecord, encryptRecord } from "../../src/team/teamCrypto.ts";
import type { TeamEventInput, TeamIdentity } from "../../src/team/teamSync.ts";
import { StubControl, type StubClient, type StubTeamServer } from "./teamProfileStub.ts";

export const GROUP = "g1";
export const GROUP_NAME = "Team A";
const groupKey = randomBytes(32);

export class StubIdentity implements TeamIdentity {
  online = true;
  role: TeamRole = "member";
  grants: Record<string, GroupLevel> = { [GROUP]: "member" };
  constructor(
    readonly machineId: string,
    readonly machineName: string,
    readonly userId: string,
    readonly email: string,
  ) {}
  isActive = () => true;
  isOnline = () => this.online;
  subject = () => ({ role: this.role, grants: this.grants });
  machine = () => ({ id: this.machineId, name: this.machineName });
  user = () => ({ id: this.userId, email: this.email });
}

export interface FakeClock extends LockClock {
  advance(ms: number): Promise<void>;
}

export function fakeClock(start = Date.now()): FakeClock {
  let now = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; work: () => void }>();
  return {
    now: () => now,
    setTimeout(work, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, work });
      return id;
    },
    clearTimeout(handle) {
      timers.delete(handle as number);
    },
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].work();
        await settle();
      }
      now = target;
      await settle();
    },
  };
}

// Polls a condition in real time; the engine stops take real milliseconds.
export async function waitFor(condition: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`condition not met in ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export async function settle(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await new Promise((resolve) => setImmediate(resolve));
}

export interface TeamTestCore {
  dir: string;
  db: Db;
  deviceDb: DeviceDb;
  profiles: SqliteProfileStore;
  proxyStore: ProxyStore;
  sessions: SessionManager;
  team: TeamProfiles;
  api: CoreApi;
  context: CoreContext;
  identity: StubIdentity;
  client: StubClient;
  control: StubControl;
  events: TeamEventInput[];
  createProfile(name: string): Promise<string>;
  close(): Promise<void>;
}

export interface TeamTestCoreOptions {
  machine: string;
  user?: string;
  clock?: LockClock;
  // Absent, the real check services run.
  checker?: ProxyChecker;
}

function seedDevice(dbPath: string, config: DeviceConfig): void {
  const schema = readFileSync(createRequire(import.meta.url).resolve("@antidetect/contracts/db/device-schema.sql"), "utf8");
  const db = new Database(dbPath);
  db.exec(schema);
  db.prepare(
    `INSERT OR REPLACE INTO device_profiles
     (id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump)
     VALUES ('dev-desktop', 'windows-laptop', 'Windows 11', ?, '141.0.0.0', '141.9999.0.0', 'generator', ?, ?, 0)`, // publish-audit: allow version string
  ).run(config.chromeVersion, new Date().toISOString(), JSON.stringify(config));
  db.close();
}

export async function startTeamTestCore(dir: string, server: StubTeamServer, options: TeamTestCoreOptions): Promise<TeamTestCore> {
  const deviceDbPath = join(dir, "devices.db");
  seedDevice(deviceDbPath, sampleDesktopConfig());
  const config = resolveConfig({ dataDir: dir, deviceDbPath, port: 0 });
  const db = openDatabase(join(dir, "app.db"));
  const deviceDb = openDeviceDb(deviceDbPath);
  const keychain = createInMemoryKeychain();
  const profiles = new SqliteProfileStore({ db, dataRoot: dir });
  const profileOptions = new ProfileOptionsStore(db);
  const proxyStore = new ProxyStore(db, keychain);
  const user = options.user ?? `${options.machine}-user`;
  const identity = new StubIdentity(`machine-${options.machine}`, options.machine, `user-${user}`, `${user}@example.com`);
  const control = new StubControl();
  const client = server.client(
    { machineId: identity.machineId, machineName: identity.machineName, userId: identity.userId, userEmail: identity.email },
    control,
  );
  const events: TeamEventInput[] = [];
  const settings = new SettingsStore(db, config, settingsDefaults);
  const engineHost = createEngineHost({});
  const engines = staticEngineStore(fakeEngineList(releaseMajors()));
  const jobs = new TransferJobStore(db, `core-test-${options.machine}`);
  const team = buildTeamProfiles({
    db,
    client,
    identity,
    keys: {
      currentKey: (groupId) => (groupId === GROUP ? { key: groupKey, version: 1 } : null),
      keyFor: (groupId, version) => (groupId === GROUP && version === 1 ? groupKey : null),
      groupName: (groupId) => (groupId === GROUP ? GROUP_NAME : null),
    },
    cipher: { encryptRecord, decryptRecord, archiveKey },
    activity: { record: (event) => events.push(event), recordInTx: (event) => events.push(event) },
    profiles,
    profileOptions,
    proxyStore,
    ruleRecords: () => proxyControl.proxyRuleRecords,
    dataRoot: dir,
    archiver: createTeamArchiver(() => ({ db, profiles, profileOptions, deviceDb, sessions, jobs, settings, keychain, engineHost, engines })),
    ...(options.clock ? { clock: options.clock } : {}),
  });
  const checker = options.checker ?? createProxyChecker(config);
  const proxyControl = createProxyControl({
    db,
    keychain,
    proxyStore,
    checker,
    identityFor: probeIdentityReader({ profiles, deviceDb, engines, optionsFor: (id) => profileOptions.get(id) }),
  });
  const sessions = createSessionManager({
    engineHost,
    proxyRules: proxyControl.proxyRuleLifecycle,
    profiles,
    deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: (profileId) => profileOptions.get(profileId),
    launchGate: team.gate,
  });
  const context: CoreContext = {
    profiles,
    profileOptions,
    deviceDb,
    proxyStore,
    settings,
    selfTest: new SelfTestStore(db, profiles, deviceDb),
    sessions,
    tools: createToolDispatcher(sessionResolver({ sessions, profileNames: profileNameReader(db), engine: "fake" })),
    proxyChecker: checker,
    providerClient: createProviderClient(),
    keychain,
    engines,
    dataRoot: dir,
    ...proxyControl,
    team: {
      store: team.store,
      identity,
      keys: { groupName: (groupId) => (groupId === GROUP ? GROUP_NAME : null) },
      sync: team.sync,
      progress: team.progress,
      launchReport: (profileId) => team.launch.takeLaunchReport(profileId),
      activity: team.activity,
      client,
      now: () => Date.now(),
    },
  };
  team.attach(sessions, (profileId) => removeTeamCopy(context, profileId));
  const api = new CoreApi(context);
  return {
    dir,
    db,
    deviceDb,
    profiles,
    proxyStore,
    sessions,
    team,
    api,
    context,
    identity,
    client,
    control,
    events,
    async createProfile(name) {
      return (await api.createProfile({ name, deviceProfileId: "dev-desktop" })).id;
    },
    async close() {
      team.dispose();
      await sessions.stopAll();
      for (const row of team.store.list()) await team.sync.idle(row.profileId);
      await settle();
      db.close();
      deviceDb.close();
    },
  };
}

// An HTTP service over a test core whose start runs the orphan reap before
// /api listens, as buildCore does. onRoutes runs while the routes register.
export function serviceFor(core: TeamTestCore, onRoutes: () => void = () => {}): CoreService {
  return createCoreService(
    {
      context: core.context,
      mcpServer: createMcpServerHost(core.context.tools),
      sessions: core.sessions,
      team: {
        http: { authHook: async () => {}, routes: [() => onRoutes()] },
        mcpAuthorize: async () => (serve) => serve(),
        beforeListen: async () => {
          await core.team.reap();
        },
        afterListen: () => {},
        beforeStop: () => core.team.dispose(),
      },
    },
    { host: "127.0.0.1", port: 0, mcp: { enabled: false, host: "127.0.0.1", port: 0 }, engine: "fake" },
  );
}
