// The extension routes of profile-extensions spec 2.13 through Fastify inject:
// stage, refusal, duplicate and commit for the three sources (D5, R3, D7), the
// error statuses, the per-profile routes (R15) and Remove from library (R13).
// The Web Store is a local fake update server on port 0.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { CoreApi, type CoreContext } from "../src/coreApi.ts";
import { extensionIdFromPublicKey } from "../src/extensionId.ts";
import { buildHttpApi } from "../src/httpApi.ts";
import { ExtensionStore } from "../src/extensionStore.ts";
import { ProfileOptionsStore } from "../src/profileOptionsStore.ts";
import { createWebStoreClient } from "../src/webStoreClient.ts";
import type { ExtensionLibrary, ExtensionSummary, ProfileExtensions, StagedExtension } from "../src/dto.ts";
import { buildCrx3, ecdsaKey, publisherKeyHash, rsaKey, type CrxKey } from "./support/crxFixture.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";
import { createTestLibrary, TEST_ENGINE_VERSION } from "./support/extensionLibraryFixture.ts";

const ENGINE = TEST_ENGINE_VERSION;
const storeKey = rsaKey();
const crxKey = rsaKey();
const publisher = ecdsaKey();
const storeId = extensionIdFromPublicKey(storeKey.publicKeyDer);
const crxId = extensionIdFromPublicKey(crxKey.publicKeyDer);

let dir: string;
let db: Db;
let profiles: SqliteProfileStore;
let server: Server;
let requests: URL[];
let storeAnswer: { status: number; version: string; crx: Buffer };
let app: FastifyInstance;

function crx(manifest: Record<string, unknown>, key: CrxKey, signedByStore = false): Buffer {
  const archive = buildExtensionZip(manifest, { "icon.png": "PNGDATA", "content.js": "1" });
  return buildCrx3(archive, { developer: key, ...(signedByStore ? { publisher } : {}) });
}

function multipart(bytes: Buffer): { payload: Buffer; headers: Record<string, string> } {
  const boundary = "----antidetect-test-boundary";
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ext.crx"\r\n`),
    Buffer.from("Content-Type: application/x-chrome-extension\r\n\r\n"),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

async function json<T>(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown): Promise<{ status: number; body: T }> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: response.statusCode, body: (response.body ? response.json() : undefined) as T };
}

