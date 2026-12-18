// A core with real stores on a temp data folder, the reference fake engine and
// the export and backup services, for the transfer tests. No port opens.

import { createReadStream, readFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { createEngineHost, type EngineHost } from "@antidetect/engine-host";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { extractProfileArchive, openDatabase, SqliteProfileStore, type ArchiveKey, type Db, type ExtractedArchive } from "@antidetect/profiles";
import { createInMemoryKeychain, type KeychainStore } from "@antidetect/proxy";
import {
  createSessionManager,
  fakeEngineList,
  openDeviceDb,
  releaseMajors,
  staticEngineStore,
  ProfileOptionsStore,
  resolveConfig,
  SettingsStore,
  settingsDefaults,
  type DeviceDb,
  type SessionManager,
} from "../../src/index.ts";
import { BackupService } from "../../src/transfer/backupService.ts";
import { BackupStore } from "../../src/transfer/backupStore.ts";
import { ExportService, type ArchiveJobDeps } from "../../src/transfer/exportService.ts";
import { TransferJobStore } from "../../src/transfer/transferJobStore.ts";

const requireFromHere = createRequire(import.meta.url);

export const DEVICE_ID = "dev-desktop";
export const PASSPHRASE = "correct horse battery staple 7731";

export function seedDevice(dbPath: string): void {
  const schema = readFileSync(requireFromHere.resolve("@antidetect/contracts/db/device-schema.sql"), "utf8");
  const db = new Database(dbPath);
  db.exec(schema);
  const config = sampleDesktopConfig();
  db.prepare(
    `INSERT OR REPLACE INTO device_profiles
     (id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump)
     VALUES (?, 'windows-laptop', 'Windows 11', ?, '141.0.0.0', '141.9999.0.0', 'generator', ?, ?, 0)`, // publish-audit: allow version string
  ).run(DEVICE_ID, config.chromeVersion, new Date().toISOString(), JSON.stringify(config));
  db.close();
}

// The shared state of one data folder: the database, the keychain and the stores.
export interface TransferWorld {
  dir: string;
  db: Db;
  deviceDb: DeviceDb;
  keychain: KeychainStore;
  profiles: SqliteProfileStore;
  profileOptions: ProfileOptionsStore;
  settings: SettingsStore;
  backupStore: BackupStore;
  exportFolder: string;
  backupFolder: string;
  close(): Promise<void>;
}

export async function openWorld(): Promise<TransferWorld> {
  const dir = await mkdtemp(join(tmpdir(), "antidetect-transfer-"));
  const deviceDbPath = join(dir, "devices.db");
  seedDevice(deviceDbPath);
  const db = openDatabase(join(dir, "app.db"));
  const deviceDb = openDeviceDb(deviceDbPath);
  const settings = new SettingsStore(db, resolveConfig({ dataDir: dir, deviceDbPath }), settingsDefaults);
  const exportFolder = join(dir, "exports");
  const backupFolder = join(dir, "backups");
  settings.update({ exportFolder, backupFolder });
  return {
    dir,
    db,
    deviceDb,
    keychain: createInMemoryKeychain(),
    profiles: new SqliteProfileStore({ db, dataRoot: dir }),
    profileOptions: new ProfileOptionsStore(db),
    settings,
    backupStore: new BackupStore(db),
    exportFolder,
    backupFolder,
    async close() {
      db.close();
      deviceDb.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

// One core process on a world: its own session manager, job owner and services.
export interface TransferCore {
  sessions: SessionManager;
  jobs: TransferJobStore;
  exports: ExportService;
  backups: BackupService;
  deps: ArchiveJobDeps;
}

export interface CoreOptions {
  owner?: string;
  clock?: () => Date;
  wrapProfiles?: (profiles: SqliteProfileStore) => SqliteProfileStore;
  onSessionEnded?: (profileId: string) => void;
}

export function openCore(world: TransferWorld, options: CoreOptions = {}): TransferCore {
  const engineHost: EngineHost = createEngineHost({});
  const jobs = new TransferJobStore(world.db, options.owner ?? "core-a", options.clock);
  const profiles = options.wrapProfiles ? options.wrapProfiles(world.profiles) : world.profiles;
  const sessions = createSessionManager({
    engineHost,
    profiles,
    deviceDb: world.deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: (profileId) => world.profileOptions.get(profileId),
    transferBusy: (profileId) => jobs.launchBlocking(profileId),
    onSessionEnded: (profileId) => options.onSessionEnded?.(profileId),
  });
  const deps: ArchiveJobDeps = {
    db: world.db,
    profiles,
    profileOptions: world.profileOptions,
    deviceDb: world.deviceDb,
    sessions,
    jobs,
    settings: world.settings,
    keychain: world.keychain,
    engineHost,
    engines: staticEngineStore(fakeEngineList(releaseMajors())),
    clock: options.clock,
  };
  return {
    sessions,
    jobs,
    deps,
    exports: new ExportService(deps),
    backups: new BackupService({ ...deps, store: world.backupStore }),
  };
}

export async function extractArchive(path: string, key: ArchiveKey, stagingDir: string): Promise<ExtractedArchive> {
  return extractProfileArchive(createReadStream(path), () => key, stagingDir);
}

// Every file under dir, as paths relative to it.
export async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));
}

export async function filesHolding(dir: string, needle: string): Promise<string[]> {
  const bytes = Buffer.from(needle, "utf8");
  const hits: string[] = [];
  for (const path of await listFiles(dir)) {
    if ((await readFile(join(dir, path))).includes(bytes)) hits.push(path);
  }
  return hits;
}

// Seeds a few site storage files and the left-out caches into a profile folder.
export async function seedProfileFiles(userDataDir: string): Promise<void> {
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(join(userDataDir, "Default", "Local Storage", "leveldb"), { recursive: true });
  await writeFile(join(userDataDir, "Default", "Local Storage", "leveldb", "000003.log"), "site storage ".repeat(4000));
  await writeFile(join(userDataDir, "Default", "History"), "history rows");
  await writeFile(join(userDataDir, "Local State"), JSON.stringify({ os_crypt: { encrypted_key: "fake" } }));
  await mkdir(join(userDataDir, "Default", "Cache"), { recursive: true });
  await writeFile(join(userDataDir, "Default", "Cache", "data_0"), "cache bytes");
}

// Holds every archive write until release() runs.
export function gatedWrites(): { wrap: (profiles: SqliteProfileStore) => SqliteProfileStore; release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const wrap = (profiles: SqliteProfileStore): SqliteProfileStore =>
    Object.assign(Object.create(profiles) as SqliteProfileStore, {
      async exportProfile(...args: Parameters<SqliteProfileStore["exportProfile"]>): Promise<string> {
        await gate;
        return profiles.exportProfile(...args);
      },
    });
  return { wrap, release };
}
