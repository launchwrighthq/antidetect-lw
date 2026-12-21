// The extension library service (profile-extensions spec 2.3 to 2.12): the
// duplicate refusal (R3), the minimum Chrome check (R4), Replace (R11),
// rollback and folder cleanup with a running session (R10), Remove from library
// (R13), the per-profile read model (R15) and the shared-set warning (R16).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { extensionIdFromPublicKey } from "../src/extensionId.ts";
import type { ExtensionLibraryService, RunningSession } from "../src/extensionLibrary.ts";
import { ExtensionStore } from "../src/extensionStore.ts";
import { ProfileOptionsStore } from "../src/profileOptionsStore.ts";
import { buildCrx3, rsaKey, type CrxKey } from "./support/crxFixture.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";
import { createTestLibrary, TEST_ENGINE_VERSION } from "./support/extensionLibraryFixture.ts";

const ENGINE = TEST_ENGINE_VERSION;
const developer = rsaKey();
const other = rsaKey();
const devId = extensionIdFromPublicKey(developer.publicKeyDer);
const otherId = extensionIdFromPublicKey(other.publicKeyDer);

let dir: string;
let db: Db;
let profiles: SqliteProfileStore;
let options: ProfileOptionsStore;
let library: ExtensionLibraryService;
let running: RunningSession[];

function crx(manifest: Record<string, unknown>, key: CrxKey = developer): Buffer {
  return buildCrx3(buildExtensionZip(manifest, { "content.js": "1", "icon.png": "png" }), { developer: key });
}

async function addCrx(manifest: Record<string, unknown>, key: CrxKey = developer): Promise<string> {
  const staged = await library.stage({ source: "crx", bytes: crx(manifest, key), fileName: "x.crx" });
  expect(staged.refusal).toBeNull();
  return (await library.commit(staged.stageId)).id;
}

async function folderSource(name: string, manifest: Record<string, unknown>): Promise<string> {
  const path = join(dir, "sources", name);
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "manifest.json"), JSON.stringify(manifest));
  return path;
}

