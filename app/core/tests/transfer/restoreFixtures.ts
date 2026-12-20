// Two temporary data folders and archives between them for the restore tests
// (profile-backup-transfer spec 3.3). Each folder has real stores over its own
// app database, a keychain whose keys a test can list, and a session manager
// over an engine host that records each launch. An archive goes through the
// export's own manifest and proxy code and the archive writer of app/profiles.

import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import Database from "better-sqlite3";
import type { DeviceConfig, ProfileOptions } from "@antidetect/contracts";
import { defaultProfileOptions } from "@antidetect/contracts";
import type { EngineClient, EngineHost, EngineLaunchOptions } from "@antidetect/engine-host";
import {
  listKeptFiles,
  openDatabase,
  SqliteProfileStore,
  writeProfileArchive,
  type ArchiveKey,
  type BrowserProfile,
  type Db,
} from "@antidetect/profiles";
import { BUILTIN_SCRIPTS, type KeychainStore } from "@antidetect/proxy";
import { resolveConfig, settingsDefaults } from "../../src/config.ts";
import { withCatalog } from "../../src/deviceCatalog.ts";
import type { DeviceDb } from "../../src/deviceDb.ts";
import { deviceCatalog } from "../../src/hardwarePresets.ts";
import { fakeEngineList, staticEngineStore } from "../../src/engineStore.ts";
import { ProfileOptionsStore } from "../../src/profileOptionsStore.ts";
import { ProxyScriptStore } from "../../src/scriptStore.ts";
import { readPolicy } from "../../src/proxySourceConfig.ts";
import { ProxyStore, type StoredProxyInput } from "../../src/proxyStore.ts";
import { createSessionManager, type SessionManager } from "../../src/sessionManager.ts";
import { SettingsStore } from "../../src/settingsStore.ts";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import type { CookieJsonEntry } from "../../src/transfer/cookieJson.ts";
import { buildManifest } from "../../src/transfer/manifestBuild.ts";
import { buildProxyArchive } from "../../src/transfer/proxyArchive.ts";
import { withRuleArchive } from "../../src/transfer/ruleArchive.ts";
import { LeaseStore } from "../../src/leaseStore.ts";
import { ProxyRuleStore } from "../../src/proxyRules/ruleStore.ts";
import { createRestoreService, type RestoreService, type RestoreServiceDeps } from "../../src/transfer/restoreService.ts";
import { TransferJobStore } from "../../src/transfer/transferJobStore.ts";
import type { ProfileBackupRecord } from "../../src/transfer/transferTypes.ts";
import { TransferredDeviceStore } from "../../src/transfer/transferredDeviceStore.ts";
import { withTransferredDevices } from "../../src/transferredDevices.ts";
import { extensionIdFromPublicKey } from "../../src/extensionId.ts";
import { createExtensionLibrary, type ExtensionLibraryDeps } from "../../src/extensionLibrary.ts";
import { ExtensionStore, type ExtensionSource, type ProfileExtensionState } from "../../src/extensionStore.ts";
import { extensionLibraryDir, extensionParts, extensionVersionDir } from "../../src/transfer/extensionArchive.ts";
import { rsaKey } from "../support/crxFixture.ts";

// The newest installed engine of the restore tests: the fake engine of Chrome 141.
const TEST_ENGINE = fakeEngineList([141])[0]!;

export const PASSPHRASE = "correct horse battery staple";
export const PROXY_PASSWORD = "proxy-password-SECRET-4410";
export const BOUND_DEVICE = "dell-xps-15-9530-win11";

export class MemoryKeychain implements KeychainStore {
  readonly values = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async remove(key: string): Promise<void> {
    this.values.delete(key);
  }
}

export interface BackupCall {
  profileId: string;
  kind: string;
  rowPresent: boolean;
  folderPresent: boolean;
}

