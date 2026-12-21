// The extension lifecycle port of the MCP tools (extension-automation spec 2.8,
// D14, D15) on a stopped profile and on a running fake engine. The port reads
// the switch from profile_options, writes the profile rows of the Extensions
// screen and loads or unloads the extension in a running engine.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultProfileOptions, type ExtensionEntry } from "@antidetect/contracts";
import { createEngineHost } from "@antidetect/engine-host";
import { fakeLoadedExtensions, sampleDesktopConfig } from "@antidetect/fake-engine";
import type { ExtensionLifecyclePort } from "@antidetect/mcp";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import type { DeviceDb } from "../src/deviceDb.ts";
import type { ExtensionLibraryService } from "../src/extensionLibrary.ts";
import { extensionLifecycle } from "../src/extensionLifecycle.ts";
import { ExtensionStore } from "../src/extensionStore.ts";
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

const WALLET = mv3Manifest({
  name: "Wallet",
  action: { default_title: "Open wallet", default_popup: "popup.html" },
  background: { service_worker: "worker.js" },
  options_ui: { page: "options.html" },
  side_panel: { default_path: "panel.html" },
  commands: { unlock: { description: "Unlock", suggested_key: { default: "Ctrl+Shift+U" } } },
  permissions: ["storage"],
  host_permissions: ["https://example.com/*"],
});

let dir: string;
let db: Db;
let store: ExtensionStore;
let profiles: SqliteProfileStore;
let options: ProfileOptionsStore;
let library: ExtensionLibraryService;
let sessions: SessionManager;
let port: ExtensionLifecyclePort;

function start(engineArgs: string[] = []): void {
  library = createTestLibrary({ db, dir, profiles, store, options, deviceDb, runningSessions: () => sessions.listActive() });
  sessions = createSessionManager({
    engineHost: createEngineHost({ engineArgs }),
    profiles,
    deviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: (profileId) => options.get(profileId),
    extensionsFor: (profileId, version) => library.launchExtensions(profileId, version),
    onRemovedExtensionData: (profileId, ids) => library.removedExtensionData(profileId, ids),
  });
  port = extensionLifecycle({
    library,
    optionsFor: (profileId) => options.get(profileId),
    session: (profileId) => sessions.get(profileId),
    libraryDir: join(dir, "extensions"),
  });
}

async function newProfile(name: string, extensions: boolean, groupId?: string): Promise<string> {
  const id = (await profiles.create({ name, deviceProfileId: "dev-desktop", ...(groupId ? { groupId } : {}) })).id;
  const defaults = defaultProfileOptions();
  options.set(id, { ...defaults, automation: { ...defaults.automation, extensions } });
  return id;
}

async function crxFile(manifest: Record<string, unknown>, name = "wallet.crx"): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, buildCrx3(buildExtensionZip(manifest), { developer: rsaKey() }));
  return path;
}

async function engineIds(profileId: string): Promise<string[]> {
  return (await fakeLoadedExtensions(sessions.get(profileId)!.socketPath!)).map((extension) => extension.id);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ext-lifecycle-"));
  db = openDatabase(join(dir, "app.db"));
  store = new ExtensionStore(db);
  profiles = new SqliteProfileStore({ db, dataRoot: dir });
  options = new ProfileOptionsStore(db);
});

