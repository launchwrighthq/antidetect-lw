// Live backups of live-backup spec 2.2 to 2.4 and 2.8 (D1 to D4, D7, R1): a
// checked copy of a running profile with the cookies of its jar, the retry of
// a torn copy, the hold of a live job, the unchanged backup of a stopped
// profile and a restore of a live backup.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { Cookie } from "@antidetect/contracts";
import { HttpError } from "../../src/errors.ts";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { loadBackupKey } from "../../src/transfer/backupKey.ts";
import { BackupStore } from "../../src/transfer/backupStore.ts";
import { toCookieJson } from "../../src/transfer/cookieJson.ts";
import { createRestoreService, type RestoreService } from "../../src/transfer/restoreService.ts";
import { TransferredDeviceStore } from "../../src/transfer/transferredDeviceStore.ts";
import { withTransferredDevices } from "../../src/transferredDevices.ts";
import { DEVICE_ID, PASSPHRASE, extractArchive, gatedWrites, openCore, openWorld, type TransferCore, type TransferWorld } from "./exportFixtures.ts";

let world: TransferWorld;

beforeEach(async () => {
  world = await openWorld();
});

afterEach(async () => {
  await world.close();
});

const SITE_DB = ["Default", "Web Data"];

function byKey<T extends { domain: string; name: string }>(cookies: readonly T[]): T[] {
  return [...cookies].sort((a, b) => `${a.domain}|${a.name}`.localeCompare(`${b.domain}|${b.name}`));
}

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

// A WAL database with no automatic checkpoint, so a write appends to the -wal only.
function openSiteDb(userDataDir: string): Database.Database {
  const db = new Database(join(userDataDir, ...SITE_DB));
  db.pragma("journal_mode = WAL");
  db.pragma("wal_autocheckpoint = 0");
  db.exec("CREATE TABLE IF NOT EXISTS visits (id INTEGER PRIMARY KEY, url TEXT NOT NULL)");
  return db;
}

// Inserts a row on every turn of the event loop until stop() runs.
function keepWriting(db: Database.Database): { stop(): Promise<number> } {
  let running = true;
  let rows = 0;
  const done = (async () => {
    while (running) {
      db.prepare("INSERT INTO visits (url) VALUES (?)").run(`https://site.example/${rows}`);
      rows += 1;
      await new Promise((resolve) => setImmediate(resolve));
    }
  })();
  return {
    async stop() {
      running = false;
      await done;
      return rows;
    },
  };
}

interface RunningProfile {
  id: string;
  userDataDir: string;
  jar: Cookie[];
}

async function runningProfile(core: TransferCore, name: string): Promise<RunningProfile> {
  const created = await world.profiles.create({ name, deviceProfileId: DEVICE_ID });
  return launchWithCookies(core, created.id);
}

async function launchWithCookies(core: TransferCore, profileId: string): Promise<RunningProfile> {
  const profile = (await world.profiles.get(profileId))!;
  const session = await core.sessions.launch(profile.id, { display: "hidden" });
  await session.automation.navigate("https://shop.example/");
  await session.automation.navigate("http://news.example/today");
  const jar = await session.automation.getCookies();
  expect(jar.length).toBeGreaterThan(0);
  await mkdir(join(profile.userDataDir, "Default"), { recursive: true });
  return { id: profile.id, userDataDir: profile.userDataDir, jar };
}

function restoreServiceFor(core: TransferCore): RestoreService {
  const transferred = new TransferredDeviceStore(world.db);
  return createRestoreService({
    db: world.db,
    dataRoot: world.dir,
    keychain: world.keychain,
    deviceDb: withTransferredDevices(world.deviceDb, transferred),
    transferredDevices: transferred,
    settings: world.settings,
    sessions: core.sessions,
    jobs: core.jobs,
    backups: core.backups,
    latestEngine: () => core.deps.engines.latest(),
  });
}