export interface DataDir {
  root: string;
  db: Db;
  keychain: MemoryKeychain;
  profiles: SqliteProfileStore;
  options: ProfileOptionsStore;
  proxies: ProxyStore;
  scripts: ProxyScriptStore;
  settings: SettingsStore;
  transferred: TransferredDeviceStore;
  deviceDb: DeviceDb;
  jobs: TransferJobStore;
  sessions: SessionManager;
  launches: EngineLaunchOptions[];
  backupCalls: BackupCall[];
  restoreService(overrides?: Partial<RestoreServiceDeps>): RestoreService;
}

const opened: DataDir[] = [];

// Devices that only this folder resolves, as a devices.db row would.
function withExtraDevices(base: DeviceDb, extra: Record<string, DeviceConfig>): DeviceDb {
  return {
    getConfig: (id) => extra[id] ?? base.getConfig(id),
    getRow: (id) => base.getRow(id),
    listRows: (query) => base.listRows(query),
    close: () => base.close(),
  };
}

const emptyDeviceDb: DeviceDb = { getConfig: () => null, getRow: () => null, listRows: () => [], close: () => {} };

function recordingEngineHost(launches: EngineLaunchOptions[]): EngineHost {
  return {
    launch: async (options) => {
      launches.push(options);
      return {
        sessionId: `fake-session-${launches.length}`,
        socketPath: options.socketPath,
        pid: 4000 + launches.length,
        client: { call: async () => ({}), close: async () => {} } as unknown as EngineClient,
        exited: new Promise(() => {}),
        close: async () => {},
        cdp: null,
      };
    },
  };
}

export async function openDataDir(options: { extraDevices?: Record<string, DeviceConfig> } = {}): Promise<DataDir> {
  const root = await mkdtemp(join(tmpdir(), "antidetect-restore-"));
  const db = openDatabase(join(root, "app.db"));
  const keychain = new MemoryKeychain();
  const profiles = new SqliteProfileStore({ db, dataRoot: root });
  const profileOptions = new ProfileOptionsStore(db);
  const transferred = new TransferredDeviceStore(db);
  const deviceDb = withTransferredDevices(withExtraDevices(withCatalog(emptyDeviceDb, deviceCatalog), options.extraDevices ?? {}), transferred);
  const proxies = new ProxyStore(db, keychain);
  const scripts = new ProxyScriptStore(db);
  await scripts.seedBuiltins(BUILTIN_SCRIPTS);
  const launches: EngineLaunchOptions[] = [];
  // The real launch set path; the add, update and Web Store parts stay unused.
  const extensions = createExtensionLibrary({
    store: new ExtensionStore(db),
    profiles,
    deviceDb,
    optionsFor: (profileId) => profileOptions.get(profileId),
    libraryDir: extensionLibraryDir(root),
    engineChromeVersion: () => TEST_ENGINE.version,
    runningSessions: () => [],
    ...({ staging: null, stager: null, webStore: null } as unknown as Pick<ExtensionLibraryDeps, "staging" | "stager" | "webStore">),
  });
  const sessions = createSessionManager({
    extensionsFor: (profileId, engineChromeVersion) => extensions.launchExtensions(profileId, engineChromeVersion),
    engineHost: recordingEngineHost(launches),
    profiles,
    deviceDb,
    proxyConfigFor: (proxyId) => (proxyId ? proxies.toProxyConfig(proxyId) : Promise.resolve(null)),
    optionsFor: (profileId) => profileOptions.get(profileId),
  });
  const backupCalls: BackupCall[] = [];
  const dir: DataDir = {
    root,
    db,
    keychain,
    profiles,
    options: profileOptions,
    proxies,
    scripts,
    settings: new SettingsStore(db, resolveConfig({ dataDir: root }), settingsDefaults),
    transferred,
    deviceDb,
    jobs: new TransferJobStore(db, "restore-test"),
    sessions,
    launches,
    backupCalls,
    restoreService: (overrides = {}) =>
      createRestoreService({
        db,
        dataRoot: root,
        keychain,
        deviceDb,
        transferredDevices: transferred,
        settings: dir.settings,
        sessions,
        jobs: dir.jobs,
        latestEngine: () => TEST_ENGINE,
        backups: {
          async backUpHeld(profileId, kind): Promise<ProfileBackupRecord> {
            const row = db.prepare("SELECT 1 FROM profiles WHERE id = ?").get(profileId) !== undefined;
            const folder = await stat(join(root, "user-data", profileId)).then(() => true, () => false);
            backupCalls.push({ profileId, kind, rowPresent: row, folderPresent: folder });
            return { id: `backup-${backupCalls.length}`, profileId, kind } as ProfileBackupRecord;
          },
        },
        ...overrides,
      }),
  };
  opened.push(dir);
  return dir;
}

