// A core over real stores for the provider and script proxy tests. The engine host
// is the real one with a process double and a relay double, so a launch runs the
// whole lease path with no browser and no network. The checker is a stub.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import type { ProxyConfig } from "@antidetect/contracts";
import { createEngineHost, type EngineExit } from "@antidetect/engine-host";
import { createToolDispatcher } from "@antidetect/mcp";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import type { GateRunDeps, JsonHttpClient, KeychainStore, LeaseManager, ProxyCheckResult, ProxyChecker } from "@antidetect/proxy";
import {
  CoreApi,
  ProfileOptionsStore,
  ProxyStore,
  SelfTestStore,
  SettingsStore,
  buildHttpApi,
  createProxyControl,
  createSessionManager,
  openDeviceDb,
  probeIdentityReader,
  profileNameReader,
  resolveConfig,
  sessionResolver,
  settingsDefaults,
  staticEngineStore,
  type CoreContext,
  type ProxyControl,
  type SessionManager,
} from "../../src/index.ts";
import type { HttpApiOptions } from "../../src/httpApi.ts";

const requireFromHere = createRequire(import.meta.url);

export function seedDesktopDevice(dbPath: string): void {
  const schema = readFileSync(requireFromHere.resolve("@antidetect/contracts/db/device-schema.sql"), "utf8");
  const config = sampleDesktopConfig();
  const db = new Database(dbPath);
  db.exec(schema);
  db.prepare(
    `INSERT OR IGNORE INTO device_profiles
     (id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run("dev-desktop", "windows-laptop", "Windows 11", config.chromeVersion, "141.0.0.0", "141.9999.0.0", "generator", new Date().toISOString(), JSON.stringify(config)); // publish-audit: allow version string
  db.close();
}

// A checker that answers reachable with a new exit per call, in the country given.
export function stubLeaseChecker(country = "US"): ProxyChecker & { configs: ProxyConfig[] } {
  const configs: ProxyConfig[] = [];
  return {
    configs,
    async check(config): Promise<ProxyCheckResult> {
      configs.push(config);
      return {
        reachable: true,
        exitIp: `203.0.113.${configs.length}`,
        country,
        timezone: "America/Chicago",
        timezoneMismatch: false,
        latencyMs: 30,
        dnsThroughProxy: true,
        webrtcExitOnly: true,
      };
    },
  };
}

export interface Harness {
  app: FastifyInstance;
  db: Db;
  sessions: SessionManager;
  control: ProxyControl;
  checker: ReturnType<typeof stubLeaseChecker>;
  relayManagers: LeaseManager[];
  // Every response body the harness saw, for the secret scan.
  bodies: string[];
  request(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown): Promise<{ status: number; body: unknown }>;
  close(): Promise<void>;
}

export interface HarnessOptions {
  dir: string;
  keychain: KeychainStore;
  http?: JsonHttpClient;
  checker?: ReturnType<typeof stubLeaseChecker>;
  // Fake gate probes. Absent, a gated lease would probe through the real lease.
  gateRun?: GateRunDeps;
  // Options of the HTTP API, such as a team auth hook.
  httpOptions?: HttpApiOptions;
}

export function startHarness(options: HarnessOptions): Harness {
  const deviceDbPath = join(options.dir, "devices.db");
  seedDesktopDevice(deviceDbPath);
  const config = resolveConfig({ dataDir: options.dir, deviceDbPath });
  const db = openDatabase(join(options.dir, "app.db"));
  const deviceDb = openDeviceDb(deviceDbPath);
  const profiles = new SqliteProfileStore({ db, dataRoot: options.dir });
  const profileOptions = new ProfileOptionsStore(db);
  const proxyStore = new ProxyStore(db, options.keychain);
  const checker = options.checker ?? stubLeaseChecker();
  // One real engine path, so a launch takes the relay path of a real engine.
  const engines = staticEngineStore([
    {
      version: "141.0.7390.54",
      major: 141,
      target: "env",
      source: "env",
      path: "/opt/engine/chrome",
      folder: null,
      stableDate: null,
      nextStableDate: null,
      installedAt: new Date(0).toISOString(),
      condition: "ok",
      problem: null,
    },
  ]);
  const control = createProxyControl({
    db,
    keychain: options.keychain,
    proxyStore,
    checker,
    identityFor: probeIdentityReader({ profiles, deviceDb, engines, optionsFor: (profileId) => profileOptions.get(profileId) }),
    ...(options.http ? { http: options.http } : {}),
    ...(options.gateRun ? { gateRun: options.gateRun } : {}),
    sleep: async () => {},
  });

  const relayManagers: LeaseManager[] = [];
  const engineHost = createEngineHost({
    endpointGraceMs: 20,
    spawner: {
      spawn: () => {
        let finish: (exit: EngineExit) => void = () => {};
        const exited = new Promise<EngineExit>((resolve) => (finish = resolve));
        return { pid: 5150, exited, kill: () => finish({ code: null, signal: "SIGTERM" }) };
      },
    },
    startLeaseRelay: async (manager) => {
      relayManagers.push(manager);
      return { endpoint: { host: "127.0.0.1", port: 41000 }, proxy: { type: "HTTP", host: "127.0.0.1", port: 41000 }, close: async () => {} };
    },
  });
  const sessions = createSessionManager({
    engineHost,
    engines,
    dataRoot: options.dir,
    profiles,
    deviceDb,
    proxyConfigFor: (proxyId) => (proxyId ? proxyStore.toProxyConfig(proxyId) : Promise.resolve(null)),
    optionsFor: (profileId) => profileOptions.get(profileId),
    startLease: (profileId, proxyId, timezoneOverride) => control.proxyLeases.launch(profileId, proxyId, timezoneOverride),
  });

  const context: CoreContext = {
    profiles,
    profileOptions,
    deviceDb,
    proxyStore,
    settings: new SettingsStore(db, config, settingsDefaults),
    selfTest: new SelfTestStore(db, profiles, deviceDb),
    sessions,
    tools: createToolDispatcher(sessionResolver({ sessions, profileNames: profileNameReader(db), engine: "fake" })),
    proxyChecker: checker,
    providerClient: { listEndpoints: async () => [] },
    keychain: options.keychain,
    engines,
    dataRoot: options.dir,
    ...control,
  };
  const app = buildHttpApi(new CoreApi(context), options.httpOptions);
  const bodies: string[] = [];

  return {
    app,
    db,
    sessions,
    control,
    checker,
    relayManagers,
    bodies,
    async request(method, url, payload) {
      const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
      bodies.push(res.body);
      return { status: res.statusCode, body: res.body.length > 0 ? res.json() : null };
    },
    async close() {
      await sessions.stopAll();
      await app.close();
      db.close();
      deviceDb.close();
    },
  };
}