async function extractBackup(path: string): Promise<{ dir: string; manifest: ArchiveManifest; cookies: unknown[] }> {
  const key = (await loadBackupKey(world.keychain))!;
  const dir = await mkdtemp(join(world.dir, "extract-"));
  const archive = await extractArchive(path, { kind: "backup", key }, dir);
  return { dir, manifest: archive.manifest as ArchiveManifest, cookies: archive.cookies };
}

describe("live backup", () => {
  it("backs up a running profile with writes during the copy, the jar cookies and the live mark (D1, D3, D7)", async () => {
    const core = openCore(world);
    const profile = await runningProfile(core, "Running");
    // The copy cannot read this jar file: only the running read gives the cookies.
    await writeFile(join(profile.userDataDir, "Default", "Cookies"), "not a cookie file");
    const siteDb = openSiteDb(profile.userDataDir);
    const writer = keepWriting(siteDb);

    const job = await core.backups.settled((await core.backups.startManual(profile.id)).id);
    const written = await writer.stop();
    siteDb.close();

    expect(job).toMatchObject({ kind: "backup", state: "done", error: null });
    expect(written).toBeGreaterThan(0);
    expect(core.sessions.get(profile.id)).toBeDefined();
    const [record] = core.backups.list(profile.id);
    expect(record).toMatchObject({ kind: "manual", live: true, path: job.path });
    expect(record!.manifest.live).toBe(true);

    const archive = await extractBackup(job.path!);
    expect(archive.manifest.live).toBe(true);
    expect(byKey(archive.cookies as Cookie[])).toEqual(toCookieJson(byKey(profile.jar)));
    const copy = new Database(join(archive.dir, ...SITE_DB), { readonly: true });
    expect(copy.pragma("quick_check", { simple: true })).toBe("ok");
    expect((copy.prepare("SELECT COUNT(*) AS n FROM visits").get() as { n: number }).n).toBeGreaterThan(0);
    copy.close();
    expect(existsSync(join(world.backupFolder, ".staging", job.id))).toBe(false);
    await core.sessions.stop(profile.id);
  }, 60_000);

  it("fails with live_copy_torn naming the file after 3 checks, and leaves no staging folder (D2)", async () => {
    const core = openCore(world);
    const profile = await runningProfile(core, "Torn");
    const header = Buffer.from("SQLite format 3\0", "latin1");
    await writeFile(join(profile.userDataDir, "Default", "History"), Buffer.concat([header, Buffer.alloc(4096, 0xab)]));

    const job = await core.backups.settled((await core.backups.startManual(profile.id)).id);
    expect(job.state).toBe("failed");
    expect(job.error).toMatch(/^live_copy_torn: Default\/History failed the SQLite check 3 times/);
    expect(core.backups.list(profile.id)).toEqual([]);
    expect(existsSync(join(world.backupFolder, ".staging", job.id))).toBe(false);
    expect(core.sessions.get(profile.id)).toBeDefined();
    await core.sessions.stop(profile.id);
  }, 60_000);

  it("holds a live job against a restore, an export and a second backup, and lets page calls, a stop and a launch run (D4)", async () => {
    const gate = gatedWrites();
    const core = openCore(world, { wrapProfiles: gate.wrap });
    const other = openCore(world, { owner: "core-b" });
    const created = await world.profiles.create({ name: "Held", deviceProfileId: DEVICE_ID });
    const earlier = await other.backups.settled((await other.backups.startManual(created.id)).id);
    expect(earlier.state).toBe("done");
    const profile = await launchWithCookies(core, created.id);

    const job = await core.backups.startManual(profile.id);
    expect(job).toMatchObject({ kind: "backup", state: "running" });
    await expect.poll(() => core.jobs.getOrThrow(job.id).bytesTotal, { timeout: 10_000 }).toBeGreaterThan(0);

    const second = await refusal(core.backups.startManual(profile.id));
    expect([second.statusCode, second.code, second.fields]).toEqual([409, "profile_busy", { operation: "backup" }]);
    const exported = await refusal(core.exports.start(profile.id, { passphrase: PASSPHRASE }));
    expect([exported.code, exported.fields]).toEqual(["profile_busy", { operation: "backup" }]);
    const elsewhere = await refusal(other.backups.startManual(profile.id));
    expect(elsewhere.code).toBe("profile_busy");
    const restore = restoreServiceFor(core);
    const restored = await refusal(restore.restoreBackup(other.backups.list(profile.id)[0]!, "replace"));
    expect([restored.code, restored.fields]).toEqual(["profile_busy", { operation: "backup" }]);

    expect(await core.sessions.get(profile.id)!.automation.getCookies()).toHaveLength(profile.jar.length);
    await core.sessions.stop(profile.id);
    await core.sessions.launch(profile.id, { display: "hidden" });
    expect(core.jobs.getOrThrow(job.id).state).toBe("running");

    gate.release();
    expect((await core.backups.settled(job.id)).state).toBe("done");
    expect(core.backups.list(profile.id)[0]).toMatchObject({ kind: "manual", live: true });
    await core.sessions.stop(profile.id);
  }, 60_000);

  it("restores a live backup as a second profile with the same cookies and the same SQLite rows", async () => {
    const core = openCore(world);
    const profile = await runningProfile(core, "Round Trip");
    const siteDb = openSiteDb(profile.userDataDir);
    for (let row = 0; row < 25; row += 1) siteDb.prepare("INSERT INTO visits (url) VALUES (?)").run(`https://site.example/${row}`);
    const job = await core.backups.settled((await core.backups.startManual(profile.id)).id);
    siteDb.close();
    expect(job.state).toBe("done");
    await core.sessions.stop(profile.id);

    const report = await restoreServiceFor(core).restoreBackup(core.backups.list(profile.id)[0]!, "copy");
    expect(report.restoredId).not.toBe(profile.id);
    const restored = (await world.profiles.get(report.restoredId))!;
    const copy = new Database(join(restored.userDataDir, ...SITE_DB), { readonly: true });
    expect(copy.pragma("quick_check", { simple: true })).toBe("ok");
    expect(copy.prepare("SELECT url FROM visits ORDER BY id").all()).toEqual(
      Array.from({ length: 25 }, (_, row) => ({ url: `https://site.example/${row}` })),
    );
    copy.close();

    const session = await core.sessions.launch(restored.id, { display: "hidden" });
    expect(toCookieJson(byKey(await session.automation.getCookies()))).toEqual(toCookieJson(byKey(profile.jar)));
    await core.sessions.stop(restored.id);
  }, 60_000);
});