export async function closeDataDirs(): Promise<void> {
  for (const dir of opened.splice(0)) {
    dir.db.close();
    await rm(dir.root, { recursive: true, force: true });
  }
}

// Makes the target read as the same install as the source.
export function shareInstallId(source: DataDir, target: DataDir): void {
  target.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('installId', ?)").run(source.settings.installId());
}

function loginData(rows: number): Buffer {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB)");
  for (let row = 0; row < rows; row += 1) db.prepare("INSERT INTO logins VALUES (?, ?, ?)").run(`https://site${row}.example`, `user${row}`, Buffer.from("v10xx"));
  const bytes = db.serialize();
  db.close();
  return bytes;
}

// Kept files of every kind of 2.5, plus files that stay out.
export const PROFILE_FILES: Record<string, string | Buffer> = {
  "Local State": JSON.stringify({ os_crypt: { encrypted_key: "djEwX2tleQ==" }, browser: { enabled_labs_experiments: [] } }),
  "Default/Preferences": JSON.stringify({ profile: { name: "Person 1" } }),
  "Default/Network/Cookies": "network-cookie-jar",
  "Default/Network/Cookies-journal": "",
  "Default/Cookies": "old-cookie-jar",
  "Default/Login Data": loginData(2),
  "Default/Login Data For Account": "account-logins",
  "Default/History": "history-db",
  "Default/Bookmarks": JSON.stringify({ roots: { bookmark_bar: { children: [] } } }),
  "Default/Sessions/Session_1": "session",
  "Default/Local Storage/leveldb/000003.log": "local-storage",
  "Default/IndexedDB/https_site.example_0.indexeddb.leveldb/000003.log": "indexeddb",
  "Default/Service Worker/CacheStorage/abc/index": "cache-storage",
  "Default/Extensions/abcdefghijklmnop/1.0/manifest.json": JSON.stringify({ name: "Ext", version: "1.0" }),
  "Default/Local Extension Settings/abcdefghijklmnop/000003.log": "extension-storage",
  "Default/Cache/Cache_Data/data_0": "http-cache",
  "Default/Code Cache/js/index": "code-cache",
  "GPUCache/data_0": "gpu-cache",
  SingletonLock: "lock",
};

export const LEFT_OUT = ["Default/Cache/Cache_Data/data_0", "Default/Code Cache/js/index", "GPUCache/data_0", "SingletonLock"];

export const COOKIES: CookieJsonEntry[] = [
  { name: "sid", value: "abc", domain: ".site.example", path: "/", hostOnly: false, secure: true, httpOnly: true, sameSite: "lax", session: false, expirationDate: 2_000_000_000 },
  { name: "pref", value: "dark", domain: "site.example", path: "/", hostOnly: true, secure: false, httpOnly: false, sameSite: "unspecified", session: true },
];

export async function writeProfileFiles(userDataDir: string): Promise<void> {
  for (const [path, body] of Object.entries(PROFILE_FILES)) {
    await mkdir(join(userDataDir, path, ".."), { recursive: true });
    await writeFile(join(userDataDir, path), body);
  }
}

export async function listFiles(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else out[relative(root, path).split("\\").join("/")] = (await readFile(path)).toString("base64");
    }
  }
  await walk(root);
  return out;
}

