// Detection safety of a restore (profile-backup-transfer spec 2.16, D15). A restored
// profile builds the same engine launch options as its source, except the
// user-data-dir and the per-launch socket, so every fingerprint surface reads the
// same values and the launch carries no added switch.

import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EngineLaunchOptions } from "@antidetect/engine-host";
import { ExtensionStore } from "../../src/extensionStore.ts";
import type { ClashChoice } from "../../src/transfer/restoreTypes.ts";
import {
  addLibraryExtension,
  closeDataDirs,
  listFiles,
  openDataDir,
  PASSPHRASE,
  PROXY_PASSWORD,
  seedProfile,
  shareInstallId,
  writeArchive,
  type DataDir,
} from "./restoreFixtures.ts";

afterEach(closeDataDirs);

// The extension folders sit in each data dir's own library, so they compare
// relative to it.
function comparable(options: EngineLaunchOptions, dir: DataDir): Record<string, unknown> {
  const { userDataDir: _dir, socketPath: _socket, extensions, ...rest } = options;
  return { ...rest, extensions: (extensions ?? []).map((folder) => relative(dir.root, folder)) };
}

function libraryRows(dir: DataDir): unknown[] {
  return dir.db.prepare("SELECT id, version, updated_at FROM extensions ORDER BY id").all();
}

describe("the launch options of a restored profile", () => {
  it.each([
    ["another install", false],
    ["the same install", true],
  ])("equal the source's except the user-data-dir on %s", async (_label, sameInstall) => {
    const source = await openDataDir();
    const target = await openDataDir();
    if (sameInstall) shareInstallId(source, target);
    const profile = await seedProfile(source, {
      proxy: { type: "SOCKS5", host: "192.0.2.11", port: 1080, username: "u", password: PROXY_PASSWORD },
      options: { hardwarePresetId: "macbook-pro-14-m3-2023-macos15" },
    });
    await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");

    await source.sessions.launch(profile.id);
    await target.sessions.launch(profile.id);
    const [before] = source.launches;
    const [after] = target.launches;
    expect(Object.keys(after!).sort()).toEqual(Object.keys(before!).sort());
    expect(comparable(after!, target)).toEqual(comparable(before!, source));
    expect(after!.deviceConfig.noiseSeeds).toEqual({ ...profile.seeds, rects: "" });
    expect(after!.userDataDir).not.toBe(before!.userDataDir);
  });

  it.each([
    ["another install", false],
    ["the same install", true],
  ])("equal the source's with a group and a profile extension on %s", async (_label, sameInstall) => {
    const source = await openDataDir();
    const target = await openDataDir();
    if (sameInstall) shareInstallId(source, target);
    const profile = await seedProfile(source, { group: { name: "Wallets", color: "#3355aa" } });
    const own = await addLibraryExtension(source, { state: { profile, state: "on" } });
    await addLibraryExtension(source, { toGroupOf: profile });
    const switchedOff = await addLibraryExtension(source, { toGroupOf: profile, state: { profile, state: "off" } });
    await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");

    await source.sessions.launch(profile.id);
    await target.sessions.launch(profile.id);
    const [before] = source.launches;
    const [after] = target.launches;
    expect(before!.extensions).toHaveLength(2);
    expect(comparable(after!, target)).toEqual(comparable(before!, source));
    expect(await listFiles(join(target.root, "extensions"))).toEqual(
      Object.fromEntries(
        Object.entries(await listFiles(join(source.root, "extensions"))).filter(([path]) => !path.startsWith(switchedOff)),
      ),
    );
    expect(target.db.prepare("SELECT extension_id, state FROM profile_extensions ORDER BY extension_id").all()).toEqual(
      expect.arrayContaining([{ extension_id: own, state: "on" }]),
    );
    expect(await readdir(join(target.root, "user-data"))).toEqual([profile.id]);
  });

  it("reuse the library entries of the target and leave them unchanged", async () => {
    const dir = await openDataDir();
    const profile = await seedProfile(dir);
    await addLibraryExtension(dir, { state: { profile, state: "on" } });
    const path = await writeArchive(dir, profile.id);
    const rows = libraryRows(dir);
    const files = await listFiles(join(dir.root, "extensions"));
    const report = await dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, "copy", "file");
    expect(libraryRows(dir)).toEqual(rows);
    expect(await listFiles(join(dir.root, "extensions"))).toEqual(files);
    await dir.sessions.launch(profile.id);
    await dir.sessions.launch(report.restoredId);
    const [original, copy] = dir.launches;
    expect(copy!.extensions).toEqual(original!.extensions);
  });

  it("keep both on the same install launches with the same device config and seeds", async () => {
    const dir = await openDataDir();
    const profile = await seedProfile(dir);
    const onClash: ClashChoice = "copy";
    const report = await dir.restoreService().restore(createReadStream(await writeArchive(dir, profile.id)), { passphrase: PASSPHRASE }, onClash, "file");
    await dir.sessions.launch(profile.id);
    await dir.sessions.launch(report.restoredId);
    const [original, copy] = dir.launches;
    expect(copy!.deviceConfig).toEqual(original!.deviceConfig);
    expect(copy!.proxy).toEqual(original!.proxy);
  });
});

describe("an extension on All profiles in a restore", () => {
  it("adds no profile row when the target gives it through All profiles", async () => {
    const dir = await openDataDir();
    const profile = await seedProfile(dir);
    const id = await addLibraryExtension(dir);
    new ExtensionStore(dir.db).setAllProfiles(id, true);
    const path = await writeArchive(dir, profile.id);
    const report = await dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, "copy", "file");
    expect(dir.db.prepare("SELECT * FROM profile_extensions WHERE profile_id = ?").all(report.restoredId)).toEqual([]);
    await dir.sessions.launch(profile.id);
    await dir.sessions.launch(report.restoredId);
    const [original, copy] = dir.launches;
    expect(original!.extensions).toHaveLength(1);
    expect(copy!.extensions).toEqual(original!.extensions);
  });

  it("becomes an on row on a target that does not give it", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    const id = await addLibraryExtension(source);
    new ExtensionStore(source.db).setAllProfiles(id, true);
    await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");
    const rows = target.db.prepare("SELECT extension_id, state FROM profile_extensions WHERE profile_id = ?").all(profile.id);
    expect(rows).toEqual([{ extension_id: id, state: "on" }]);
    expect(new ExtensionStore(target.db).allProfiles(id)).toBe(false);
  });
});