describe("stopped backup (R1)", () => {
  it("backs up a stopped profile in place with the headless cookie read and no live mark", async () => {
    const core = openCore(world);
    const profile = await runningProfile(core, "Stopped");
    await core.sessions.stop(profile.id);
    const before = await readFile(join(profile.userDataDir, "Default", "Cookies"));

    const job = await core.backups.settled((await core.backups.startManual(profile.id)).id);
    expect(job.state).toBe("done");
    expect(core.backups.list(profile.id)[0]).toMatchObject({ kind: "manual", live: false });
    const archive = await extractBackup(job.path!);
    expect(archive.manifest.live).toBe(false);
    expect(byKey(archive.cookies as Cookie[])).toEqual(toCookieJson(byKey(profile.jar)));
    expect(existsSync(join(world.backupFolder, ".staging"))).toBe(false);
    expect(await readFile(join(profile.userDataDir, "Default", "Cookies"))).toEqual(before);
  }, 60_000);
});

describe("backup store migration (live-backup 3.1)", () => {
  it("adds the live column to an older database, and an older row reads live false", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE profile_backups (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, profile_name TEXT NOT NULL, path TEXT NOT NULL,
      size INTEGER NOT NULL, kind TEXT NOT NULL, key_id TEXT NOT NULL, created_at TEXT NOT NULL, manifest_json TEXT NOT NULL)`);
    db.prepare("INSERT INTO profile_backups VALUES ('b-1', 'p1', 'Old', '/backups/p1/old.adbackup', 10, 'manual', 'ab', '2026-11-23T10:00:00.000Z', '{}')").run();
    const store = new BackupStore(db);
    expect(store.get("b-1")).toMatchObject({ id: "b-1", live: false });
    new BackupStore(db);
    db.close();
  });
});
