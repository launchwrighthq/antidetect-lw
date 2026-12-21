// Install with groups and the live load of extensions-marketplace spec 2.6 to
// 2.8 (D5, R9, D6, R11 to R14, D7), through the extension routes, the session
// manager and the reference fake engine. Each engine is a child process on a
// socket in a temp folder.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { createEngineHost, type EngineClient, type EngineHost, type EngineLaunchOptions } from "@antidetect/engine-host";
import { fakeLoadedExtensions, sampleDesktopConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { CoreApi, type CoreContext } from "../src/coreApi.ts";
import type { DeviceDb } from "../src/deviceDb.ts";
import type { ExtensionSummary, ProfileExtensions } from "../src/dto.ts";
import type { ExtensionLibraryService } from "../src/extensionLibrary.ts";
import { ENGINE_WITHOUT_LIVE_LOAD, ENGINE_WITHOUT_UNLOAD } from "../src/extensionLiveLoad.ts";
import { ExtensionStore } from "../src/extensionStore.ts";
import { buildHttpApi } from "../src/httpApi.ts";
import { ProfileOptionsStore } from "../src/profileOptionsStore.ts";
import { createSessionManager, type SessionManager } from "../src/sessionManager.ts";
import { buildCrx3, rsaKey } from "./support/crxFixture.ts";
import { createTestLibrary } from "./support/extensionLibraryFixture.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";

const deviceDb: DeviceDb = {
  getConfig: () => sampleDesktopConfig(),
  getRow: () => null,
  listRows: () => [],
  close: () => {},
};

interface Reply<T> {
  status: number;
  body: T;
}

let dir: string;
let db: Db;
let store: ExtensionStore;
let profiles: SqliteProfileStore;
let library: ExtensionLibraryService;
let sessions: SessionManager;
let app: FastifyInstance;
let launches: EngineLaunchOptions[];
// Every folder of every loadExtensions call, in send order.
let sentFolders: string[];
let logLines: string[];

function recordLoadCalls(client: EngineClient): void {
  const call = client.call.bind(client);
  client.call = ((method: string, params: unknown) => {
    if (method === "loadExtensions") sentFolders.push(...(params as { folders: string[] }).folders);
    return call(method as never, params as never);
  }) as EngineClient["call"];
}

// engineArgs picks the fake engine variant of every launch.
async function startCore(engineArgs: string[] = []): Promise<void> {
  const fakeHost = createEngineHost({ engineArgs });
  const engineHost: EngineHost = {
    async launch(launchOptions) {
      launches.push(launchOptions);
      const process = await fakeHost.launch(launchOptions);
      recordLoadCalls(process.client);
      return process;
    },
  };
  const options = new ProfileOptionsStore(db);
  library = createTestLibrary({
    db,
    dir,
    profiles,
    store,
    options,
    deviceDb,
    runningSessions: () => sessions.listActive(),
    log: (line) => logLines.push(line),
  });
  sessions = createSessionManager({
    engineHost,
    profiles,
    deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: (profileId) => options.get(profileId),
    extensionsFor: (profileId, version) => library.launchExtensions(profileId, version),
    onRemovedExtensionData: (profileId, ids) => library.removedExtensionData(profileId, ids),
  });
  app = buildHttpApi(new CoreApi({ extensions: library } as unknown as CoreContext));
  await app.ready();
}

async function send<T>(method: "POST" | "PUT", url: string, payload?: unknown): Promise<Reply<T>> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: response.statusCode, body: response.json() as T };
}

async function stageExtension(name: string): Promise<{ stageId: string; id: string }> {
  const bytes = buildCrx3(buildExtensionZip(mv3Manifest({ name })), { developer: rsaKey() });
  const staged = await library.stage({ source: "crx", bytes, fileName: null });
  return { stageId: staged.stageId, id: staged.id! };
}

async function addToLibrary(name: string): Promise<string> {
  const staged = await stageExtension(name);
  await library.commit(staged.stageId);
  return staged.id;
}

function commitInto(stageId: string, groupIds: string[]): Promise<Reply<ExtensionSummary & { code?: string }>> {
  return send("POST", `/api/extensions/stage/${stageId}/commit`, { groupIds });
}

function setState(profileId: string, extensionId: string, state: "on" | "off" | "inherit"): Promise<Reply<ProfileExtensions>> {
  return send("PUT", `/api/profiles/${profileId}/extensions/${extensionId}`, { state });
}

