// A core over real stores and the fake engine host for the proxy assignment
// tests. It gives the CoreApi, its context and the HTTP app, driven with Fastify
// inject, so no socket and no window opens.

import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { createEngineHost } from "@antidetect/engine-host";
import { createToolDispatcher } from "@antidetect/mcp";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import type { KeychainStore } from "@antidetect/proxy";
import {
  CoreApi,
  ProfileOptionsStore,
  ProxyStore,
  SelfTestStore,
  SettingsStore,
  buildHttpApi,
  createProxyControl,
  createSessionManager,
  fakeEngineList,
  openDeviceDb,
  probeIdentityReader,
  releaseMajors,
  profileNameReader,
  resolveConfig,
  sessionResolver,
  settingsDefaults,
  staticEngineStore,
  type CoreContext,
} from "../../src/index.ts";
import { seedDesktopDevice, stubLeaseChecker } from "./proxyHarness.ts";

export interface AssignHarness {
  api: CoreApi;
  ctx: CoreContext;
  db: Db;
  app: FastifyInstance;
  close(): Promise<void>;
}

export function startAssignHarness(dir: string, keychain: KeychainStore): AssignHarness {
  const deviceDbPath = join(dir, "devices.db");
  seedDesktopDevice(deviceDbPath);
  const config = resolveConfig({ dataDir: dir, deviceDbPath, port: 0 });
  const db = openDatabase(join(dir, "app.db"));
  const deviceDb = openDeviceDb(deviceDbPath);
  const profiles = new SqliteProfileStore({ db, dataRoot: dir });
  const profileOptions = new ProfileOptionsStore(db);
  const proxyStore = new ProxyStore(db, keychain);
  const checker = stubLeaseChecker();
  const sessions = createSessionManager({
    engineHost: createEngineHost({}),
    profiles,
    deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: (profileId) => profileOptions.get(profileId),
  });
  const ctxEngines = staticEngineStore(fakeEngineList(releaseMajors()));
  const ctx: CoreContext = {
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
    keychain,
    engines: ctxEngines,
    dataRoot: dir,
    ...createProxyControl({
      db,
      keychain,
      proxyStore,
      checker,
      identityFor: probeIdentityReader({ profiles, deviceDb, engines: ctxEngines, optionsFor: (id) => profileOptions.get(id) }),
      sleep: async () => {},
    }),
  };
  const api = new CoreApi(ctx);
  const app = buildHttpApi(api);
  return {
    api,
    ctx,
    db,
    app,
    async close() {
      await sessions.stopAll();
      await app.close();
      db.close();
      deviceDb.close();
    },
  };
}
