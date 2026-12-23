// Tags and status: an import into a second data folder (another install) finds
// each tag and the status of the user by name, creates a missing one with the
// archived colour, and the undo of a failed import deletes what it created.

import { createReadStream } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_TAGS_PER_PROFILE, type BrowserProfile } from "@antidetect/profiles";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { closeDataDirs, openDataDir, PASSPHRASE, seedProfile, writeArchive, type DataDir } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

const KEY = { passphrase: PASSPHRASE };

async function tagged(dir: DataDir, profile: BrowserProfile, tags: Array<{ name: string; color: string }>): Promise<BrowserProfile> {
  const ids = [];
  for (const tag of tags) ids.push((await dir.profiles.createTag(tag)).id);
  return dir.profiles.setProfileTags(profile.id, ids);
}

async function withUserStatus(dir: DataDir, profile: BrowserProfile, name: string, color: string): Promise<string> {
  const status = await dir.profiles.createStatus({ name, color });
  await dir.profiles.update(profile.id, { status: status.id });
  return status.id;
}

async function tagNames(dir: DataDir, profileId: string): Promise<string[]> {
  return ((await dir.profiles.get(profileId))!.tags ?? []).map((tag) => tag.name);
}

async function sourceArchive(edit?: (manifest: ArchiveManifest) => void) {
  const source = await openDataDir();
  const profile = await tagged(source, await seedProfile(source), [
    { name: "VIP", color: "#112233" },
    { name: "Shop", color: "#445566" },
  ]);
  const statusId = await withUserStatus(source, profile, "Ready to sell", "#778899");
  let manifest: ArchiveManifest | null = null;
  const path = await writeArchive(source, profile.id, {
    edit: (built) => {
      edit?.(built);
      manifest = built;
    },
  });
  return { source, profile, statusId, path, manifest: manifest! };
}

describe("Tags and status", () => {
  it("writes the tags and the status of the user by name into the manifest", async () => {
    const { manifest } = await sourceArchive();
    expect(manifest.tags).toEqual([
      { name: "Shop", color: "#445566" },
      { name: "VIP", color: "#112233" },
    ]);
    expect(manifest.statusLabel).toEqual({ name: "Ready to sell", color: "#778899" });
  });

  it("finds an existing tag in any case, creates a missing tag and status with the archived colour", async () => {
    const { profile, statusId, path } = await sourceArchive();
    const target = await openDataDir();
    const existing = await target.profiles.createTag({ name: "vip", color: "#000000" });
    const tagsBefore = (await target.profiles.listTags()).length;
    const statusesBefore = await target.profiles.listStatuses();

    const report = await target.restoreService().restore(createReadStream(path), KEY, undefined, "file");
    expect(report.otherInstall).toBe(true);
    const restored = (await target.profiles.get(report.restoredId))!;

    expect(restored.tags).toEqual([
      expect.objectContaining({ name: "Shop", color: "#445566" }),
      { id: existing.id, name: "vip", color: "#000000" },
    ]);
    expect((await target.profiles.listTags()).length).toBe(tagsBefore + 1);
    const statuses = await target.profiles.listStatuses();
    expect(statuses).toHaveLength(statusesBefore.length + 1);
    const created = statuses.at(-1)!;
    expect(created).toMatchObject({ name: "Ready to sell", color: "#778899", position: statusesBefore.at(-1)!.position + 1 });
    expect(created.id).not.toBe(statusId);
    expect(restored.status).toBe(created.id);
    expect(restored.id).toBe(profile.id);
  });

  it("gives the status of the same name, in any case, and creates none", async () => {
    const { path } = await sourceArchive();
    const target = await openDataDir();
    const existing = await target.profiles.createStatus({ name: "READY TO SELL", color: "#101010" });
    const before = (await target.profiles.listStatuses()).length;

    const report = await target.restoreService().restore(createReadStream(path), KEY, undefined, "file");
    expect((await target.profiles.get(report.restoredId))!.status).toBe(existing.id);
    expect(await target.profiles.listStatuses()).toHaveLength(before);
  });

  it("keeps a seeded status id, which has no statusLabel", async () => {
    const source = await openDataDir();
    const profile = await seedProfile(source);
    let manifest: ArchiveManifest | null = null;
    const path = await writeArchive(source, profile.id, { edit: (built) => void (manifest = built) });
    expect(manifest!.statusLabel).toBeUndefined();
    const target = await openDataDir();

    const report = await target.restoreService().restore(createReadStream(path), KEY, undefined, "file");
    expect((await target.profiles.get(report.restoredId))!.status).toBe("active");
  });

  it("reads profile.tags of an older archive, and gives new for an unknown status id", async () => {
    const { path } = await sourceArchive((manifest) => {
      delete manifest.tags;
      delete manifest.statusLabel;
    });
    const target = await openDataDir();
    await target.profiles.reorderStatuses(["retired", "new", "warming", "active", "flagged"]);

    const report = await target.restoreService().restore(createReadStream(path), KEY, undefined, "file");
    const restored = (await target.profiles.get(report.restoredId))!;
    expect(await tagNames(target, restored.id)).toEqual(["Shop", "VIP"]);
    expect(restored.status).toBe("new");
  });

  it("keeps the first tags up to the cap, in archived order", async () => {
    const labels = Array.from({ length: MAX_TAGS_PER_PROFILE + 5 }, (_, index) => ({
      name: `tag-${String(index).padStart(3, "0")}`,
      color: "#123456",
    }));
    const { path } = await sourceArchive((manifest) => {
      manifest.tags = labels;
    });
    const target = await openDataDir();

    const report = await target.restoreService().restore(createReadStream(path), KEY, undefined, "file");
    expect(await tagNames(target, report.restoredId)).toEqual(labels.slice(0, MAX_TAGS_PER_PROFILE).map((label) => label.name));
    expect(await target.profiles.listTags()).toHaveLength(MAX_TAGS_PER_PROFILE);
  });

  it("deletes the tags and the status it created when a later step fails, and keeps the ones it found", async () => {
    const { profile, path } = await sourceArchive();
    const target = await openDataDir();
    const existing = await target.profiles.createTag({ name: "VIP", color: "#000000" });
    const statusesBefore = await target.profiles.listStatuses();

    await expect(target.restoreService({ failAt: "cookies" }).restore(createReadStream(path), KEY, undefined, "file")).rejects.toThrow(
      /fault injected at restore step cookies/,
    );
    expect(await target.profiles.get(profile.id)).toBeNull();
    expect(await target.profiles.listTags()).toEqual([expect.objectContaining({ id: existing.id, name: "VIP", count: 0 })]);
    expect(await target.profiles.listStatuses()).toEqual(statusesBefore);
  });

  it("leaves the archived tags on a Replace, and the undo of a failed Replace puts the old tags back", async () => {
    const { source, profile, path } = await sourceArchive();
    const other = await source.profiles.createTag({ name: "Other", color: "#999999" });
    await source.profiles.setProfileTags(profile.id, [other.id]);

    await source.restoreService().restore(createReadStream(path), KEY, "replace", "file");
    expect(await tagNames(source, profile.id)).toEqual(["Shop", "VIP"]);

    await source.profiles.setProfileTags(profile.id, [other.id]);
    await expect(source.restoreService({ failAt: "rename" }).restore(createReadStream(path), KEY, "replace", "file")).rejects.toThrow(
      /fault injected/,
    );
    expect(await tagNames(source, profile.id)).toEqual(["Other"]);
    expect((await source.profiles.listTags()).map((tag) => tag.name)).toEqual(["Other", "Shop", "VIP"]);
  });
});