async function groupWithProfiles(names: string[]): Promise<{ groupId: string; profileIds: string[] }> {
  const group = await profiles.createGroup({ name: "Wallets" });
  const profileIds: string[] = [];
  for (const name of names) {
    profileIds.push((await profiles.create({ name, deviceProfileId: "dev-desktop", groupId: group.id })).id);
  }
  return { groupId: group.id, profileIds };
}

async function engineIds(profileId: string): Promise<string[]> {
  const socket = sessions.get(profileId)?.socketPath;
  if (!socket) throw new Error(`profile ${profileId} has no engine socket`);
  return (await fakeLoadedExtensions(socket)).map((extension) => extension.id);
}

const folderOf = (id: string): string => join(dir, "extensions", id, "1.0.0");

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ext-live-"));
  db = openDatabase(join(dir, "app.db"));
  store = new ExtensionStore(db);
  profiles = new SqliteProfileStore({ db, dataRoot: dir });
  launches = [];
  sentFolders = [];
  logLines = [];
});

afterEach(async () => {
  await app.close();
  await sessions.stopAll();
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("commit with groups (D5, R9)", () => {
  it("writes the entry and the group rows in one call", async () => {
    await startCore();
    const { groupId } = await groupWithProfiles([]);
    const staged = await stageExtension("Wallet");

    const committed = await commitInto(staged.stageId, [groupId]);

    expect(committed.status).toBe(200);
    expect(committed.body).toMatchObject({ id: staged.id, liveLoad: [] });
    expect(committed.body.usage.groups).toEqual([{ id: groupId, name: "Wallets" }]);
    expect(store.groupIdsOf(staged.id)).toEqual([groupId]);
  });

  it("refuses an unknown group id with 422 and writes no entry, no group row and no folder", async () => {
    await startCore();
    const { groupId } = await groupWithProfiles([]);
    const staged = await stageExtension("Wallet");

    const refused = await commitInto(staged.stageId, [groupId, "no-such-group"]);

    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("unknown_group");
    expect(store.get(staged.id)).toBeNull();
    expect(store.groupIdsOf(staged.id)).toEqual([]);
    expect(existsSync(join(dir, "extensions", staged.id))).toBe(false);
    // The stage is still there, so the dialog can commit again.
    expect((await commitInto(staged.stageId, [groupId])).status).toBe(200);
  });

  it("commits into the library only with no body", async () => {
    await startCore();
    const staged = await stageExtension("Wallet");

    const committed = await send<ExtensionSummary>("POST", `/api/extensions/stage/${staged.stageId}/commit`);

    expect(committed.status).toBe(200);
    expect(store.groupIdsOf(staged.id)).toEqual([]);
  });
});

describe("live load into running profiles (D6, D7)", () => {
  it("loads a committed extension into the two running profiles of the group, and a new profile launches with it", async () => {
    await startCore();
    const { groupId, profileIds } = await groupWithProfiles(["One", "Two", "Stopped"]);
    const [one, two] = profileIds as [string, string, string];
    await sessions.launch(one);
    await sessions.launch(two);
    const staged = await stageExtension("Wallet");

    const committed = await commitInto(staged.stageId, [groupId]);

    expect(committed.status).toBe(200);
    expect(committed.body.liveLoad).toEqual([
      { profileId: one, profileName: "One", extensionId: staged.id, status: "loaded", message: null },
      { profileId: two, profileName: "Two", extensionId: staged.id, status: "loaded", message: null },
    ]);
    expect(committed.body.runningProfiles).toBe(2);
    expect(await engineIds(one)).toEqual([staged.id]);
    expect(await engineIds(two)).toEqual([staged.id]);
    expect(sessions.get(one)?.extensionFolders).toEqual([folderOf(staged.id)]);

    const created = await profiles.create({ name: "New", deviceProfileId: "dev-desktop", groupId });
    await sessions.launch(created.id);
    expect(launches[2]?.extensions).toEqual([folderOf(staged.id)]);
    expect(await engineIds(created.id)).toEqual([staged.id]);
  }, 120_000);

  it("answers needs_restart on an engine without loadExtensions and keeps the group row (R11)", async () => {
    await startCore(["--fake-engine-no-load-extensions"]);
    const { groupId, profileIds } = await groupWithProfiles(["Old engine"]);
    const [profileId] = profileIds as [string];
    await sessions.launch(profileId);
    const staged = await stageExtension("Wallet");

    const committed = await commitInto(staged.stageId, [groupId]);

    expect(committed.body.liveLoad).toEqual([
      { profileId, profileName: "Old engine", extensionId: staged.id, status: "needs_restart", message: ENGINE_WITHOUT_LIVE_LOAD },
    ]);
    expect(store.groupIdsOf(staged.id)).toEqual([groupId]);
    expect(await engineIds(profileId)).toEqual([]);
  }, 60_000);

  it("names the profile and the message of a failed load, logs it and keeps the rows (R12)", async () => {
    await startCore(["--fake-engine-fail-extension-load"]);
    const { groupId, profileIds } = await groupWithProfiles(["Refuser"]);
    const [profileId] = profileIds as [string];
    await sessions.launch(profileId);
    const staged = await stageExtension("Wallet");

    const committed = await commitInto(staged.stageId, [groupId]);

    expect(committed.status).toBe(200);
    expect(committed.body.liveLoad).toEqual([
      {
        profileId,
        profileName: "Refuser",
        extensionId: staged.id,
        status: "failed",
        message: `the fake engine refuses ${folderOf(staged.id)}`,
      },
    ]);
    expect(store.get(staged.id)?.removedAt).toBeNull();
    expect(store.groupIdsOf(staged.id)).toEqual([groupId]);
    expect(sessions.get(profileId)?.extensionFolders).toEqual([]);
    expect(logLines).toHaveLength(1);
    expect(logLines[0]).toContain(`profile ${profileId}`);
    expect(logLines[0]).toContain(`extension ${staged.id}`);
  }, 60_000);

  it("skips a pending purge and a high minimum Chrome with needs_restart and sends no folder (R11)", async () => {
    await startCore();
    const { profileIds } = await groupWithProfiles(["Skipper"]);
    const [profileId] = profileIds as [string];
    const purged = await addToLibrary("Purged");
    const tooNew = await addToLibrary("Too new");
    await sessions.launch(profileId);
    await library.removeData(profileId, purged);
    db.prepare("UPDATE extensions SET minimum_chrome_version = '999' WHERE id = ?").run(tooNew);

    const first = await setState(profileId, purged, "on");
    const second = await setState(profileId, tooNew, "on");

    expect(first.body.liveLoad).toMatchObject([{ profileId, extensionId: purged, status: "needs_restart" }]);
    expect(first.body.liveLoad?.[0]?.message).toContain("next launch removes the old data");
    expect(second.body.liveLoad).toMatchObject([{ profileId, extensionId: tooNew, status: "needs_restart" }]);
    expect(second.body.liveLoad?.[0]?.message).toContain("needs Chrome 999 or later");
    expect(sentFolders).toEqual([]);
    expect(await engineIds(profileId)).toEqual([]);
  }, 60_000);

  it("sends a folder once when two changes for one running profile arrive together (R14)", async () => {
    await startCore();
    const { groupId, profileIds } = await groupWithProfiles(["Busy"]);
    const [profileId] = profileIds as [string];
    const id = await addToLibrary("Wallet");
    await sessions.launch(profileId);

    const [byGroup, byProfile] = await Promise.all([
      send<ExtensionSummary>("PUT", `/api/extensions/${id}/groups`, { groupIds: [groupId] }),
      setState(profileId, id, "on"),
    ]);

    expect(byGroup.status).toBe(200);
    expect(byProfile.status).toBe(200);
    expect(sentFolders).toEqual([folderOf(id)]);
    const entries = [...(byGroup.body.liveLoad ?? []), ...(byProfile.body.liveLoad ?? [])];
    expect(entries).toEqual([{ profileId, profileName: "Busy", extensionId: id, status: "loaded", message: null }]);
    expect(await engineIds(profileId)).toEqual([id]);
  }, 60_000);
});

describe("the changes that load into a running profile (R13)", () => {
  it("loads on a group assignment, on a profile state of on and on inherit, and unloads on off with the switch off", async () => {
    await startCore();
    const { groupId, profileIds } = await groupWithProfiles(["Runner"]);
    const [profileId] = profileIds as [string];
    const byGroup = await addToLibrary("By group");
    const byProfile = await addToLibrary("By profile");
    const inherited = await addToLibrary("Inherited");
    await library.setGroups(inherited, [groupId]);
    await library.setProfileState(profileId, inherited, "off");
    await sessions.launch(profileId);
    expect(launches[0]?.extensions).toEqual([]);
    const loaded = (extensionId: string) => [
      { profileId, profileName: "Runner", extensionId, status: "loaded", message: null },
    ];

    const assigned = await send<ExtensionSummary>("PUT", `/api/extensions/${byGroup}/groups`, { groupIds: [groupId] });
    expect(assigned.body.liveLoad).toEqual(loaded(byGroup));

    const turnedOn = await setState(profileId, byProfile, "on");
    expect(turnedOn.body.liveLoad).toEqual(loaded(byProfile));

    const followsGroup = await setState(profileId, inherited, "inherit");
    expect(followsGroup.body.liveLoad).toEqual(loaded(inherited));

    // unloadExtensions runs whatever the extension switch is (extension-automation D15).
    expect(new ProfileOptionsStore(db).get(profileId).automation.extensions).toBe(false);
    const turnedOff = await setState(profileId, byProfile, "off");
    expect(turnedOff.body.liveLoad).toEqual([
      { profileId, profileName: "Runner", extensionId: byProfile, status: "unloaded", message: null },
    ]);

    expect((await engineIds(profileId)).sort()).toEqual([byGroup, inherited].sort());
    expect(sentFolders).toEqual([folderOf(byGroup), folderOf(byProfile), folderOf(inherited)]);
  }, 60_000);
});

describe("All profiles in a running profile", () => {
  it("loads on All profiles on and unloads on All profiles off in a profile with no group", async () => {
    await startCore();
    const profileId = (await profiles.create({ name: "Loose", deviceProfileId: "dev-desktop" })).id;
    const options = new ProfileOptionsStore(db);
    const saved = options.get(profileId);
    options.set(profileId, { ...saved, automation: { ...saved.automation, extensions: true } });
    const id = await addToLibrary("Everywhere");
    await sessions.launch(profileId);
    expect(launches[0]?.extensions).toEqual([]);
    const entry = (status: string) => [{ profileId, profileName: "Loose", extensionId: id, status, message: null }];

    const on = await send<ExtensionSummary>("PUT", `/api/extensions/${id}/groups`, { groupIds: [], allProfiles: true });
    expect(on.body.liveLoad).toEqual(entry("loaded"));
    expect(await engineIds(profileId)).toEqual([id]);

    const off = await send<ExtensionSummary>("PUT", `/api/extensions/${id}/groups`, { groupIds: [], allProfiles: false });
    expect(off.body.liveLoad).toEqual(entry("unloaded"));
    expect(await engineIds(profileId)).toEqual([]);
  }, 60_000);
});

describe("the changes that unload from a running profile (extension-automation D15)", () => {
  function switchOn(profileId: string): void {
    const options = new ProfileOptionsStore(db);
    const saved = options.get(profileId);
    options.set(profileId, { ...saved, automation: { ...saved.automation, extensions: true } });
  }

  it("unloads on a profile state of off, on a group change and on a library remove, and the next launch loads the launch set", async () => {
    await startCore();
    const { groupId, profileIds } = await groupWithProfiles(["Runner"]);
    const [profileId] = profileIds as [string];
    switchOn(profileId);
    const byProfile = await addToLibrary("By profile");
    const byGroup = await addToLibrary("By group");
    const removed = await addToLibrary("Removed");
    await library.setProfileState(profileId, byProfile, "on");
    await library.setGroups(byGroup, [groupId]);
    await library.setGroups(removed, [groupId]);
    await sessions.launch(profileId);
    expect((await engineIds(profileId)).sort()).toEqual([byProfile, byGroup, removed].sort());
    const unloaded = (extensionId: string) => [
      { profileId, profileName: "Runner", extensionId, status: "unloaded", message: null },
    ];

    expect((await setState(profileId, byProfile, "off")).body.liveLoad).toEqual(unloaded(byProfile));
    const regrouped = await send<ExtensionSummary>("PUT", `/api/extensions/${byGroup}/groups`, { groupIds: [] });
    expect(regrouped.body.liveLoad).toEqual(unloaded(byGroup));
    await library.remove(removed, { removeData: false });

    expect(await engineIds(profileId)).toEqual([]);
    expect(sessions.get(profileId)!.extensionFolders).toEqual([]);
    await sessions.stop(profileId);
    await sessions.launch(profileId);
    expect(launches.at(-1)?.extensions).toEqual([]);
  }, 60_000);

  it("answers needs_restart on an engine without extension automation and keeps the extension running", async () => {
    await startCore(["--fake-engine-no-extension-automation"]);
    const { profileIds } = await groupWithProfiles(["Old engine"]);
    const [profileId] = profileIds as [string];
    switchOn(profileId);
    const id = await addToLibrary("Wallet");
    await library.setProfileState(profileId, id, "on");
    await sessions.launch(profileId);
    expect(sessions.get(profileId)!.extensionAutomationEngine).toBe("missing");

    const turnedOff = await setState(profileId, id, "off");

    expect(turnedOff.body.liveLoad).toEqual([
      { profileId, profileName: "Old engine", extensionId: id, status: "needs_restart", message: ENGINE_WITHOUT_UNLOAD },
    ]);
    expect(await engineIds(profileId)).toEqual([id]);
  }, 60_000);
});
