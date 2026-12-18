// An id clash on restore (profile-backup-transfer spec 2.9, D8). A taken id with
// no choice answers 409 profile_exists with the preview. Replace makes a
// before-restore backup first, then swaps. Keep both gets a new id and the name
// suffix. The seeds never change.

import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { closeDataDirs, openDataDir, PASSPHRASE, profileRow, PROXY_PASSWORD, seedProfile, writeArchive } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

const SEED_COLUMNS = ["seed_canvas", "seed_audio", "seed_webgl", "seed_rects"];

function seeds(row: Record<string, unknown>): unknown[] {
  return SEED_COLUMNS.map((column) => row[column]);
}

async function exportedThenChanged() {
  const dir = await openDataDir();
  const profile = await seedProfile(dir, { proxy: { type: "HTTP", host: "old.example", port: 8080, username: "u", password: PROXY_PASSWORD } });
  const path = await writeArchive(dir, profile.id);
  await dir.profiles.update(profile.id, { name: "Renamed after export" });
  await writeFile(join(profile.userDataDir, "Default", "Preferences"), "changed after export");
  return { dir, profile, path };
}

describe("a restore over an existing profile id", () => {
  it("answers 409 profile_exists with the preview when no choice is given", async () => {
    const { dir, profile, path } = await exportedThenChanged();
    const refused = dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    await expect(refused).rejects.toMatchObject({
      statusCode: 409,
      code: "profile_exists",
      fields: { preview: { profileId: profile.id, clash: { state: "taken", existingName: "Renamed after export", running: false } }, suggested: "copy" },
    });
    expect(profileRow(dir.db, profile.id)?.name).toBe("Renamed after export");
  });

  it("Replace makes a before-restore backup of the existing profile, then swaps it", async () => {
    const { dir, profile, path } = await exportedThenChanged();
    const oldProxyId = profileRow(dir.db, profile.id)!.proxy_id as string;
    const seedsBefore = seeds(profileRow(dir.db, profile.id)!);

    const report = await dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, "replace", "file");

    expect(dir.backupCalls).toEqual([{ profileId: profile.id, kind: "before-restore", rowPresent: true, folderPresent: true }]);
    expect(report).toMatchObject({ restoredId: profile.id, restoredName: "Shop account", onClash: "replace", safetyBackupId: "backup-1" });
    const row = profileRow(dir.db, profile.id)!;
    expect(row.name).toBe("Shop account");
    expect(seeds(row)).toEqual(seedsBefore);
    expect(await readFile(join(profile.userDataDir, "Default", "Preferences"), "utf8")).toBe(JSON.stringify({ profile: { name: "Person 1" } }));
    expect(dir.db.prepare("SELECT 1 FROM proxies WHERE id = ?").get(oldProxyId)).toBeUndefined();
    expect(await dir.keychain.get(`proxy/${oldProxyId}/password`)).toBeNull();
    expect(await dir.keychain.get(`proxy/${row.proxy_id as string}/password`)).toBe(PROXY_PASSWORD);
    expect(dir.db.prepare("SELECT COUNT(*) AS count FROM profiles").get()).toEqual({ count: 1 });
  });

  it("Replace refuses a running profile with 409 profile_running", async () => {
    const { dir, profile, path } = await exportedThenChanged();
    await dir.sessions.launch(profile.id);
    await expect(dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, "replace", "file")).rejects.toMatchObject({
      statusCode: 409,
      code: "profile_running",
    });
    expect(dir.backupCalls).toEqual([]);
    expect(profileRow(dir.db, profile.id)?.name).toBe("Renamed after export");
  });

  it("Keep both gets a new id and the suffix, with the same seeds and options", async () => {
    const { dir, profile, path } = await exportedThenChanged();
    const report = await dir.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, "copy", "file");

    expect(report.restoredId).not.toBe(profile.id);
    expect(report.restoredName).toBe("Shop account (restored)");
    expect(report.onClash).toBe("copy");
    expect(dir.backupCalls).toEqual([]);
    const copy = profileRow(dir.db, report.restoredId)!;
    const original = profileRow(dir.db, profile.id)!;
    expect(copy.name).toBe("Shop account (restored)");
    expect(seeds(copy)).toEqual(seeds(original));
    expect(copy.user_data_dir).toBe(join(dir.root, "user-data", report.restoredId));
    expect(dir.options.get(report.restoredId)).toEqual(dir.options.get(profile.id));
    expect(original.name).toBe("Renamed after export");
    expect(await readFile(join(profile.userDataDir, "Default", "Preferences"), "utf8")).toBe("changed after export");
    expect(copy.proxy_id).not.toBe(original.proxy_id);
  });

  it("keeps the name of a free id even when another profile has it", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    await target.profiles.create({ name: "Shop account", deviceProfileId: "dell-xps-15-9530-win11" });
    const report = await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");
    expect(report).toMatchObject({ restoredId: profile.id, restoredName: "Shop account", onClash: null });
  });
});
