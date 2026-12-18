// A running core with the cookie file service, as buildCore wires it, over
// real stores, the reference fake engine, an in-memory keychain and a private
// socket folder under the temp dir. A test can hold or fail a launch and reads
// each launch's options and handoff file.

import { readFileSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import type { CookieImportHandoff, DeviceConfig } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createEngineHost, type EngineHost, type EngineLaunchOptions, type EngineProcess } from "@antidetect/engine-host";
import { createMcpServerHost, createToolDispatcher } from "@antidetect/mcp";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, createProviderClient, type KeychainStore } from "@antidetect/proxy";
import {
  ProfileOptionsStore,
  ProxyStore,
  SelfTestStore,
  SettingsStore,
  createCoreService,
  createProxyChecker,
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
  socketFolderPath,
  staticEngineStore,
  type CoreContext,
  type CoreService,
  type SessionManager,
  type SocketHost,
} from "../../src/index.ts";
import { CookieImportStore } from "../../src/cookieImportStore.ts";
import { CookieService } from "../../src/cookieService.ts";
import { pendingCookieImports } from "../../src/pendingCookieImport.ts";

const requireFromHere = createRequire(import.meta.url);

function seedDevice(dbPath: string, config: DeviceConfig): void {
  const db = new Database(dbPath);
  db.exec(readFileSync(requireFromHere.resolve("@antidetect/contracts/db/device-schema.sql"), "utf8"));
  db.prepare(
    `INSERT OR REPLACE INTO device_profiles
     (id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run("dev-desktop", "windows-laptop", "Windows 11", config.chromeVersion, "141.0.0.0", "141.9999.0.0", "generator", new Date().toISOString(), JSON.stringify(config)); // publish-audit: allow version string
  db.close();
}

// What one launch received: the options, and the handoff file as the engine read it.
export interface LaunchRecord {
  options: EngineLaunchOptions;
  handoff: CookieImportHandoff | null;
  handoffMode: number | null;
  process?: EngineProcess;
}

export interface LaunchControl {
  // Throws instead of starting the engine, after the handoff file is read.
  failNext: boolean;
  // Resolves to let a held launch go on. Null starts at once.
  hold: Promise<void> | null;
}

export interface CookieCore {
  dir: string;
  db: Db;
  port: number;
  base: string;
  service: CoreService;
  sessions: SessionManager;
  profiles: SqliteProfileStore;
  keychain: KeychainStore;
  store: CookieImportStore;
  cookies: CookieService;
  proxyStore: ProxyStore;
  socketFolder: string;
  launches: LaunchRecord[];
  control: LaunchControl;
}

function recordingHost(inner: EngineHost, launches: LaunchRecord[], control: LaunchControl): EngineHost {
  return {
    async launch(options) {
      const record: LaunchRecord = { options, handoff: null, handoffMode: null };
      launches.push(record);
      if (options.cookieImportPath) {
        record.handoff = JSON.parse(await readFile(options.cookieImportPath, "utf8")) as CookieImportHandoff;
        record.handoffMode = (await stat(options.cookieImportPath)).mode & 0o777;
      }
      if (control.hold) await control.hold;
      if (control.failNext) {
        control.failNext = false;
        throw new Error("the engine failed to start (test)");
      }
      record.process = await inner.launch(options);
      return record.process;
    },
  };
}

export async function startCookieCore(dir: string): Promise<CookieCore> {
  const appDbPath = join(dir, "app.db");
  const deviceDbPath = join(dir, "devices.db");
  const config = resolveConfig({ dataDir: dir, deviceDbPath, port: 0, mcp: { enabled: false, port: 0 } });
  seedDevice(deviceDbPath, sampleDesktopConfig());

  const db = openDatabase(appDbPath);
  const deviceDb = openDeviceDb(deviceDbPath);
  const keychain = createInMemoryKeychain();
  const profiles = new SqliteProfileStore({ db, dataRoot: dir });
  const profileOptions = new ProfileOptionsStore(db);
  const proxyStore = new ProxyStore(db, keychain);
  const store = new CookieImportStore(db, keychain);
  const socketHost: SocketHost = {
    platform: process.platform,
    uid: process.getuid ? process.getuid() : -1,
    runtimeDir: join(dir, "run"),
    tmpDir: tmpdir(),
  };
  const launches: LaunchRecord[] = [];
  const control: LaunchControl = { failNext: false, hold: null };

  const sessions = createSessionManager({
    engineHost: recordingHost(createEngineHost({}), launches, control),
    profiles,
    deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: (profileId) => profileOptions.get(profileId),
    socketHost,
    cookieImports: pendingCookieImports(store, socketHost),
  });
  const cookies = new CookieService({ profiles, sessions, store, proxyStore });
  const tools = createToolDispatcher(sessionResolver({ sessions, profileNames: profileNameReader(db), engine: "fake" }), {
    cookieFiles: cookies,
  });
  const checker = createProxyChecker(config);
  const engines = staticEngineStore(fakeEngineList(releaseMajors()));
  const context: CoreContext = {
    profiles,
    profileOptions,
    deviceDb,
    proxyStore,
    settings: new SettingsStore(db, config, settingsDefaults),
    selfTest: new SelfTestStore(db, profiles, deviceDb),
    sessions,
    tools,
    proxyChecker: checker,
    providerClient: createProviderClient(),
    keychain,
    engines,
    dataRoot: dir,
    ...createProxyControl({
      db,
      keychain,
      proxyStore,
      checker,
      identityFor: probeIdentityReader({ profiles, deviceDb, engines, optionsFor: (id) => profileOptions.get(id) }),
    }),
    cookieImports: store,
    cookies,
  };
  const service = createCoreService(
    {
      context,
      mcpServer: createMcpServerHost(tools),
      sessions,
      dispose: () => {
        db.close();
        deviceDb.close();
      },
    },
    { host: "127.0.0.1", port: 0, mcp: config.mcp, engine: "fake" },
  );
  const addresses = await service.start();
  return {
    dir,
    db,
    port: addresses.http.port,
    base: `http://127.0.0.1:${addresses.http.port}`,
    service,
    sessions,
    profiles,
    keychain,
    store,
    cookies,
    proxyStore,
    socketFolder: socketFolderPath(socketHost),
    launches,
    control,
  };
}

