// The update check and apply of profile-extensions spec 2.9: one caller per
// stale entry (D8), a review for added permissions (R9), and a plain update.
// The Web Store answers come from a local fake update server.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type Db } from "@antidetect/profiles";
import { extensionIdFromPublicKey } from "../src/extensionId.ts";
import { createExtensionStager } from "../src/extensionStager.ts";
import { createStagingArea } from "../src/extensionStaging.ts";
import { ExtensionStore, extensionFacts } from "../src/extensionStore.ts";
import { readExtensionManifest } from "../src/extensionManifest.ts";
import { createExtensionUpdates, type ExtensionUpdates } from "../src/extensionUpdates.ts";
import { createWebStoreClient } from "../src/webStoreClient.ts";
import { buildCrx3, ecdsaKey, publisherKeyHash, rsaKey } from "./support/crxFixture.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";

const ENGINE = "141.0.7390.54";
const developer = rsaKey();
const publisher = ecdsaKey();
const id = extensionIdFromPublicKey(developer.publicKeyDer);

let dir: string;
let db: Db;
let store: ExtensionStore;
let server: Server;
let requests: URL[];
let served: { version: string; crx: Buffer };
let updates: ExtensionUpdates;
let clock: Date;

function storeCrx(manifest: Record<string, unknown>): Buffer {
  return buildCrx3(buildExtensionZip(manifest), { developer, publisher });
}

function updateXml(version: string): string {
  return `<?xml version="1.0"?><gupdate protocol="2.0"><app appid="${id}" status="ok"><updatecheck codebase="https://example.invalid/x.crx" status="ok" version="${version}"/></app></gupdate>`;
}

async function seedEntry(manifest: Record<string, unknown>): Promise<void> {
  const libraryDir = join(dir, "extensions");
  const staging = createStagingArea({ root: join(libraryDir, ".staging") });
  served = { version: String(manifest.version), crx: storeCrx(manifest) };
  const stager = createExtensionStager({
    staging,
    webStore: createWebStoreClient({ baseUrl: baseUrl() }),
    engineChromeVersion: () => ENGINE,
    publisherKeyHash: publisherKeyHash(publisher),
  });
  const staged = await stager.stageStoreId(id);
  await mkdir(join(libraryDir, id), { recursive: true });
  await rename(staged.packageDir, join(libraryDir, id, served.version));
  await staging.remove(staged.stageId);
  store.insert(id, "store", served.version, extensionFacts(staged.facts!), "2026-11-20T10:00:00.000Z");
}

function baseUrl(): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/service/update2/crx`;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ext-updates-"));
  db = openDatabase(join(dir, "app.db"));
  store = new ExtensionStore(db);
  requests = [];
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push(url);
    if (url.searchParams.get("response") === "updatecheck") {
      response.writeHead(200, { "content-type": "text/xml" }).end(updateXml(served.version));
    } else {
      response.writeHead(200, { "content-type": "application/x-chrome-extension" }).end(served.crx);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  clock = new Date("2026-11-23T10:00:00.000Z");
  const libraryDir = join(dir, "extensions");
  const staging = createStagingArea({ root: join(libraryDir, ".staging") });
  const webStore = createWebStoreClient({ baseUrl: baseUrl() });
  updates = createExtensionUpdates({
    store,
    staging,
    stager: createExtensionStager({
      staging,
      webStore,
      engineChromeVersion: () => ENGINE,
      publisherKeyHash: publisherKeyHash(publisher),
    }),
    webStore,
    engineChromeVersion: () => ENGINE,
    install: async (extensionId, version, packageDir) => {
      await mkdir(join(libraryDir, extensionId), { recursive: true });
      await rename(packageDir, join(libraryDir, extensionId, version));
    },
    sweepFolders: async () => {},
    versionDir: (extensionId, version) => join(libraryDir, extensionId, version),
    now: () => clock,
  });
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  await rm(dir, { recursive: true, force: true });
});

function updateChecks(): URL[] {
  return requests.filter((url) => url.searchParams.get("response") === "updatecheck");
}

describe("extension updates", () => {
  it("checks a stale entry once when two callers run at the same time (D8)", async () => {
    await seedEntry(mv3Manifest({ version: "1.0.0" }));
    served = { version: "1.1.0", crx: storeCrx(mv3Manifest({ version: "1.1.0" })) };
    const outcomes = await Promise.all([
      updates.checkOne(id, { staleOnly: true }),
      updates.checkOne(id, { staleOnly: true }),
    ]);
    expect(outcomes.sort()).toEqual(["available", "skipped"]);
    expect(updateChecks()).toHaveLength(1);
    expect(updateChecks()[0]?.searchParams.get("prodversion")).toBe(ENGINE);
    expect(updateChecks()[0]?.searchParams.get("x")).toBe(`id=${id}&v=1.0.0&uc`);
    expect(store.get(id)).toMatchObject({ availableVersion: "1.1.0", reviewPermissions: null, lastCheckedAt: clock.toISOString() });

    // Within 24 hours the stale check skips; an explicit check runs.
    clock = new Date(clock.getTime() + 60_000);
    expect(await updates.checkOne(id, { staleOnly: true })).toBe("skipped");
    expect(await updates.checkOne(id, { staleOnly: false })).toBe("available");
  });

  it("applies an update that adds no permission with one call", async () => {
    await seedEntry(mv3Manifest({ version: "1.0.0" }));
    served = { version: "1.1.0", crx: storeCrx(mv3Manifest({ version: "1.1.0" })) };
    await updates.checkOne(id, { staleOnly: false });
    await updates.apply(id, { acceptPermissions: false });
    expect(store.get(id)).toMatchObject({ version: "1.1.0", previousVersion: "1.0.0", availableVersion: null });
  });

  it("holds an update that adds a host permission until the user accepts it (R9)", async () => {
    await seedEntry(mv3Manifest({ version: "1.0.0", host_permissions: ["https://a.example/*"] }));
    const next = mv3Manifest({ version: "2.0.0", host_permissions: ["https://a.example/*", "https://b.example/*"] });
    served = { version: "2.0.0", crx: storeCrx(next) };
    await updates.checkAll({ staleOnly: true });
    expect(store.get(id)).toMatchObject({ version: "1.0.0", availableVersion: "2.0.0", reviewPermissions: ["https://b.example/*"] });

    await expect(updates.apply(id, { acceptPermissions: false })).rejects.toMatchObject({ statusCode: 409, code: "needs_review" });
    expect(store.get(id)?.version).toBe("1.0.0");

    await updates.apply(id, { acceptPermissions: true });
    expect(store.get(id)).toMatchObject({ version: "2.0.0", previousVersion: "1.0.0", hostPermissions: next.host_permissions });
    expect((await readExtensionManifest(join(dir, "extensions", id, "2.0.0"))).key).not.toBeNull();
    expect(await readdir(join(dir, "extensions", ".staging"))).toEqual([]);
  });

  it("refuses to apply when no update is available", async () => {
    await seedEntry(mv3Manifest({ version: "1.0.0" }));
    await expect(updates.apply(id, { acceptPermissions: true })).rejects.toMatchObject({ code: "no_update" });
  });
});
