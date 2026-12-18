// The manual export (profile-backup-transfer spec 2.10, 2.11, 2.13, 2.15): the
// archive entry order (D1), the passphrase rules (D3), the proxy secrets by
// name (D10), byte progress (D12) and the destination rules (D14).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { listKeptFiles, type SqliteProfileStore } from "@antidetect/profiles";
import { ExtensionStore } from "../../src/extensionStore.ts";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { extensionLibraryDir, extensionVersionDir } from "../../src/transfer/extensionArchive.ts";
import { HttpError } from "../../src/errors.ts";
import {
  DEVICE_ID,
  PASSPHRASE,
  extractArchive,
  filesHolding,
  listFiles,
  openCore,
  openWorld,
  seedProfileFiles,
  type TransferWorld,
} from "./exportFixtures.ts";

let world: TransferWorld;

beforeEach(async () => {
  world = await openWorld();
});

afterEach(async () => {
  await world.close();
});

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

describe("export", () => {
  it("writes one .adprofile whose entries start with manifest.json and end with checksums.json (D1, D12, D14)", async () => {
    const core = openCore(world);
    const profile = await world.profiles.create({ name: "Shop Account", deviceProfileId: DEVICE_ID });
    await seedProfileFiles(profile.userDataDir);

    const started = await core.exports.start(profile.id, { passphrase: PASSPHRASE, includeSecrets: true });
    expect(started.state).toBe("running");
    expect(started.kind).toBe("export");
    const job = await core.exports.settled(started.id);

    expect(job.state).toBe("done");
    expect(job.path).toBe(join(world.exportFolder, `shop-account-${today()}.adprofile`));
    expect(job.bytesTotal).toBeGreaterThan(0);
    expect(job.bytesDone).toBe(job.bytesTotal);
    expect(await listFiles(world.exportFolder)).toEqual([basename(job.path!)]);

    // The reader refuses an archive that does not start with manifest.json or
    // holds an entry after checksums.json.
    const staging = await mkdtemp(join(world.dir, "extract-"));
    const archive = await extractArchive(job.path!, { kind: "passphrase", passphrase: PASSPHRASE }, staging);
    const manifest = archive.manifest as ArchiveManifest;
    expect(manifest.formatVersion).toBe(2);
    expect(manifest.keyKind).toBe("passphrase");
    expect(manifest.profile.id).toBe(profile.id);
    expect(manifest.profile).not.toHaveProperty("userDataDir");
    expect(manifest.devices.bound.id).toBe(DEVICE_ID);
    expect(manifest.devices.preset).toBeNull();
    expect(manifest.sourceInstallId).toBe(world.settings.installId());
    expect(manifest.excludedRules.length).toBeGreaterThan(0);
    expect(manifest.extensions).toEqual({ launchSet: [], profileRows: [] });
    expect(manifest.totalFileSize).toBe(job.bytesTotal);
    expect((await listFiles(staging)).sort()).toEqual(
      ["Default/History", "Default/Local Storage/leveldb/000003.log", "Local State"].sort(),
    );
  });

  it("answers 404 for an unknown profile, and 422 for an ephemeral profile and a short passphrase", async () => {
    const core = openCore(world);
    expect((await refusal(core.exports.start("missing", { passphrase: PASSPHRASE }))).statusCode).toBe(404);

    const ephemeral = await world.profiles.create({ name: "Throwaway", deviceProfileId: DEVICE_ID, ephemeral: true });
    const ephemeralError = await refusal(core.exports.start(ephemeral.id, { passphrase: PASSPHRASE }));
    expect(ephemeralError.statusCode).toBe(422);

    const profile = await world.profiles.create({ name: "Short", deviceProfileId: DEVICE_ID });
    const short = await refusal(core.exports.start(profile.id, { passphrase: "eleven char" }));
    expect(short.statusCode).toBe(422);
    expect(short.code).toBe("passphrase_too_short");
    expect(existsSync(world.exportFolder) ? await listFiles(world.exportFolder) : []).toEqual([]);
  });

  it("keeps the passphrase out of every file, the export folder and the job rows (D3)", async () => {
    const core = openCore(world);
    const profile = await world.profiles.create({ name: "Secret", deviceProfileId: DEVICE_ID });
    await seedProfileFiles(profile.userDataDir);
    const started = await core.exports.start(profile.id, { passphrase: PASSPHRASE });
    expect((await core.exports.settled(started.id)).state).toBe("done");
    world.db.pragma("wal_checkpoint(TRUNCATE)");

    expect(await filesHolding(world.dir, PASSPHRASE)).toEqual([]);
    const rows = world.db.prepare("SELECT * FROM transfer_jobs").all();
    expect(JSON.stringify(rows)).not.toContain(PASSPHRASE);
  });

  it("archives the named secrets of a provider proxy only with Include proxy secrets on (D10)", async () => {
    const core = openCore(world);
    world.db
      .prepare(
        `INSERT INTO proxies (id, type, host, port, created_at, source, source_json)
         VALUES ('proxy-p', 'HTTP', '', 0, ?, 'provider', '{"provider":"iproyal","country":"us","policy":{}}')`,
      )
      .run(new Date().toISOString());
    await world.keychain.set("proxy-secret/iproyal.username", "pool-user");
    await world.keychain.set("proxy-secret/iproyal.password", "pool-pass");
    await world.keychain.set("proxy-secret/webshare.apiKey", "not-read-by-this-source");
    await world.keychain.set("proxy-lease/p/password", "lease-pass");
    const profile = await world.profiles.create({ name: "Provider", deviceProfileId: DEVICE_ID, proxyId: "proxy-p" });

    const withSecrets = await core.exports.settled((await core.exports.start(profile.id, { passphrase: PASSPHRASE, includeSecrets: true })).id);
    const staging = await mkdtemp(join(world.dir, "extract-"));
    const archive = await extractArchive(withSecrets.path!, { kind: "passphrase", passphrase: PASSPHRASE }, staging);
    expect(archive.secrets).toEqual({ named: { "iproyal.username": "pool-user", "iproyal.password": "pool-pass" } });
    const manifest = archive.manifest as ArchiveManifest;
    expect(manifest.secretNames.sort()).toEqual(["iproyal.password", "iproyal.username"]);
    expect(manifest.proxy).toMatchObject({ source: "provider", host: "", port: 0, hasPassword: false, script: null });

    const without = await core.exports.settled((await core.exports.start(profile.id, { passphrase: PASSPHRASE, includeSecrets: false })).id);
    expect(basename(without.path!)).toBe(`provider-${today()}-2.adprofile`);
    const staging2 = await mkdtemp(join(world.dir, "extract-"));
    const bare = await extractArchive(without.path!, { kind: "passphrase", passphrase: PASSPHRASE }, staging2);
    expect(bare.secrets).toBeNull();
    expect((bare.manifest as ArchiveManifest).secretNames).toEqual([]);
  });

  it("carries a static proxy password with the row", async () => {
    const core = openCore(world);
    world.db
      .prepare("INSERT INTO proxies (id, type, host, port, username, created_at) VALUES ('proxy-s', 'SOCKS5', '192.0.2.9', 1080, 'alice', ?)")
      .run(new Date().toISOString());
    await world.keychain.set("proxy/proxy-s/password", "static-pass");
    const profile = await world.profiles.create({ name: "Static", deviceProfileId: DEVICE_ID, proxyId: "proxy-s" });
    const job = await core.exports.settled((await core.exports.start(profile.id, { passphrase: PASSPHRASE })).id);
    const staging = await mkdtemp(join(world.dir, "extract-"));
    const archive = await extractArchive(job.path!, { kind: "passphrase", passphrase: PASSPHRASE }, staging);
    expect(archive.secrets).toEqual({ proxyPassword: "static-pass", named: {} });
    expect((archive.manifest as ArchiveManifest).proxy).toMatchObject({
      type: "SOCKS5",
      host: "192.0.2.9",
      port: 1080,
      username: "alice",
      hasPassword: true,
    });
  });

  it("estimates the kept files plus the launch-set extension folders, the same total the job reports (2.5)", async () => {
    const core = openCore(world);
    const profile = await world.profiles.create({ name: "Wallet", deviceProfileId: DEVICE_ID });
    await seedProfileFiles(profile.userDataDir);
    const id = "abcdefghijklmnopabcdefghijklmnop";
    const folder = extensionVersionDir(extensionLibraryDir(world.dir), id, "1.0.0");
    await mkdir(folder, { recursive: true });
    const extensionBytes = "{}".length + "x".repeat(5000).length;
    await writeFile(join(folder, "manifest.json"), "{}");
    await writeFile(join(folder, "background.js"), "x".repeat(5000));
    const store = new ExtensionStore(world.db);
    const facts = {
      name: "Wallet",
      manifestVersion: 3,
      minimumChromeVersion: null,
      permissions: [],
      hostPermissions: [],
      contentScriptMatches: [],
      hasWebAccessibleResources: false,
      iconPath: null,
    };
    store.insert(id, "crx", "1.0.0", facts, "2026-11-21T10:00:00.000Z");
    store.setProfileState(profile.id, id, "on");

    const { totalFileSize } = await core.exports.estimate(profile.id);
    expect(totalFileSize).toBe((await listKeptFiles(profile.userDataDir)).totalFileSize + extensionBytes);
    const job = await core.exports.settled((await core.exports.start(profile.id, { passphrase: PASSPHRASE })).id);
    expect(job.state).toBe("done");
    expect(job.bytesTotal).toBe(totalFileSize);
  });

  it("leaves no .partial after a failed write, names the disk_full error, and gives a taken name -2 (D14)", async () => {
    const failing = (profiles: SqliteProfileStore): SqliteProfileStore =>
      Object.assign(Object.create(profiles) as SqliteProfileStore, {
        async exportProfile(_id: string, destPath: string): Promise<string> {
          await writeFile(destPath, "half an archive");
          throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
        },
      });
    const core = openCore(world, { wrapProfiles: failing });
    const profile = await world.profiles.create({ name: "Full Disk", deviceProfileId: DEVICE_ID });
    await mkdir(world.exportFolder, { recursive: true });
    await writeFile(join(world.exportFolder, `full-disk-${today()}.adprofile`), "an earlier export");

    const started = await core.exports.start(profile.id, { passphrase: PASSPHRASE });
    expect(basename(started.path!)).toBe(`full-disk-${today()}-2.adprofile`);
    const job = await core.exports.settled(started.id);
    expect(job.state).toBe("failed");
    expect(job.error).toBe("disk_full");
    expect(await listFiles(world.exportFolder)).toEqual([`full-disk-${today()}.adprofile`]);
  });
});