export interface RawAnswer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

// node:http, because fetch does not let a caller set the Host header.
export function rawRequest(
  port: number,
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: string | Buffer } = {},
): Promise<RawAnswer> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port, method, path, headers: options.headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () =>
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }),
      );
      response.on("error", reject);
    });
    request.on("error", reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

export async function importFile(
  core: CookieCore,
  profileId: string,
  text: string,
  query = "",
): Promise<RawAnswer> {
  return rawRequest(core.port, "POST", `/api/profiles/${profileId}/cookies/import${query}`, {
    headers: { "content-type": "application/octet-stream" },
    body: text,
  });
}

// Every file under root whose bytes hold needle.
export async function filesHolding(root: string, needle: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    if ((await readFile(path)).includes(needle)) found.push(path);
  }
  return found;
}

export async function handoffFiles(core: CookieCore): Promise<string[]> {
  const names = await readdir(core.socketFolder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return names.filter((name) => name.startsWith("cookie-import-"));
}

export function importRows(core: CookieCore, profileId: string): { state: string; counts_json: string; report_json: string | null }[] {
  return core.db
    .prepare("SELECT state, counts_json, report_json FROM cookie_imports WHERE profile_id = ? ORDER BY rowid")
    .all(profileId) as { state: string; counts_json: string; report_json: string | null }[];
}

// The Cookie header of the navigation request to url, from the raw capture:
// the network service adds Cookie, so only the raw headers carry it.
export async function navigationCookieHeader(core: CookieCore, profileId: string, url: string): Promise<string> {
  const session = core.sessions.get(profileId);
  if (!session) throw new Error(`profile ${profileId} is not running`);
  await session.automation.direct("startNetworkCapture", { rawHeaders: true });
  await session.automation.navigate(url);
  const { requests } = await session.automation.direct("readCapturedRequests", {});
  const document = requests.find((request) => request.url === url);
  if (!document) throw new Error(`no captured request for ${url}`);
  return (document.rawRequestHeaders ?? [])
    .filter((header) => header.name.toLowerCase() === "cookie")
    .map((header) => header.value)
    .join("; ");
}
