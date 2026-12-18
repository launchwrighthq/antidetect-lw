// The key of a backup (profile-backup-transfer spec 2.4, D3): a backup opens on
// the same install with no credential, and on another install only with the
// recovery key. A passphrase file needs its passphrase.

import { createReadStream } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { encodeRecoveryKey } from "@antidetect/profiles";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { ensureBackupKey } from "../../src/transfer/backupKey.ts";
import type { ProfileBackupRecord } from "../../src/transfer/transferTypes.ts";
import { closeDataDirs, openDataDir, PASSPHRASE, profileRow, seedProfile, writeArchive } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

async function backupArchive() {
  const source = await openDataDir();
  const profile = await seedProfile(source);
  const key = await ensureBackupKey(source.keychain);
  const path = await writeArchive(source, profile.id, { key: { kind: "backup", key } });
  return { source, profile, key, path };
}

describe("the key of a restore", () => {
  it("opens a backup on the same install with no credential", async () => {
    const { source, profile, path } = await backupArchive();
    await source.profiles.remove(profile.id);
    const report = await source.restoreService().restore(createReadStream(path), {}, undefined, "backup");
    expect(report.keyKind).toBe("backup");
    expect(report.otherInstall).toBe(false);
    expect(profileRow(source.db, profile.id)).toBeDefined();
  });

  it("opens a backup on another install only with the recovery key", async () => {
    const { profile, key, path } = await backupArchive();
    const target = await openDataDir();
    await ensureBackupKey(target.keychain);

    await expect(target.restoreService().preview(createReadStream(path), {})).rejects.toMatchObject({
      statusCode: 422,
      code: "wrong_passphrase",
    });
    const wrong = encodeRecoveryKey(Buffer.alloc(32, 7));
    await expect(target.restoreService().restore(createReadStream(path), { recoveryKey: wrong }, undefined, "file")).rejects.toMatchObject({
      statusCode: 422,
      code: "wrong_passphrase",
    });
    expect(profileRow(target.db, profile.id)).toBeUndefined();

    const report = await target.restoreService().restore(createReadStream(path), { recoveryKey: encodeRecoveryKey(key) }, undefined, "file");
    expect(report.restoredId).toBe(profile.id);
    expect(report.otherInstall).toBe(true);
  });

  it("needs the passphrase for a passphrase file", async () => {
    const source = await openDataDir();
    const profile = await seedProfile(source);
    const path = await writeArchive(source, profile.id);
    const target = await openDataDir();
    await expect(target.restoreService().preview(createReadStream(path), {})).rejects.toMatchObject({ code: "wrong_passphrase" });
    await expect(target.restoreService().preview(createReadStream(path), { passphrase: "wrong passphrase 123" })).rejects.toMatchObject({
      statusCode: 422,
      code: "wrong_passphrase",
    });
    const preview = await target.restoreService().preview(createReadStream(path), { passphrase: PASSPHRASE });
    expect(preview.profileId).toBe(profile.id);
    expect(preview.keyKind).toBe("passphrase");
  });
});

describe("a stored backup", () => {
  it("previews from its stored manifest and restores from its file with Replace", async () => {
    const { source, profile, path } = await backupArchive();
    let manifest: ArchiveManifest | null = null;
    await writeArchive(source, profile.id, { edit: (built) => void (manifest = built) });
    const record = { id: "backup-a", profileId: profile.id, path, manifest: manifest! } as ProfileBackupRecord;

    const preview = await source.restoreService().previewManifest(record.manifest);
    expect(preview.clash).toEqual({ state: "taken", existingName: "Shop account", running: false });

    const report = await source.restoreService().restoreBackup(record, "replace");
    expect(report).toMatchObject({ restoredId: profile.id, onClash: "replace", safetyBackupId: "backup-1" });
  });

  it("answers 404 when the backup file is gone", async () => {
    const dir = await openDataDir();
    const record = { id: "backup-gone", path: join(dir.root, "gone.adbackup") } as ProfileBackupRecord;
    await expect(dir.restoreService().restoreBackup(record, "replace")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("the start of a core", () => {
  it("removes a staging folder and puts an old folder of a stopped Replace back", async () => {
    const dir = await openDataDir();
    const root = join(dir.root, "user-data");
    await mkdir(join(root, ".restore-0123abcd", "Default"), { recursive: true });
    await mkdir(join(root, ".restore-aside.feed.profile-a"), { recursive: true });
    await writeFile(join(root, ".restore-aside.feed.profile-a", "Local State"), "{}");
    await mkdir(join(root, "profile-b"), { recursive: true });
    await mkdir(join(root, ".restore-aside.beef.profile-b"), { recursive: true });
    await dir.restoreService().removeStaleStaging(dir.root);
    expect((await readdir(root)).sort()).toEqual(["profile-a", "profile-b"]);
    expect(await readdir(join(root, "profile-a"))).toEqual(["Local State"]);
  });
});
