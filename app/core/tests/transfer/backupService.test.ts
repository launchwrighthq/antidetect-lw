// Backups (profile-backup-transfer spec 2.4, 2.13, 2.14): the file under the
// backup key in <backupFolder>/<profile id>/, the row with its manifest, the
// recovery key, retention of the newest N and the before-restore backup.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, join } from "node:path";
import { backupKeyId, decodeRecoveryKey } from "@antidetect/profiles";
import { BACKUP_KEY_NAME, loadBackupKey } from "../../src/transfer/backupKey.ts";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { DEVICE_ID, extractArchive, openCore, openWorld, seedProfileFiles, type TransferWorld } from "./exportFixtures.ts";

let world: TransferWorld;
let now: Date;
const clock = (): Date => now;

beforeEach(async () => {
  world = await openWorld();
  now = new Date("2026-11-23T10:00:00.000Z");
});

afterEach(async () => {
  await world.close();
});

describe("backups", () => {
  it("backs up now into the backup folder under the backup key, and opens on this install with no prompt", async () => {
    const core = openCore(world, { clock });
    const profile = await world.profiles.create({ name: "Daily", deviceProfileId: DEVICE_ID });
    await seedProfileFiles(profile.userDataDir);

    const job = await core.backups.settled((await core.backups.startManual(profile.id)).id);
    expect(job).toMatchObject({ kind: "backup", state: "done" });
    expect(job.path).toBe(join(world.backupFolder, profile.id, "2026-11-23T10-00-00-000Z.adbackup"));
    expect(existsSync(job.path!)).toBe(true);

    const [record] = core.backups.list(profile.id);
    const key = await loadBackupKey(world.keychain);
    expect(record).toMatchObject({ profileId: profile.id, profileName: "Daily", kind: "manual", path: job.path });
    expect(record!.keyId).toBe(backupKeyId(key!).toString("hex"));
    expect(record!.manifest.keyKind).toBe("backup");
    expect(core.backups.get(record!.id).id).toBe(record!.id);

    const staging = await mkdtemp(join(world.dir, "extract-"));
    const archive = await extractArchive(job.path!, { kind: "backup", key: key! }, staging);
    expect((archive.manifest as ArchiveManifest).profile.id).toBe(profile.id);
  });

  it("gives the backup key as a recovery key that decodes back to it, making the key once", async () => {
    const core = openCore(world);
    expect(await world.keychain.get(BACKUP_KEY_NAME)).toBeNull();
    const recovery = await core.backups.recoveryKey();
    expect(recovery).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{1,4})+$/);
    expect(decodeRecoveryKey(recovery).equals((await loadBackupKey(world.keychain))!)).toBe(true);
    expect(await core.backups.recoveryKey()).toBe(recovery);
  });

  it("keeps the newest N backups per profile, every kind counted, and deletes a backup with its file", async () => {
    world.settings.update({ backupKeep: 2 });
    const core = openCore(world, { clock });
    const profile = await world.profiles.create({ name: "Kept", deviceProfileId: DEVICE_ID });
    const other = await world.profiles.create({ name: "Other", deviceProfileId: DEVICE_ID });
    await core.backups.settled((await core.backups.startManual(other.id)).id);

    const paths: string[] = [];
    for (const kind of ["manual", "scheduled", "before-restore"] as const) {
      now = new Date(now.getTime() + 3_600_000);
      const ok = await core.sessions.whileIdle(profile.id, async () => {
        paths.push((await core.backups.backUpHeld(profile.id, kind)).path);
      }, "backup");
      expect(ok).toBe(true);
    }
    const kept = core.backups.list(profile.id);
    expect(kept.map((record) => record.kind)).toEqual(["before-restore", "scheduled"]);
    expect(existsSync(paths[0]!)).toBe(false);
    expect(existsSync(paths[2]!)).toBe(true);
    expect(core.backups.list(other.id)).toHaveLength(1);

    await core.backups.delete(kept[0]!.id);
    expect(existsSync(paths[2]!)).toBe(false);
    expect(core.backups.list(profile.id).map((record) => record.kind)).toEqual(["scheduled"]);
    expect(core.backups.list()).toHaveLength(2);
    expect(existsSync(dirname(paths[1]!))).toBe(true);
  });

  it("writes a before-restore backup with no job row of its own, and a scheduled one with a job row", async () => {
    const core = openCore(world, { clock });
    const profile = await world.profiles.create({ name: "Restore Target", deviceProfileId: DEVICE_ID });
    await core.sessions.whileIdle(profile.id, async () => {
      await core.backups.backUpHeld(profile.id, "before-restore");
    }, "restore");
    expect(world.db.prepare("SELECT COUNT(*) AS n FROM transfer_jobs").get()).toEqual({ n: 0 });
    now = new Date(now.getTime() + 1000);
    await core.sessions.whileIdle(profile.id, async () => {
      await core.backups.backUpHeld(profile.id, "scheduled");
    }, "backup");
    expect(world.db.prepare("SELECT kind, state FROM transfer_jobs").all()).toEqual([{ kind: "backup", state: "done" }]);
  });

  it("keeps the backups of a deleted profile, listed under the old name", async () => {
    const core = openCore(world, { clock });
    const profile = await world.profiles.create({ name: "Gone", deviceProfileId: DEVICE_ID });
    await core.backups.settled((await core.backups.startManual(profile.id)).id);
    await world.profiles.remove(profile.id);
    expect(core.backups.list(profile.id).map((record) => record.profileName)).toEqual(["Gone"]);
  });
});
