// The extension tables of profile-extensions spec 2.4 (D3), the update claim of
// 2.9 (D8) and the purge rows of 2.10, on a temporary database with a reopen.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { ExtensionStore, type ExtensionFacts } from "../src/extensionStore.ts";

const A = "a".repeat(32);
const B = "b".repeat(32);

const facts: ExtensionFacts = {
  name: "Wallet",
  manifestVersion: 3,
  minimumChromeVersion: "120",
  permissions: ["storage"],
  hostPermissions: ["https://*/*"],
  contentScriptMatches: ["<all_urls>"],
  hasWebAccessibleResources: true,
  iconPath: "icons/128.png",
};

let dir: string;
let db: Db;
let store: ExtensionStore;
let profiles: SqliteProfileStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ext-store-"));
  db = openDatabase(join(dir, "app.db"));
  store = new ExtensionStore(db);
  profiles = new SqliteProfileStore({ db, dataRoot: dir });
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("ExtensionStore", () => {
  it("keeps entries, group rows and profile rows across a reopen of the database", async () => {
    const group = await profiles.createGroup({ name: "wallets" });
    const profile = await profiles.create({ name: "p", deviceProfileId: "d", groupId: group.id });
    store.insert(A, "store", "1.0.0", facts, "2026-11-22T10:00:00.000Z");
    store.setGroups(A, [group.id]);
    store.setProfileState(profile.id, A, "off");
    db.close();

    db = openDatabase(join(dir, "app.db"));
    store = new ExtensionStore(db);
    expect(store.get(A)).toMatchObject({
      id: A,
      source: "store",
      version: "1.0.0",
      previousVersion: null,
      reviewPermissions: null,
      ...facts,
      addedAt: "2026-11-22T10:00:00.000Z",
      removedAt: null,
    });
    expect(store.groupExtensionIds(group.id)).toEqual([A]);
    expect(store.profileRows(profile.id)).toEqual([
      { profileId: profile.id, extensionId: A, state: "off", purgePending: false, dataRemovedAt: null },
    ]);
  });

  it("drops the profile row on inherit unless it carries a purge", async () => {
    const profile = await profiles.create({ name: "p", deviceProfileId: "d" });
    store.insert(A, "folder", "1.0", facts, "2026-11-22T10:00:00.000Z");
    store.setProfileState(profile.id, A, "on");
    store.setProfileState(profile.id, A, null);
    expect(store.profileRows(profile.id)).toEqual([]);

    store.markPurge(profile.id, A);
    store.setProfileState(profile.id, A, "on");
    store.setProfileState(profile.id, A, null);
    expect(store.profileRows(profile.id)).toEqual([
      { profileId: profile.id, extensionId: A, state: null, purgePending: true, dataRemovedAt: null },
    ]);
    store.clearPurges(profile.id, [A], "2026-11-22T11:00:00.000Z");
    expect(store.profileRows(profile.id)).toEqual([]);
  });

  it("claims a stale entry for one caller only", () => {
    store.insert(A, "store", "1.0", facts, "2026-11-22T10:00:00.000Z");
    const now = "2026-11-23T10:00:00.000Z";
    const staleBefore = "2026-11-22T10:00:00.000Z";
    expect(store.claimCheck(A, now, staleBefore)).toBe(true);
    expect(store.claimCheck(A, now, staleBefore)).toBe(false);
    expect(store.get(A)?.lastCheckedAt).toBe(now);
  });

  it("keeps a removed entry hidden until its last purge clears", async () => {
    const first = await profiles.create({ name: "one", deviceProfileId: "d" });
    const second = await profiles.create({ name: "two", deviceProfileId: "d" });
    store.insert(A, "crx", "1.0", facts, "2026-11-22T10:00:00.000Z");
    store.insert(B, "crx", "1.0", facts, "2026-11-22T10:00:00.000Z");
    store.setProfileState(first.id, A, "on");
    store.remove(A, [first.id, second.id], "2026-11-22T12:00:00.000Z");

    expect(store.list().map((row) => row.id)).toEqual([B]);
    expect(store.get(A)?.removedAt).toBe("2026-11-22T12:00:00.000Z");
    expect(store.profileRows(first.id)).toEqual([]);
    expect(store.pendingPurges(first.id)).toEqual([A]);

    store.clearPurges(first.id, [A], "2026-11-22T13:00:00.000Z");
    expect(store.get(A)).not.toBeNull();
    store.clearPurges(second.id, [A], "2026-11-22T13:00:00.000Z");
    expect(store.get(A)).toBeNull();
  });

  it("deletes an entry with no purge at once, with its rows", async () => {
    const group = await profiles.createGroup({ name: "g" });
    const profile = await profiles.create({ name: "p", deviceProfileId: "d" });
    store.insert(A, "crx", "1.0", facts, "2026-11-22T10:00:00.000Z");
    store.setGroups(A, [group.id]);
    store.setProfileState(profile.id, A, "on");
    store.remove(A, [], "2026-11-22T12:00:00.000Z");
    expect(store.get(A)).toBeNull();
    expect(store.groupIdsOf(A)).toEqual([]);
    expect(store.profileRowsOf(A)).toEqual([]);
  });

  it("keeps the All profiles row beside the group rows, and an absent value keeps it", async () => {
    const group = await profiles.createGroup({ name: "g" });
    store.insert(A, "crx", "1.0", facts, "2026-11-22T10:00:00.000Z", [], true);
    store.insert(B, "crx", "1.0", facts, "2026-11-22T10:00:00.000Z", [group.id]);
    expect(store.allProfiles(A)).toBe(true);
    expect(store.allProfileExtensionIds()).toEqual([A]);
    expect(store.inheritedIds(null)).toEqual([A]);
    expect(store.inheritedIds(group.id)).toEqual([A, B].sort());

    store.setGroups(B, [group.id], true);
    store.setGroups(B, []);
    expect(store.allProfiles(B)).toBe(true);
    store.setGroups(B, [], false);
    expect(store.allProfiles(B)).toBe(false);
    expect(store.inheritedIds(group.id)).toEqual([A]);
  });

  it("drops the All profiles row on Remove from library, a soft remove with purges included", async () => {
    const profile = await profiles.create({ name: "p", deviceProfileId: "d" });
    store.insert(A, "crx", "1.0", facts, "2026-11-22T10:00:00.000Z", [], true);
    store.insert(B, "crx", "1.0", facts, "2026-11-22T10:00:00.000Z", [], true);
    store.remove(A, [profile.id], "2026-11-22T12:00:00.000Z");
    store.remove(B, [], "2026-11-22T12:00:00.000Z");
    expect(store.get(A)?.removedAt).toBe("2026-11-22T12:00:00.000Z");
    expect(store.allProfiles(A)).toBe(false);
    expect(store.allProfiles(B)).toBe(false);
    expect(store.allProfileExtensionIds()).toEqual([]);
  });
});
