// Managed settings per extension (extension-settings spec 2.5 to 2.8; R5, R9,
// R10 and the core half of R7) through the routes, the session manager and the
// reference fake engine. Each engine is a child process on a temp socket.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import type { ExtensionManagedSettings } from "@antidetect/contracts";
import { createEngineHost, type EngineClient, type EngineHost, type EngineLaunchOptions } from "@antidetect/engine-host";
import { fakeExtensionPolicy, NO_EXTENSION_POLICY_SWITCH, sampleDesktopConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { CoreApi, type CoreContext } from "../src/coreApi.ts";
import type { DeviceDb } from "../src/deviceDb.ts";
import { extensionIdFromPublicKey } from "../src/extensionId.ts";
import type { ExtensionLibraryService } from "../src/extensionLibrary.ts";
import { ENGINE_WITHOUT_EXTENSION_POLICY } from "../src/extensionLiveLoad.ts";
import { EXTENSION_POLICY_FILE } from "../src/extensionPolicyFile.ts";
import { ExtensionStore } from "../src/extensionStore.ts";
import { buildHttpApi } from "../src/httpApi.ts";
import { ProfileOptionsStore } from "../src/profileOptionsStore.ts";
import { createSessionManager, type SessionManager } from "../src/sessionManager.ts";
import { buildCrx3, rsaKey, type CrxKey } from "./support/crxFixture.ts";
import { createTestLibrary } from "./support/extensionLibraryFixture.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";

const deviceDb: DeviceDb = {
  getConfig: () => sampleDesktopConfig(),
  getRow: () => null,
  listRows: () => [],
  close: () => {},
};

const SCHEMA = {
  type: "object",
  properties: {
    disableInstallHelp: { type: "boolean", title: "Hide the help page" },
    theme: { type: "string" },
  },
};

const helperKey = rsaKey();
const HELPER_ID = extensionIdFromPublicKey(helperKey.publicKeyDer);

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
// The method of each recorded engine call, per profile, in send order.
let engineCalls: string[];

function recordCalls(client: EngineClient): void {
  const call = client.call.bind(client);
  client.call = ((method: string, params: unknown) => {
    if (method === "loadExtensions" || method === "setExtensionPolicy") engineCalls.push(method);
    return call(method as never, params as never);
  }) as EngineClient["call"];
}

async function startCore(engineArgs: string[] = []): Promise<void> {
  const fakeHost = createEngineHost({ engineArgs });
  const engineHost: EngineHost = {
    async launch(launchOptions) {
      launches.push(launchOptions);
      const process = await fakeHost.launch(launchOptions);
      recordCalls(process.client);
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
    settingsDefaults: { [HELPER_ID]: { disableInstallHelp: true } },
    log: () => {},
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

async function send<T>(method: "GET" | "POST" | "PUT", url: string, payload?: unknown): Promise<Reply<T>> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: response.statusCode, body: response.json() as T };
}

// withSchema false builds an extension with no storage.managed_schema.
async function stageExtension(name: string, key: CrxKey, withSchema = true): Promise<{ stageId: string; id: string }> {
  const manifest = mv3Manifest({ name, ...(withSchema ? { storage: { managed_schema: "schema.json" } } : {}) });
  const files: Record<string, string> = withSchema ? { "schema.json": JSON.stringify(SCHEMA) } : {};
  const bytes = buildCrx3(buildExtensionZip(manifest, files), { developer: key });
  const staged = await library.stage({ source: "crx", bytes, fileName: null });
  return { stageId: staged.stageId, id: staged.id! };
}

async function addToLibrary(name: string, key: CrxKey, withSchema = true): Promise<string> {
  const staged = await stageExtension(name, key, withSchema);
  await library.commit(staged.stageId);
  return staged.id;
}

function putSettings(id: string, settings: unknown): Promise<Reply<ExtensionManagedSettings & { code?: string; message?: string }>> {
  return send("PUT", `/api/extensions/${id}/managed-settings`, { settings });
}

async function profileWith(extensionId: string, name = "p"): Promise<{ id: string; userDataDir: string }> {
  const profile = await profiles.create({ name, deviceProfileId: "dev-desktop" });
  await library.setProfileState(profile.id, extensionId, "on");
  return { id: profile.id, userDataDir: profile.userDataDir };
}

function socketOf(profileId: string): string {
  const socket = sessions.get(profileId)?.socketPath;
  if (!socket) throw new Error(`profile ${profileId} has no engine socket`);
  return socket;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ext-settings-"));
  db = openDatabase(join(dir, "app.db"));
  store = new ExtensionStore(db);
  profiles = new SqliteProfileStore({ db, dataRoot: dir });
  launches = [];
  engineCalls = [];
});

afterEach(async () => {
  await app.close();
  await sessions.stopAll();
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("the managed_settings column (2.5)", () => {
  it("reaches a database made before the column", async () => {
    await startCore();
    const oldPath = join(dir, "old.db");
    const old = new Database(oldPath);
    old.exec(`CREATE TABLE extensions (id TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL, version TEXT NOT NULL,
      manifest_version INTEGER NOT NULL, added_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    old.close();
    const migrated = openDatabase(oldPath);
    try {
      const column = (migrated.prepare("PRAGMA table_info(extensions)").all() as { name: string; notnull: number }[]).find(
        (column) => column.name === "managed_settings",
      );
      expect(column).toMatchObject({ name: "managed_settings", notnull: 0 });
    } finally {
      migrated.close();
    }
  });
});

describe("GET and PUT /api/extensions/:id/managed-settings (2.5, 2.6, 2.8, R5)", () => {
  it("answers the schema, the defaults and the effective settings", async () => {
    await startCore();
    const id = await addToLibrary("Helper", helperKey);

    const read = await send<ExtensionManagedSettings>("GET", `/api/extensions/${id}/managed-settings`);

    expect(read.status).toBe(200);
    expect(read.body).toEqual({
      extensionId: id,
      schema: SCHEMA,
      defaults: { disableInstallHelp: true },
      user: null,
      effective: { disableInstallHelp: true },
    });
  });

  it("puts the user's values on top, drops a null key and resets with null", async () => {
    await startCore();
    const id = await addToLibrary("Helper", helperKey);

    const written = await putSettings(id, { theme: "dark", disableInstallHelp: false });
    expect(written.status).toBe(200);
    expect(written.body).toMatchObject({
      user: { theme: "dark", disableInstallHelp: false },
      effective: { theme: "dark", disableInstallHelp: false },
      liveApply: [],
    });

    const dropped = await putSettings(id, { disableInstallHelp: null });
    expect(dropped.body.effective).toEqual({});
    expect(store.managedSettings(id)).toEqual({ disableInstallHelp: null });

    const reset = await putSettings(id, null);
    expect(reset.status).toBe(200);
    expect(reset.body).toMatchObject({ user: null, effective: { disableInstallHelp: true } });
    expect(store.managedSettings(id)).toBeNull();
  });

  it("refuses an unknown key and a wrong type with 422 and names the key", async () => {
    await startCore();
    const id = await addToLibrary("Helper", helperKey);

    const unknown = await putSettings(id, { other: 1 });
    expect(unknown.status).toBe(422);
    expect(unknown.body.code).toBe("invalid_managed_settings");
    expect(unknown.body.message).toContain('key "other"');

    const wrongType = await putSettings(id, { disableInstallHelp: "yes" });
    expect(wrongType.status).toBe(422);
    expect(wrongType.body.message).toContain('key "disableInstallHelp" takes a value of type boolean');

    expect((await putSettings(id, [])).status).toBe(422);
    expect(store.managedSettings(id)).toBeNull();
  });

  it("refuses every write for an extension with no managed schema and ignores its defaults", async () => {
    await startCore();
    const id = await addToLibrary("Helper", helperKey, false);

    const read = await send<ExtensionManagedSettings>("GET", `/api/extensions/${id}/managed-settings`);
    expect(read.body).toMatchObject({ schema: null, defaults: { disableInstallHelp: true }, effective: {} });

    const refused = await putSettings(id, { disableInstallHelp: false });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("no_managed_schema");

    const reset = await putSettings(id, null);
    expect(reset.status).toBe(422);
    expect(reset.body.code).toBe("no_managed_schema");
  });

  it("answers 404 for an id that is not in the library", async () => {
    await startCore();
    expect((await send("GET", `/api/extensions/${"a".repeat(32)}/managed-settings`)).status).toBe(404);
  });
});

describe("the launch file and switch (2.7, R9)", () => {
  it("writes extension-policy.json and passes the switch when an extension has settings", async () => {
    await startCore();
    const id = await addToLibrary("Helper", helperKey);
    const profile = await profileWith(id);

    await sessions.launch(profile.id);

    const path = join(profile.userDataDir, EXTENSION_POLICY_FILE);
    expect(launches[0]?.extensionPolicyPath).toBe(path);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ [id]: { disableInstallHelp: true } });
    expect(await fakeExtensionPolicy(socketOf(profile.id))).toMatchObject({
      switchPath: path,
      launchPolicy: { [id]: { disableInstallHelp: true } },
    });
  }, 60_000);

  it("passes no switch and removes an old file when no extension has settings", async () => {
    await startCore();
    const id = await addToLibrary("Helper", helperKey, false);
    const profile = await profileWith(id);
    const stale = join(profile.userDataDir, EXTENSION_POLICY_FILE);
    await mkdir(profile.userDataDir, { recursive: true });
    await writeFile(stale, "{}");

    await sessions.launch(profile.id);

    expect(launches[0]?.extensionPolicyPath).toBeUndefined();
    expect(existsSync(stale)).toBe(false);
    expect((await fakeExtensionPolicy(socketOf(profile.id))).switchPath).toBeNull();
  }, 60_000);
});

describe("the live paths (2.7, R7 core half, R10)", () => {
  it("sends the settings before loadExtensions of a live load", async () => {
    await startCore();
    const profile = await profiles.create({ name: "running", deviceProfileId: "dev-desktop" });
    await sessions.launch(profile.id);
    const staged = await stageExtension("Helper", helperKey);
    await library.commit(staged.stageId);

    const state = await send<{ liveLoad: { status: string }[] }>("PUT", `/api/profiles/${profile.id}/extensions/${staged.id}`, {
      state: "on",
    });

    expect(state.body.liveLoad).toMatchObject([{ status: "loaded" }]);
    expect(engineCalls).toEqual(["setExtensionPolicy", "loadExtensions"]);
    expect((await fakeExtensionPolicy(socketOf(profile.id))).policy).toEqual({ [staged.id]: { disableInstallHelp: true } });
  }, 60_000);

  it("keeps an extension with settings out of a live load on an engine without the method", async () => {
    await startCore([NO_EXTENSION_POLICY_SWITCH]);
    const profile = await profiles.create({ name: "running", deviceProfileId: "dev-desktop" });
    await sessions.launch(profile.id);
    const staged = await stageExtension("Helper", helperKey);
    await library.commit(staged.stageId);

    const state = await send<{ liveLoad: { status: string; message: string | null }[] }>(
      "PUT",
      `/api/profiles/${profile.id}/extensions/${staged.id}`,
      { state: "on" },
    );

    expect(state.body.liveLoad).toMatchObject([{ status: "needs_restart", message: ENGINE_WITHOUT_EXTENSION_POLICY }]);
    expect(engineCalls).toEqual(["setExtensionPolicy"]);
  }, 60_000);

  it("sends no settings before the load of an extension that has none", async () => {
    await startCore();
    const profile = await profiles.create({ name: "running", deviceProfileId: "dev-desktop" });
    await sessions.launch(profile.id);
    const id = await addToLibrary("Plain", rsaKey(), false);

    await send("PUT", `/api/profiles/${profile.id}/extensions/${id}`, { state: "on" });

    expect(engineCalls).toEqual(["loadExtensions"]);
  }, 60_000);

  it("sends a write to each running profile that holds the extension, and to no other", async () => {
    await startCore();
    const id = await addToLibrary("Helper", helperKey);
    const holder = await profileWith(id, "holder");
    const other = await profiles.create({ name: "other", deviceProfileId: "dev-desktop" });
    await sessions.launch(holder.id);
    await sessions.launch(other.id);

    const written = await putSettings(id, { theme: "dark" });

    expect(written.body.liveApply).toEqual([
      { profileId: holder.id, profileName: "holder", extensionId: id, status: "applied", message: null },
    ]);
    expect(await fakeExtensionPolicy(socketOf(holder.id))).toMatchObject({
      calls: [{ [id]: { disableInstallHelp: true, theme: "dark" } }],
      policy: { [id]: { disableInstallHelp: true, theme: "dark" } },
    });
    expect((await fakeExtensionPolicy(socketOf(other.id))).calls).toEqual([]);

    const reset = await putSettings(id, { disableInstallHelp: null });
    expect(reset.body.liveApply).toMatchObject([{ status: "applied" }]);
    expect((await fakeExtensionPolicy(socketOf(holder.id))).policy).toEqual({});
  }, 60_000);

  it("answers needs_restart for an engine without the method", async () => {
    await startCore([NO_EXTENSION_POLICY_SWITCH]);
    const id = await addToLibrary("Helper", helperKey);
    const holder = await profileWith(id, "holder");
    await sessions.launch(holder.id);

    const written = await putSettings(id, { theme: "dark" });

    expect(written.status).toBe(200);
    expect(written.body.liveApply).toEqual([
      { profileId: holder.id, profileName: "holder", extensionId: id, status: "needs_restart", message: ENGINE_WITHOUT_EXTENSION_POLICY },
    ]);
    expect(store.managedSettings(id)).toEqual({ theme: "dark" });
  }, 60_000);
});