async function commitStaged(staged: StagedExtension): Promise<ExtensionSummary> {
  const committed = await json<ExtensionSummary>("POST", `/api/extensions/stage/${staged.stageId}/commit`);
  expect(committed.status).toBe(200);
  return committed.body;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ext-api-"));
  db = openDatabase(join(dir, "app.db"));
  profiles = new SqliteProfileStore({ db, dataRoot: dir });
  const options = new ProfileOptionsStore(db);
  requests = [];
  storeAnswer = { status: 200, version: "5.0.0", crx: crx(mv3Manifest({ name: "Store one", version: "5.0.0" }), storeKey, true) };
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push(url);
    if (storeAnswer.status !== 200) return void response.writeHead(storeAnswer.status).end();
    if (url.searchParams.get("response") === "updatecheck") {
      const xml = `<gupdate protocol="2.0"><app appid="${storeId}" status="ok"><updatecheck codebase="https://example.invalid/a.crx" status="ok" version="${storeAnswer.version}"/></app></gupdate>`;
      return void response.writeHead(200).end(xml);
    }
    response.writeHead(200).end(storeAnswer.crx);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const webStore = createWebStoreClient({
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/service/update2/crx`,
  });
  const extensions = createTestLibrary({
    db,
    dir,
    profiles,
    options,
    deviceDb: { getConfig: () => sampleDesktopConfig() },
    webStore,
    publisherKeyHash: publisherKeyHash(publisher),
    runningSessions: () => [],
  });
  app = buildHttpApi(new CoreApi({ extensions } as unknown as CoreContext));
  await app.ready();
});

afterEach(async () => {
  await app.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("add from the three sources (D5, R3, D7)", () => {
  it("stages and commits a Web Store link through the update service with the engine's Chrome version", async () => {
    const staged = await json<StagedExtension>("POST", "/api/extensions/stage", {
      source: "store",
      ref: `https://chromewebstore.google.com/detail/store-one/${storeId}`,
    });
    expect(staged.status).toBe(200);
    expect(staged.body).toMatchObject({ source: "store", id: storeId, name: "Store one", version: "5.0.0", refusal: null, replacesId: null });
    expect(staged.body.reach).toMatchObject({ allSites: false });
    expect(requests[0]?.searchParams.get("prodversion")).toBe(ENGINE);
    expect(requests[0]?.searchParams.get("acceptformat")).toBe("crx3");

    const summary = await commitStaged(staged.body);
    expect(summary).toMatchObject({ id: storeId, source: "store", updateState: "current", iconUrl: null });
  });

  it("stages a multipart .crx, shows the warnings, and refuses it again once it is in the library", async () => {
    const bytes = crx(mv3Manifest({ name: "Crx one", permissions: ["privacy"], icons: { "128": "icon.png" } }), crxKey);
    const upload = multipart(bytes);
    const first = await app.inject({ method: "POST", url: "/api/extensions/stage", ...upload });
    expect(first.statusCode).toBe(200);
    const staged = first.json() as StagedExtension;
    expect(staged).toMatchObject({ source: "crx", id: crxId, refusal: null, permissions: ["privacy"] });
    expect(staged.warnings).toEqual([{ code: "privacy", message: "It can change the WebRTC IP policy of the profile." }]);
    const summary = await commitStaged(staged);
    expect(summary.iconUrl).toBe(`/api/extensions/${crxId}/icon`);

    const icon = await app.inject({ method: "GET", url: `/api/extensions/${crxId}/icon` });
    expect(icon.statusCode).toBe(200);
    expect(icon.headers["content-type"]).toBe("image/png");
    expect(icon.body).toBe("PNGDATA");

    const again = (await app.inject({ method: "POST", url: "/api/extensions/stage", ...multipart(bytes) })).json() as StagedExtension;
    expect(again.refusal?.code).toBe("already_in_library");
  });

  it("stages a folder path and refuses a Manifest V2 folder at commit", async () => {
    const good = join(dir, "src-good");
    await mkdir(good);
    await writeFile(join(good, "manifest.json"), JSON.stringify(mv3Manifest({ name: "Folder one" })));
    const staged = await json<StagedExtension>("POST", "/api/extensions/stage", { source: "folder", path: good });
    expect(staged.body).toMatchObject({ source: "folder", name: "Folder one", refusal: null });
    expect(staged.body.id).toMatch(/^[a-p]{32}$/);
    await commitStaged(staged.body);

    const old = join(dir, "src-mv2");
    await mkdir(old);
    await writeFile(join(old, "manifest.json"), JSON.stringify({ manifest_version: 2, name: "Old", version: "1" }));
    const refused = await json<StagedExtension>("POST", "/api/extensions/stage", { source: "folder", path: old });
    expect(refused.body.refusal).toEqual({
      code: "manifest_v2",
      message: "This extension uses Manifest V2. Chrome 141 runs Manifest V3 extensions only.",
    });
    const commit = await json<{ code: string }>("POST", `/api/extensions/stage/${refused.body.stageId}/commit`);
    expect(commit).toMatchObject({ status: 422, body: { code: "manifest_v2" } });

    const library = await json<ExtensionLibrary>("GET", "/api/extensions");
    expect(library.body.extensions.map((entry) => entry.name)).toEqual(["Folder one"]);
  });

  it("commits a proxy folder only with acceptRisks and refuses a bad acceptRisks body", async () => {
    const vpn = join(dir, "src-vpn");
    await mkdir(vpn);
    await writeFile(join(vpn, "manifest.json"), JSON.stringify(mv3Manifest({ name: "VPN", permissions: ["proxy"] })));
    const staged = await json<StagedExtension>("POST", "/api/extensions/stage", { source: "folder", path: vpn });
    expect(staged.body).toMatchObject({ refusal: null, risks: [{ code: "proxy_permission" }] });
    const url = `/api/extensions/stage/${staged.body.stageId}/commit`;

    expect(await json("POST", url)).toMatchObject({ status: 422, body: { code: "proxy_permission" } });
    expect(await json("POST", url, { acceptRisks: "proxy_permission" })).toMatchObject({ status: 422, body: { code: "invalid_input" } });
    const committed = await json<ExtensionSummary>("POST", url, { acceptRisks: ["proxy_permission"] });
    expect(committed).toMatchObject({ status: 200, body: { name: "VPN" } });
  });

  it("cancels a stage with 204", async () => {
    const staged = await json<StagedExtension>("POST", "/api/extensions/stage", { source: "store", ref: storeId });
    const cancel = await app.inject({ method: "DELETE", url: `/api/extensions/stage/${staged.body.stageId}` });
    expect(cancel.statusCode).toBe(204);
    expect((await json("POST", `/api/extensions/stage/${staged.body.stageId}/commit`)).status).toBe(404);
  });
});