async function versionsOf(id: string): Promise<string[]> {
  return (await readdir(join(dir, "extensions", id))).sort();
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ext-library-"));
  db = openDatabase(join(dir, "app.db"));
  profiles = new SqliteProfileStore({ db, dataRoot: dir });
  options = new ProfileOptionsStore(db);
  running = [];
  library = createTestLibrary({
    db,
    dir,
    profiles,
    options,
    deviceDb: { getConfig: (id) => (id === "dev-mobile" ? sampleMobileConfig() : sampleDesktopConfig()) },
    runningSessions: () => running,
  });
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("add (R3)", () => {
  it("commits a staged .crx to <id>/<version>/ and refuses a second add of the same id", async () => {
    const id = await addCrx(mv3Manifest({ name: "Wallet", version: "1.0.0" }));
    expect(id).toBe(devId);
    expect(await versionsOf(id)).toEqual(["1.0.0"]);

    const again = await library.stage({ source: "crx", bytes: crx(mv3Manifest({ version: "1.1.0" })), fileName: null });
    expect(again.refusal).toEqual({
      code: "already_in_library",
      message: expect.stringContaining("Update or replace that entry"),
    });
    await expect(library.commit(again.stageId)).rejects.toMatchObject({ statusCode: 422, code: "already_in_library" });
    expect((await library.library()).extensions.map((entry) => entry.version)).toEqual(["1.0.0"]);
  });

  it("adds a proxy extension only when the commit accepts its risk", async () => {
    const staged = await library.stage({ source: "crx", bytes: crx(mv3Manifest({ permissions: ["proxy"] })), fileName: null });
    expect(staged.refusal).toBeNull();
    expect(staged.risks).toEqual([{ code: "proxy_permission", message: "It can change the proxy, so the profile proxy would stop applying." }]);
    await expect(library.commit(staged.stageId)).rejects.toMatchObject({ statusCode: 422, code: "proxy_permission" });
    await expect(library.commit(staged.stageId, { acceptRisks: ["other"] })).rejects.toMatchObject({ code: "proxy_permission" });
    expect((await library.library()).extensions).toEqual([]);

    const summary = await library.commit(staged.stageId, { acceptRisks: ["proxy_permission"] });
    expect(summary.id).toBe(devId);
    expect(await versionsOf(devId)).toEqual(["1.0.0"]);
  });

  it("drops a cancelled stage", async () => {
    const staged = await library.stage({ source: "crx", bytes: crx(mv3Manifest()), fileName: null });
    await library.cancel(staged.stageId);
    await expect(library.commit(staged.stageId)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("minimum Chrome at launch (R4)", () => {
  it("leaves an extension out of a launch on an older engine and names it in a warning", async () => {
    const id = await addCrx(mv3Manifest({ name: "Needs 130", minimum_chrome_version: "130" }));
    const profile = await profiles.create({ name: "p", deviceProfileId: "dev-desktop" });
    await library.setProfileState(profile.id, id, "on");

    const current = await library.launchExtensions(profile.id, ENGINE);
    expect(current.folders).toEqual([join(dir, "extensions", id, "1.0.0")]);
    expect(current.warnings).toEqual([]);

    const older = await library.launchExtensions(profile.id, "120.0.6099.0");
    expect(older.folders).toEqual([]);
    expect(older.warnings).toEqual([expect.stringContaining(`Needs 130 (${id}) needs Chrome 130 or later`)]);
  });
});

describe("Replace (R11)", () => {
  it("keeps the id of a keyless folder entry and takes the new version", async () => {
    const first = await library.stage({ source: "folder", path: await folderSource("v1", mv3Manifest({ version: "1.0" })) });
    const id = (await library.commit(first.stageId)).id;

    const replacement = await library.replace(id, {
      source: "folder",
      path: await folderSource("v2", mv3Manifest({ version: "2.0" })),
    });
    expect(replacement).toMatchObject({ id, replacesId: id, refusal: null, version: "2.0" });
    const updated = await library.commit(replacement.stageId);
    expect(updated).toMatchObject({ id, version: "2.0", previousVersion: "1.0" });
  });

  it("refuses a package with another id", async () => {
    const id = await addCrx(mv3Manifest({ version: "1.0" }));
    const staged = await library.replace(id, { source: "crx", bytes: crx(mv3Manifest({ version: "2.0" }), other), fileName: null });
    expect(staged.refusal).toEqual({ code: "id_mismatch", message: `The package has id ${otherId}, not ${id}.` });
    await expect(library.commit(staged.stageId)).rejects.toMatchObject({ statusCode: 422, code: "id_mismatch" });
    expect((await library.library()).extensions).toMatchObject([{ id, version: "1.0" }]);
  });
});

describe("version folder stays inside the library (D3)", () => {
  async function victim(): Promise<string> {
    const path = join(dir, "victim");
    await mkdir(path, { recursive: true });
    await writeFile(join(path, "keep.txt"), "keep");
    return path;
  }

  // A stage.json written by hand, as a stage of an older core could hold it.
  async function forgeVersion(stageId: string, version: string): Promise<void> {
    const file = join(dir, "extensions", ".staging", stageId, "stage.json");
    const stage = JSON.parse(await readFile(file, "utf8")) as { meta: { staged: { facts: { version: string } } } };
    stage.meta.staged.facts.version = version;
    await writeFile(file, JSON.stringify(stage));
  }

  it("refuses a folder whose version climbs out of the library, and the outside folder stays", async () => {
    const outside = await victim();
    const staged = await library.stage({ source: "folder", path: await folderSource("evil", mv3Manifest({ version: "../../victim" })) });
    expect(staged.refusal?.code).toBe("invalid_version");
    await expect(library.commit(staged.stageId)).rejects.toMatchObject({ statusCode: 422, code: "invalid_version" });
    expect(await readdir(outside)).toEqual(["keep.txt"]);
  });

  for (const version of ["../../victim", "", "."]) {
    it(`commits no stage with the forged version ${JSON.stringify(version)}, and no folder is removed`, async () => {
      const outside = await victim();
      const id = await addCrx(mv3Manifest({ version: "1.0" }));
      const staged = await library.replace(id, { source: "crx", bytes: crx(mv3Manifest({ version: "2.0" })), fileName: null });
      await forgeVersion(staged.stageId, version);
      await expect(library.commit(staged.stageId)).rejects.toThrow(/outside the library/);
      expect(await readdir(outside)).toEqual(["keep.txt"]);
      expect(await versionsOf(id)).toEqual(["1.0"]);
    });
  }
});

describe("rollback and folder cleanup (R10)", () => {
  it("swaps to the previous version and keeps an older folder only while a session uses it", async () => {
    const id = await addCrx(mv3Manifest({ version: "1.0" }));
    const replaceWith = async (version: string) => {
      const staged = await library.replace(id, { source: "crx", bytes: crx(mv3Manifest({ version })), fileName: null });
      return library.commit(staged.stageId);
    };
    await replaceWith("2.0");
    running = [{ profileId: "p-running", extensionFolders: [join(dir, "extensions", id, "1.0")] }];
    expect((await library.library()).extensions[0]?.runningProfiles).toBe(1);

    await replaceWith("3.0");
    expect(await versionsOf(id)).toEqual(["1.0", "2.0", "3.0"]);

    running = [];
    const rolled = await library.rollback(id);
    expect(rolled).toMatchObject({ version: "2.0", previousVersion: "3.0" });
    expect(await versionsOf(id)).toEqual(["2.0", "3.0"]);
  });

  it("refuses a rollback with no previous version", async () => {
    const id = await addCrx(mv3Manifest());
    await expect(library.rollback(id)).rejects.toMatchObject({ statusCode: 409, code: "no_previous" });
  });
});

describe("Remove from library (R13)", () => {
  it("lists the groups and profiles that use the entry and marks each profile for purge", async () => {
    const id = await addCrx(mv3Manifest({ name: "Wallet" }));
    const group = await profiles.createGroup({ name: "wallets" });
    const inGroup = await profiles.create({ name: "in group", deviceProfileId: "d", groupId: group.id });
    const own = await profiles.create({ name: "own", deviceProfileId: "d" });
    const offRow = await profiles.create({ name: "off", deviceProfileId: "d", groupId: group.id });
    const unrelated = await profiles.create({ name: "unrelated", deviceProfileId: "d" });
    await library.setGroups(id, [group.id]);
    await library.setProfileState(own.id, id, "on");
    await library.setProfileState(offRow.id, id, "off");

    const [entry] = (await library.library()).extensions;
    expect(entry?.usage.groups).toEqual([{ id: group.id, name: "wallets" }]);
    expect(entry?.usage.profiles.map((profile) => profile.name).sort()).toEqual(["in group", "own"]);

    await library.remove(id, { removeData: true });
    expect((await library.library()).extensions).toEqual([]);
    for (const profile of [inGroup, own, offRow]) {
      expect(await library.launchExtensions(profile.id, ENGINE)).toEqual({ folders: [], removeData: [id], warnings: [] });
    }
    expect((await library.launchExtensions(unrelated.id, ENGINE)).removeData).toEqual([]);

    for (const profile of [inGroup, own, offRow]) await library.removedExtensionData(profile.id, [id]);
    expect(new ExtensionStore(db).get(id)).toBeNull();
    await expect(readdir(join(dir, "extensions", id))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("removes the entry with no purge when the data box is not checked", async () => {
    const id = await addCrx(mv3Manifest());
    const profile = await profiles.create({ name: "own", deviceProfileId: "d" });
    await library.setProfileState(profile.id, id, "on");
    await library.remove(id, { removeData: false });
    expect(await library.launchExtensions(profile.id, ENGINE)).toEqual({ folders: [], removeData: [], warnings: [] });
    expect(new ExtensionStore(db).get(id)).toBeNull();
  });

  it("adds the same id again while purges are pending and still purges at each marked launch", async () => {
    const id = await addCrx(mv3Manifest({ name: "Wallet", version: "1.0.0" }));
    const group = await profiles.createGroup({ name: "wallets" });
    const inGroup = await profiles.create({ name: "in group", deviceProfileId: "d", groupId: group.id });
    const own = await profiles.create({ name: "own", deviceProfileId: "d" });
    await library.setGroups(id, [group.id]);
    await library.setProfileState(own.id, id, "on");
    await library.remove(id, { removeData: true });

    const staged = await library.stage({ source: "crx", bytes: crx(mv3Manifest({ name: "Wallet", version: "2.0.0" })), fileName: null });
    expect(staged.refusal).toBeNull();
    const added = await library.commit(staged.stageId);
    expect(added).toMatchObject({ id, version: "2.0.0", previousVersion: null, usage: { groups: [], profiles: [] } });
    expect((await library.library()).extensions.map((entry) => entry.id)).toEqual([id]);
    expect(await versionsOf(id)).toEqual(["2.0.0"]);

    expect(await library.launchExtensions(inGroup.id, ENGINE)).toEqual({ folders: [], removeData: [id], warnings: [] });
    const enabled = await library.setProfileState(own.id, id, "on");
    expect(enabled.entries[0]).toMatchObject({ id, state: "on", effective: true, purgePending: true });
    expect(await library.launchExtensions(own.id, ENGINE)).toEqual({
      folders: [join(dir, "extensions", id, "2.0.0")],
      removeData: [id],
      warnings: [],
    });

    await library.removedExtensionData(own.id, [id]);
    await library.removedExtensionData(inGroup.id, [id]);
    expect(new ExtensionStore(db).get(id)).toMatchObject({ version: "2.0.0", removedAt: null });
    expect((await library.launchExtensions(own.id, ENGINE)).removeData).toEqual([]);
    expect(await versionsOf(id)).toEqual(["2.0.0"]);
  });

  it("adds the same id again while a per-profile Remove data is pending", async () => {
    const id = await addCrx(mv3Manifest({ version: "1.0.0" }));
    const profile = await profiles.create({ name: "own", deviceProfileId: "d" });
    await library.removeData(profile.id, id);
    await library.remove(id, { removeData: false });
    expect((await library.library()).extensions).toEqual([]);

    await addCrx(mv3Manifest({ version: "1.0.0" }));
    expect((await library.library()).extensions.map((entry) => entry.id)).toEqual([id]);
    expect((await library.launchExtensions(profile.id, ENGINE)).removeData).toEqual([id]);
  });
});

describe("per-profile state (D4, R15)", () => {
  it("returns the launch set with its origin and every entry with its state", async () => {
    const groupExt = await addCrx(mv3Manifest({ name: "Group one", version: "1.0" }));
    const ownExt = await addCrx(mv3Manifest({ name: "Own one", version: "2.0" }), other);
    const group = await profiles.createGroup({ name: "g" });
    const profile = await profiles.create({ name: "phone", deviceProfileId: "dev-mobile", groupId: group.id });
    await library.setGroups(groupExt, [group.id]);
    await library.setProfileState(profile.id, ownExt, "on");
    await library.removeData(profile.id, groupExt);

    const view = await library.profileExtensions(profile.id);
    expect(view).toMatchObject({ profileId: profile.id, groupId: group.id, mobile: true, running: false, hideExtensions: true });
    expect(view.launchSet).toEqual(
      [
        { id: groupExt, name: "Group one", version: "1.0", source: "crx", origin: "group" },
        { id: ownExt, name: "Own one", version: "2.0", source: "crx", origin: "profile" },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(view.entries.find((entry) => entry.id === groupExt)).toMatchObject({
      state: "inherit",
      fromGroup: true,
      effective: true,
      purgePending: true,
    });

    const off = await library.setProfileState(profile.id, groupExt, "off");
    expect(off.launchSet.map((entry) => entry.id)).toEqual([ownExt]);
    const back = await library.setProfileState(profile.id, groupExt, null);
    expect(back.entries.find((entry) => entry.id === groupExt)).toMatchObject({ state: "inherit", effective: true });
  });
});

describe("All profiles", () => {
  it("puts the extension in the launch set of a profile with no group, of a group member and of a new profile", async () => {
    const id = await addCrx(mv3Manifest({ name: "Wallet", version: "1.0" }));
    const group = await profiles.createGroup({ name: "Retail" });
    const loose = await profiles.create({ name: "loose", deviceProfileId: "d" });
    const member = await profiles.create({ name: "member", deviceProfileId: "d", groupId: group.id });
    const summary = await library.setGroups(id, [], true);
    expect(summary.usage).toMatchObject({ allProfiles: true, groups: [] });
    expect(summary.usage.profiles.map((profile) => profile.name).sort()).toEqual(["loose", "member"]);
    const fresh = await profiles.create({ name: "fresh", deviceProfileId: "d" });
    const folder = join(dir, "extensions", id, "1.0");
    for (const profile of [loose, member, fresh]) {
      expect((await library.launchExtensions(profile.id, ENGINE)).folders).toEqual([folder]);
    }
    const view = await library.profileExtensions(loose.id);
    expect(view.launchSet).toEqual([{ id, name: "Wallet", version: "1.0", source: "crx", origin: "all" }]);
    expect(view.entries[0]).toMatchObject({ state: "inherit", fromGroup: false, fromAllProfiles: true, effective: true });
  });

  it("lets a profile's own Off win, and an own On reads as origin profile", async () => {
    const id = await addCrx(mv3Manifest());
    const offProfile = await profiles.create({ name: "off", deviceProfileId: "d" });
    const onProfile = await profiles.create({ name: "on", deviceProfileId: "d" });
    await library.setGroups(id, [], true);
    const off = await library.setProfileState(offProfile.id, id, "off");
    expect(off.launchSet).toEqual([]);
    expect(off.entries[0]).toMatchObject({ state: "off", fromAllProfiles: true, effective: false });
    expect((await library.launchExtensions(offProfile.id, ENGINE)).folders).toEqual([]);
    expect((await library.setProfileState(onProfile.id, id, "on")).launchSet[0]?.origin).toBe("profile");
  });

  it("keeps the group's profiles when All profiles turns off, and an absent value keeps the choice", async () => {
    const id = await addCrx(mv3Manifest());
    const group = await profiles.createGroup({ name: "Retail" });
    const loose = await profiles.create({ name: "loose", deviceProfileId: "d" });
    const member = await profiles.create({ name: "member", deviceProfileId: "d", groupId: group.id });
    await library.setGroups(id, [group.id], true);
    expect((await library.profileExtensions(member.id)).launchSet[0]?.origin).toBe("all");
    expect((await library.setGroups(id, [group.id])).usage.allProfiles).toBe(true);

    const summary = await library.setGroups(id, [group.id], false);
    expect(summary.usage).toMatchObject({ allProfiles: false, profiles: [{ id: member.id }] });
    expect((await library.profileExtensions(member.id)).launchSet[0]?.origin).toBe("group");
    expect((await library.launchExtensions(loose.id, ENGINE)).folders).toEqual([]);
  });

  it("commits a new entry on All profiles, and a replacement refuses allProfiles", async () => {
    const loose = await profiles.create({ name: "loose", deviceProfileId: "d" });
    const staged = await library.stage({ source: "crx", bytes: crx(mv3Manifest({ version: "1.0.0" })), fileName: null });
    const summary = await library.commit(staged.stageId, { allProfiles: true });
    expect(summary.usage).toMatchObject({ allProfiles: true, profiles: [{ id: loose.id }] });

    const replacement = await library.replace(summary.id, { source: "crx", bytes: crx(mv3Manifest({ version: "2.0.0" })), fileName: null });
    await expect(library.commit(replacement.stageId, { allProfiles: true })).rejects.toMatchObject({
      statusCode: 422,
      code: "all_profiles_on_replace",
      message: expect.stringContaining("send no allProfiles"),
    });
    expect(await library.commit(replacement.stageId)).toMatchObject({ version: "2.0.0", usage: { allProfiles: true } });
  });

  it("clears the All profiles row on Remove from library", async () => {
    const id = await addCrx(mv3Manifest());
    const profile = await profiles.create({ name: "p", deviceProfileId: "d" });
    await library.setGroups(id, [], true);
    await library.remove(id, { removeData: true });
    expect(new ExtensionStore(db).allProfiles(id)).toBe(false);
    expect((await library.launchExtensions(profile.id, ENGINE)).folders).toEqual([]);

    await addCrx(mv3Manifest());
    expect((await library.library()).extensions[0]?.usage).toMatchObject({ allProfiles: false, profiles: [] });
  });
});

describe("shared-set warning (R16)", () => {
  it("warns in the library and in each editor when 5 profiles share 2 visible extensions", async () => {
    const all = { content_scripts: [{ matches: ["<all_urls>"], js: ["content.js"] }] };
    const first = await addCrx(mv3Manifest({ name: "A", ...all }));
    const second = await addCrx(mv3Manifest({ name: "B", ...all }), other);
    const group = await profiles.createGroup({ name: "farm" });
    await library.setGroups(first, [group.id]);
    await library.setGroups(second, [group.id]);
    const members = [];
    for (let index = 0; index < 4; index += 1) {
      members.push(await profiles.create({ name: `p${index}`, deviceProfileId: "d", groupId: group.id }));
    }
    expect((await library.library()).sharedSetWarnings).toEqual([]);

    members.push(await profiles.create({ name: "p4", deviceProfileId: "d", groupId: group.id }));
    const warnings = (await library.library()).sharedSetWarnings;
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ extensionIds: [first, second].sort(), count: 5 });
    expect((await library.profileExtensions(members[0]!.id)).sharedSetWarning).toMatchObject({ count: 5 });
  });
});
