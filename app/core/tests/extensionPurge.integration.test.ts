// The purge path of profile-extensions spec 2.10 (R12) on the reference fake
// engine: a purge_pending row adds --antidetect-remove-extension-data, the
// engine answers removedExtensionData, and the core clears the flag. The launch
// also passes the library version folder (D1).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngineHost, type EngineHost, type EngineLaunchOptions } from "@antidetect/engine-host";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import type { ExtensionLibraryService } from "../src/extensionLibrary.ts";
import { ExtensionStore } from "../src/extensionStore.ts";
import { ProfileOptionsStore } from "../src/profileOptionsStore.ts";
import { createSessionManager, type SessionManager } from "../src/sessionManager.ts";
import type { DeviceDb } from "../src/deviceDb.ts";
import { buildCrx3, rsaKey } from "./support/crxFixture.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";
import { createTestLibrary, TEST_ENGINE_VERSION } from "./support/extensionLibraryFixture.ts";

const ENGINE = TEST_ENGINE_VERSION;

const deviceDb: DeviceDb = {
  getConfig: () => sampleDesktopConfig(),
  getRow: () => null,
  listRows: () => [],
  close: () => {},
};

let dir: string;
let db: Db;
let store: ExtensionStore;
let profiles: SqliteProfileStore;
let library: ExtensionLibraryService;
let sessions: SessionManager;
let launches: EngineLaunchOptions[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ext-purge-"));
  db = openDatabase(join(dir, "app.db"));
  store = new ExtensionStore(db);
  profiles = new SqliteProfileStore({ db, dataRoot: dir });
  const options = new ProfileOptionsStore(db);
  library = createTestLibrary({ db, dir, profiles, store, options, deviceDb, runningSessions: () => sessions.listActive() });
  launches = [];
  const fakeHost = createEngineHost({});
  const engineHost: EngineHost = {
    launch: (launchOptions) => {
      launches.push(launchOptions);
      return fakeHost.launch(launchOptions);
    },
  };
  sessions = createSessionManager({
    engineHost,
    profiles,
    deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: (profileId) => options.get(profileId),
    extensionsFor: (profileId, version) => library.launchExtensions(profileId, version),
    onRemovedExtensionData: (profileId, ids) => library.removedExtensionData(profileId, ids),
  });
});

afterEach(async () => {
  await sessions.stopAll();
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("extension data purge on the fake engine (R12)", () => {
  it("adds the switch, reads removedExtensionData back and clears the flag", async () => {
    const bytes = buildCrx3(buildExtensionZip(mv3Manifest({ name: "Wallet" })), { developer: rsaKey() });
    const staged = await library.stage({ source: "crx", bytes, fileName: null });
    const { id } = await library.commit(staged.stageId);
    const profile = await profiles.create({ name: "p", deviceProfileId: "dev-desktop" });
    await library.setProfileState(profile.id, id, "on");
    await library.removeData(profile.id, id);

    const session = await sessions.launch(profile.id, { display: "visible" });
    expect(launches[0]?.removeExtensionData).toEqual([id]);
    expect(launches[0]?.extensions).toEqual([join(dir, "extensions", id, "1.0.0")]);
    expect(session.extensionFolders).toEqual([join(dir, "extensions", id, "1.0.0")]);

    const [row] = store.profileRows(profile.id);
    expect(row).toMatchObject({ state: "on", purgePending: false });
    expect(row?.dataRemovedAt).toEqual(expect.any(String));
    expect((await library.profileExtensions(profile.id)).running).toBe(true);

    await sessions.stop(profile.id);
    await sessions.launch(profile.id, { display: "visible" });
    expect(launches[1]?.removeExtensionData).toEqual([]);
  }, 60_000);

  it("launches a profile with no extension rows with empty lists", async () => {
    const profile = await profiles.create({ name: "plain", deviceProfileId: "dev-desktop" });
    await sessions.launch(profile.id, { display: "visible" });
    expect(launches[0]?.extensions).toEqual([]);
    expect(launches[0]?.removeExtensionData).toEqual([]);
  }, 60_000);
});