describe("error statuses", () => {
  it("answers 422 for a bad store link and for a body with no source", async () => {
    expect((await json("POST", "/api/extensions/stage", { source: "store", ref: "https://example.com/x" })).status).toBe(422);
    expect((await json("POST", "/api/extensions/stage", { path: "/x" })).status).toBe(422);
  });

  it("answers 502 with the HTTP status when the Web Store fails", async () => {
    storeAnswer = { ...storeAnswer, status: 503 };
    const failed = await json<{ message: string; code: string; status: number }>("POST", "/api/extensions/stage", {
      source: "store",
      ref: storeId,
    });
    expect(failed.status).toBe(502);
    expect(failed.body).toMatchObject({ code: "web_store_failed", status: 503 });
    expect(failed.body.message).toBe("The Chrome Web Store answered HTTP 503.");
  });
});

describe("updates, groups, profiles and removal (D8, R9, R13, R15)", () => {
  async function addStore(): Promise<void> {
    const staged = await json<StagedExtension>("POST", "/api/extensions/stage", { source: "store", ref: storeId });
    await commitStaged(staged.body);
  }

  it("finds a store update that needs review and applies it only with acceptPermissions", async () => {
    await addStore();
    storeAnswer = {
      status: 200,
      version: "6.0.0",
      crx: crx(mv3Manifest({ name: "Store one", version: "6.0.0", permissions: ["tabs"] }), storeKey, true),
    };
    const checked = await json<ExtensionSummary>("POST", `/api/extensions/${storeId}/check-update`);
    expect(checked.body).toMatchObject({ updateState: "needs_review", availableVersion: "6.0.0", reviewPermissions: ["tabs"] });

    const refused = await json<{ code: string }>("POST", `/api/extensions/${storeId}/update`, {});
    expect(refused).toMatchObject({ status: 409, body: { code: "needs_review" } });
    const applied = await json<ExtensionSummary>("POST", `/api/extensions/${storeId}/update`, { acceptPermissions: true });
    expect(applied.body).toMatchObject({ version: "6.0.0", previousVersion: "5.0.0", updateState: "current" });

    const rolled = await json<ExtensionSummary>("POST", `/api/extensions/${storeId}/rollback`);
    expect(rolled.body).toMatchObject({ version: "5.0.0", previousVersion: "6.0.0" });
    const all = await json<ExtensionLibrary>("POST", "/api/extensions/check-updates", { staleOnly: true });
    expect(all.status).toBe(200);
  });

  it("replaces a .crx entry through a multipart upload", async () => {
    const first = (await app.inject({ method: "POST", url: "/api/extensions/stage", ...multipart(crx(mv3Manifest(), crxKey)) })).json();
    await commitStaged(first as StagedExtension);
    const upload = multipart(crx(mv3Manifest({ version: "2.0.0" }), crxKey));
    const staged = (await app.inject({ method: "POST", url: `/api/extensions/${crxId}/replace`, ...upload })).json() as StagedExtension;
    expect(staged).toMatchObject({ replacesId: crxId, refusal: null });
    expect(await commitStaged(staged)).toMatchObject({ version: "2.0.0", previousVersion: "1.0.0" });
  });

  it("returns the profile's launch set with id, version, source and origin, and marks a purge", async () => {
    await addStore();
    const group = await profiles.createGroup({ name: "g" });
    const profile = await profiles.create({ name: "p", deviceProfileId: "d", groupId: group.id });
    const assigned = await json<ExtensionSummary>("PUT", `/api/extensions/${storeId}/groups`, { groupIds: [group.id] });
    expect(assigned.body.usage).toEqual({
      allProfiles: false,
      groups: [{ id: group.id, name: "g" }],
      profiles: [{ id: profile.id, name: "p" }],
    });

    const view = await json<ProfileExtensions>("GET", `/api/profiles/${profile.id}/extensions`);
    expect(view.body).toMatchObject({
      profileId: profile.id,
      groupId: group.id,
      mobile: false,
      running: false,
      hideExtensions: true,
      launchSet: [{ id: storeId, name: "Store one", version: "5.0.0", source: "store", origin: "group" }],
      sharedSetWarning: null,
    });

    const own = await json<ProfileExtensions>("PUT", `/api/profiles/${profile.id}/extensions/${storeId}`, { state: "on" });
    expect(own.body.launchSet[0]?.origin).toBe("profile");
    const off = await json<ProfileExtensions>("PUT", `/api/profiles/${profile.id}/extensions/${storeId}`, { state: "off" });
    expect(off.body.launchSet).toEqual([]);
    expect((await json("PUT", `/api/profiles/${profile.id}/extensions/${storeId}`, { state: "maybe" })).status).toBe(422);

    const purge = await json<ProfileExtensions>("POST", `/api/profiles/${profile.id}/extensions/${storeId}/remove-data`);
    expect(purge.body.entries[0]).toMatchObject({ id: storeId, state: "off", purgePending: true });
  });

  it("saves allProfiles on the groups route, keeps it when absent and refuses a non-boolean", async () => {
    await addStore();
    const loose = await profiles.create({ name: "loose", deviceProfileId: "d" });
    const url = `/api/extensions/${storeId}/groups`;
    const saved = await json<ExtensionSummary>("PUT", url, { groupIds: [], allProfiles: true });
    expect(saved).toMatchObject({ status: 200, body: { usage: { allProfiles: true, groups: [], profiles: [{ id: loose.id }] } } });

    const kept = await json<ExtensionSummary>("PUT", url, { groupIds: [] });
    expect(kept.body.usage.allProfiles).toBe(true);
    const view = await json<ProfileExtensions>("GET", `/api/profiles/${loose.id}/extensions`);
    expect(view.body.launchSet).toMatchObject([{ id: storeId, origin: "all" }]);
    expect(view.body.entries[0]).toMatchObject({ state: "inherit", fromGroup: false, fromAllProfiles: true, effective: true });

    const refused = await json<{ code: string; message: string }>("PUT", url, { groupIds: [], allProfiles: "yes" });
    expect(refused).toMatchObject({ status: 422, body: { code: "invalid_input" } });
    expect(refused.body.message).toContain("allProfiles");
    expect(refused.body.message).toContain('{"groupIds":[...],"allProfiles":true}');
    const cleared = await json<ExtensionSummary>("PUT", url, { groupIds: [], allProfiles: false });
    expect(cleared.body.usage).toEqual({ allProfiles: false, groups: [], profiles: [] });
  });

  it("commits a new entry on All profiles and refuses allProfiles on a replacement or as a non-boolean", async () => {
    const upload = (bytes: Buffer, url: string) => app.inject({ method: "POST", url, ...multipart(bytes) });
    const bad = (await upload(crx(mv3Manifest(), crxKey), "/api/extensions/stage")).json() as StagedExtension;
    const notBoolean = await json<{ code: string }>("POST", `/api/extensions/stage/${bad.stageId}/commit`, { allProfiles: 1 });
    expect(notBoolean).toMatchObject({ status: 422, body: { code: "invalid_input" } });

    const committed = await json<ExtensionSummary>("POST", `/api/extensions/stage/${bad.stageId}/commit`, { allProfiles: true });
    expect(committed).toMatchObject({ status: 200, body: { id: crxId, usage: { allProfiles: true } } });

    const replace = (await upload(crx(mv3Manifest({ version: "2.0.0" }), crxKey), `/api/extensions/${crxId}/replace`)).json() as StagedExtension;
    const refused = await json<{ code: string }>("POST", `/api/extensions/stage/${replace.stageId}/commit`, { allProfiles: false });
    expect(refused).toMatchObject({ status: 422, body: { code: "all_profiles_on_replace" } });
    expect(await commitStaged(replace)).toMatchObject({ version: "2.0.0", usage: { allProfiles: true } });
  });

  it("removes from the library with the data box and answers 404 for the entry afterwards", async () => {
    await addStore();
    const profile = await profiles.create({ name: "p", deviceProfileId: "d" });
    await json("PUT", `/api/profiles/${profile.id}/extensions/${storeId}`, { state: "on" });
    const removed = await app.inject({ method: "DELETE", url: `/api/extensions/${storeId}?removeData=true` });
    expect(removed.statusCode).toBe(204);
    expect((await json<ExtensionLibrary>("GET", "/api/extensions")).body.extensions).toEqual([]);
    expect((await json("POST", `/api/extensions/${storeId}/rollback`)).status).toBe(404);
    expect(new ExtensionStore(db).pendingPurges(profile.id)).toEqual([storeId]);
  });
});