afterEach(async () => {
  await sessions.stopAll();
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("the switch gates every lifecycle call (D1)", () => {
  it("refuses each call with extension_automation_off on a stopped and a running profile, and writes no row", async () => {
    start();
    const profileId = await newProfile("Off", false);
    const source = await crxFile(WALLET);
    for (const running of [false, true]) {
      if (running) await sessions.launch(profileId);
      const off = { code: "extension_automation_off" };
      await expect(port.list(profileId)).rejects.toMatchObject(off);
      await expect(port.install(profileId, source)).rejects.toMatchObject(off);
      await expect(port.setEnabled(profileId, "a".repeat(32), true)).rejects.toMatchObject(off);
      await expect(port.removeData(profileId, "a".repeat(32))).rejects.toMatchObject(off);
    }
    expect(store.list()).toEqual([]);
  }, 60_000);
});

describe("a stopped profile (D14)", () => {
  it("installs, lists, turns off, turns on and clears the data from the manifest and the rows", async () => {
    start();
    const profileId = await newProfile("Stopped", true);

    const installed = await port.install(profileId, await crxFile(WALLET));

    const id = installed.entry.id;
    expect(installed.permissions).toEqual(["storage", "https://example.com/*"]);
    const expected: ExtensionEntry = {
      id,
      name: "Wallet",
      version: "1.0.0",
      manifestVersion: 3,
      action: { title: "Open wallet", popup: true },
      sidePanel: true,
      worker: true,
      optionsPage: true,
      commands: [{ name: "unlock", description: "Unlock", shortcut: "Ctrl+Shift+U" }],
      siteAccess: null,
      loaded: false,
      inLaunchSet: true,
      source: "profile",
    };
    expect(installed.entry).toEqual(expected);
    expect(await port.list(profileId)).toEqual([expected]);
    expect(store.profileRows(profileId)).toMatchObject([{ extensionId: id, state: "on" }]);

    expect(await port.setEnabled(profileId, id, false)).toEqual({ ...expected, inLaunchSet: false, source: null });
    expect(await port.list(profileId)).toEqual([]);
    expect(await port.setEnabled(profileId, id, true)).toEqual(expected);

    expect(await port.removeData(profileId, id)).toEqual({ removesAt: "next_launch" });
    expect(store.pendingPurges(profileId)).toEqual([id]);
  });

  it("lists a group extension with source group", async () => {
    start();
    const group = await profiles.createGroup({ name: "Wallets" });
    const profileId = await newProfile("Member", true, group.id);
    const other = await newProfile("Installer", true);
    const { entry } = await port.install(other, await crxFile(WALLET));
    await library.setGroups(entry.id, [group.id]);

    expect(await port.list(profileId)).toMatchObject([{ id: entry.id, inLaunchSet: true, source: "group", loaded: false }]);
  });

  it("answers extension_not_in_library for an unknown id and the stage code for a refused package", async () => {
    start();
    const profileId = await newProfile("Refused", true);
    const unknown = { code: "extension_not_in_library" };
    await expect(port.setEnabled(profileId, "b".repeat(32), true)).rejects.toMatchObject(unknown);
    await expect(port.removeData(profileId, "b".repeat(32))).rejects.toMatchObject(unknown);
    const mv2 = await crxFile({ manifest_version: 2, name: "Old", version: "1.0.0" }, "old.crx");
    await expect(port.install(profileId, mv2)).rejects.toMatchObject({ code: "manifest_v2" });
    const vpn = await crxFile({ manifest_version: 3, name: "VPN", version: "1.0.0", permissions: ["proxy"] }, "vpn.crx");
    await expect(port.install(profileId, vpn)).rejects.toMatchObject({
      code: "proxy_permission",
      message: expect.stringContaining("Only a person accepts this risk"),
    });
    await expect(port.install(profileId, "not a store link")).rejects.toMatchObject({ code: "invalid_store_ref" });
    expect(store.list()).toEqual([]);
  });

  it("gives an entry already in the library the on row of this profile only", async () => {
    start();
    const first = await newProfile("First", true);
    const second = await newProfile("Second", true);
    const source = await crxFile(WALLET);
    const { entry } = await port.install(first, source);

    const again = await port.install(second, source);

    expect(again.entry).toMatchObject({ id: entry.id, inLaunchSet: true, source: "profile" });
    expect(store.list()).toHaveLength(1);
    expect(store.profileRows(second)).toMatchObject([{ extensionId: entry.id, state: "on" }]);
  });
});

describe("a running profile (D14, D15)", () => {
  it("loads an installed extension, unloads it when turned off and loads it again when turned on", async () => {
    start();
    const profileId = await newProfile("Runner", true);
    await sessions.launch(profileId);

    const { entry } = await port.install(profileId, await crxFile(WALLET));

    expect(entry).toMatchObject({ name: "Wallet", loaded: true, inLaunchSet: true, source: "profile" });
    expect(entry.siteAccess).not.toBeNull();
    expect(await engineIds(profileId)).toEqual([entry.id]);

    const off = await port.setEnabled(profileId, entry.id, false);
    expect(off).toMatchObject({ loaded: false, inLaunchSet: false, source: null });
    expect(await engineIds(profileId)).toEqual([]);

    const on = await port.setEnabled(profileId, entry.id, true);
    expect(on).toMatchObject({ loaded: true, inLaunchSet: true, source: "profile" });
    expect(await engineIds(profileId)).toEqual([entry.id]);
  }, 60_000);

  it("answers engine_without_extension_automation on an engine without the methods (R4)", async () => {
    start(["--fake-engine-no-extension-automation"]);
    const profileId = await newProfile("Old engine", true);
    await sessions.launch(profileId);
    const missing = { code: "engine_without_extension_automation" };
    await expect(port.list(profileId)).rejects.toMatchObject(missing);
    await expect(port.install(profileId, await crxFile(WALLET))).rejects.toMatchObject(missing);
    await expect(port.setEnabled(profileId, "c".repeat(32), false)).rejects.toMatchObject(missing);
    await expect(port.removeData(profileId, "c".repeat(32))).rejects.toMatchObject(missing);
  }, 60_000);

  it("answers unload_failed when the engine refuses the unload (D15)", async () => {
    start(["--fake-engine-fail-extension-unload"]);
    const profileId = await newProfile("Refused unload", true);
    await sessions.launch(profileId);
    const { entry } = await port.install(profileId, await crxFile(WALLET));
    expect(entry.loaded).toBe(true);

    await expect(port.setEnabled(profileId, entry.id, false)).rejects.toMatchObject({
      code: "unload_failed",
      message: `the fake engine refuses to unload ${entry.id}`,
    });
    expect(await engineIds(profileId)).toEqual([entry.id]);
  }, 60_000);
});