export interface SeedInput {
  proxy?: StoredProxyInput;
  group?: { name: string; color: string };
  deviceId?: string;
  options?: Partial<ProfileOptions>;
}

export const SOURCE_OPTIONS: ProfileOptions = {
  ...defaultProfileOptions(),
  googleServices: true,
  hideExtensions: false,
  exitCountry: "DE",
  locale: "de-DE",
  regionSource: "proxy",
  advancedOverrides: { hardwareConcurrency: 6 },
};

export async function seedProfile(dir: DataDir, input: SeedInput = {}): Promise<BrowserProfile> {
  const group = input.group ? await dir.profiles.createGroup(input.group) : null;
  const proxyId = input.proxy ? await dir.proxies.create(input.proxy) : undefined;
  const created = await dir.profiles.create({
    name: "Shop account",
    deviceProfileId: input.deviceId ?? BOUND_DEVICE,
    ...(group ? { groupId: group.id } : {}),
    ...(proxyId ? { proxyId } : {}),
    color: "#d04040",
    notes: "restore me",
  });
  const profile = await dir.profiles.update(created.id, {
    status: "active",
    timezoneOverride: "Europe/Berlin",
    geoOverride: { lat: 52.5, lon: 13.4 },
    lastLaunchedAt: "2026-11-20T10:00:00.000Z",
    lastSelfTestScore: 100,
  });
  dir.options.set(profile.id, { ...SOURCE_OPTIONS, ...input.options });
  dir.db
    .prepare("INSERT INTO self_test_results (id, profile_id, run_at, site, verdict, trust_score, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run("run-1", profile.id, "2026-11-20T11:00:00.000Z", "local:config-consistency", "pass", 100, null);
  await writeProfileFiles(profile.userDataDir);
  return profile;
}

// A domain rule and a tab rule, each with its own proxy and a login, and a lease of a third rule.
export async function seedRules(dir: DataDir, profileId: string): Promise<{ domain: string; tab: string; leased: string }> {
  const store = new ProxyRuleStore(dir.db);
  const manual = (host: string) => dir.proxies.create({ type: "HTTP", host, port: 8080, username: "rule-user", password: `${host}-password` });
  const ids = { domain: `domain-${profileId}`, tab: `tab-${profileId}`, leased: `leased-${profileId}` };
  store.save({ id: ids.domain, profileId, kind: "domain", proxyId: await manual("domain.example"), domains: ["shop.example.com", "cdn.example.net"] });
  store.save({ id: ids.tab, profileId, kind: "tab", proxyId: await manual("tab.example"), domains: [] });
  const provider = { source: "provider" as const, config: { provider: "webshare" as const, country: "DE", policy: readPolicy(undefined) } };
  store.save({ id: ids.leased, profileId, kind: "domain", proxyId: await dir.proxies.create(provider), domains: ["leased.example.com"] });
  const lease = { type: "HTTP" as const, host: "lease.example", port: 1, username: "u", password: "lease-password", acquiredAt: 1_000 };
  await new LeaseStore(dir.db, dir.keychain).save(profileId, "provider", lease, "203.0.113.9", null, ids.leased);
  return ids;
}

export interface ArchiveOptions {
  key?: ArchiveKey;
  includeSecrets?: boolean;
  cookies?: CookieJsonEntry[];
  edit?: (manifest: ArchiveManifest) => void;
}

// The export path without the headless cookie read: the cookies come from the test.
export async function writeArchive(dir: DataDir, profileId: string, options: ArchiveOptions = {}): Promise<string> {
  const profile = (await dir.profiles.get(profileId))!;
  const key = options.key ?? { kind: "passphrase", passphrase: PASSPHRASE };
  const cookies = options.cookies ?? COOKIES;
  const kept = await listKeptFiles(profile.userDataDir);
  const extensions = await extensionParts(dir.db, dir.root, profile);
  const includeSecrets = options.includeSecrets ?? true;
  const profileProxy = await buildProxyArchive(dir.db, dir.keychain, profile.proxyId, includeSecrets);
  const { proxy, rules } = await withRuleArchive(dir.db, dir.keychain, profileId, profileProxy, { includeSecrets, tabPasswords: false });
  const manifest = await buildManifest(
    { db: dir.db, deviceDb: dir.deviceDb, settings: dir.settings, engines: staticEngineStore([TEST_ENGINE]) },
    {
      profile,
      options: dir.options.get(profileId),
      keyKind: key.kind,
      cookieCount: cookies.length,
      totalFileSize: kept.totalFileSize + extensions.treeSize,
      excludedRules: kept.appliedRules,
      proxy,
      proxyRules: rules,
      extensions: extensions.extensions,
      createdAt: new Date("2026-11-22T12:00:00.000Z"),
      live: false,
    },
  );
  options.edit?.(manifest);
  const held = proxy.secrets;
  const secrets =
    held && (held.proxyPassword !== undefined || held.rulePasswords !== undefined || Object.keys(held.named).length > 0) ? held : null;
  const dest = join(dir.root, `${profileId}-${Math.random().toString(36).slice(2)}.adprofile`);
  await writeProfileArchive({ manifest, secrets, cookies, userDataDir: profile.userDataDir, kept, extensions: extensions.trees }, key, dest);
  return dest;
}

export function profileRow(db: Db, id: string): Record<string, unknown> | undefined {
  return db.prepare("SELECT * FROM profiles WHERE id = ?").get(id) as Record<string, unknown> | undefined;
}

export function pendingImports(db: Db, profileId: string): Array<{ state: string; mode: string; counts_json: string }> {
  return db.prepare("SELECT state, mode, counts_json FROM cookie_imports WHERE profile_id = ?").all(profileId) as Array<{
    state: string;
    mode: string;
    counts_json: string;
  }>;
}

export interface ExtensionSeed {
  version?: string;
  source?: ExtensionSource;
  // Assigns the entry to the profile's group.
  toGroupOf?: BrowserProfile;
  state?: { profile: BrowserProfile; state: ProfileExtensionState };
}

// RSA key generation is slow on a loaded machine, so the keys are shared: the
// n-th extension of every data dir has the same id.
const extensionKeys: Buffer[] = [];

function extensionKey(dir: DataDir): Buffer {
  const index = new ExtensionStore(dir.db).list().length;
  while (extensionKeys.length <= index) extensionKeys.push(rsaKey().publicKeyDer);
  return extensionKeys[index]!;
}

// A library entry with a real manifest key, so its id is the one Chrome computes.
export async function addLibraryExtension(dir: DataDir, seed: ExtensionSeed = {}): Promise<string> {
  const publicKey = extensionKey(dir);
  const id = extensionIdFromPublicKey(publicKey);
  const version = seed.version ?? "1.2.0";
  const folder = extensionVersionDir(extensionLibraryDir(dir.root), id, version);
  await mkdir(join(folder, "js"), { recursive: true });
  const manifest = { manifest_version: 3, name: `Wallet ${id.slice(0, 4)}`, version, key: publicKey.toString("base64"), permissions: ["storage"] };
  await writeFile(join(folder, "manifest.json"), JSON.stringify(manifest));
  await writeFile(join(folder, "js", "background.js"), `// ${id}`);
  const store = new ExtensionStore(dir.db);
  const facts = {
    name: manifest.name,
    manifestVersion: 3,
    minimumChromeVersion: null,
    permissions: ["storage"],
    hostPermissions: [],
    contentScriptMatches: [],
    hasWebAccessibleResources: false,
    iconPath: null,
  };
  store.insert(id, seed.source ?? "crx", version, facts, "2026-11-21T10:00:00.000Z");
  if (seed.toGroupOf?.groupId) store.setGroups(id, [seed.toGroupOf.groupId]);
  if (seed.state) store.setProfileState(seed.state.profile.id, id, seed.state.state);
  return id;
}
