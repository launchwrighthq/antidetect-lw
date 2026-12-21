// The stager of the three sources (profile-extensions spec 2.3, 2.6 to 2.8, D2, R5, D6, R7, D7, R8).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extensionIdFromPublicKey } from "../src/extensionId.ts";
import { ExtensionInputError } from "../src/extensionRefusal.ts";
import { createExtensionStager, type ExtensionStager } from "../src/extensionStager.ts";
import { createStagingArea, type StagingArea } from "../src/extensionStaging.ts";
import { WebStoreHttpError, createWebStoreClient, type WebStoreClient } from "../src/webStoreClient.ts";
import { buildCrx2, buildCrx3, ecdsaKey, publisherKeyHash, rsaKey, type CrxKey } from "./support/crxFixture.ts";
import { buildExtensionZip, buildZip, mv3Manifest } from "./support/zipFixture.ts";

const ENGINE = "141.0.7390.54";
const developer = rsaKey();
const publisher = ecdsaKey();
const storeId = extensionIdFromPublicKey(developer.publicKeyDer);

let parent: string;
let stagingRoot: string;
let staging: StagingArea;
let downloads: { id: string; prodversion: string }[];
let storePackages: Map<string, Buffer>;

const fakeWebStore: WebStoreClient = {
  async download(id, prodversion) {
    downloads.push({ id, prodversion });
    const bytes = storePackages.get(id);
    if (!bytes) throw new WebStoreHttpError(404, id);
    return bytes;
  },
  async latestVersion() {
    return null;
  },
};

function stager(webStore: WebStoreClient = fakeWebStore): ExtensionStager {
  return createExtensionStager({
    staging,
    webStore,
    engineChromeVersion: () => ENGINE,
    publisherKeyHash: publisherKeyHash(publisher),
  });
}

function storeCrx(manifest: Record<string, unknown>, key: CrxKey = developer, signedByStore = true): Buffer {
  return buildCrx3(buildExtensionZip(manifest, { "content.js": "1" }), {
    developer: key,
    ...(signedByStore ? { publisher } : {}),
  });
}

async function writeFolder(dir: string, manifest: Record<string, unknown>): Promise<string> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest));
  return dir;
}

async function manifestOf(packageDir: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(packageDir, "manifest.json"), "utf8")) as Record<string, unknown>;
}

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), "antidetect-stager-test-"));
  stagingRoot = join(parent, "extensions", ".staging");
  staging = createStagingArea({ root: stagingRoot });
  downloads = [];
  storePackages = new Map();
});
afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

describe("stageStore", () => {
  it("stages a store package with the store id as id and manifest key (D2)", async () => {
    storePackages.set(
      storeId,
      storeCrx(mv3Manifest({ name: "Wallet", content_scripts: [{ matches: ["<all_urls>"], js: ["content.js"] }] })),
    );
    const staged = await stager().stageStore(`https://chromewebstore.google.com/detail/wallet/${storeId}`);
    expect(downloads).toEqual([{ id: storeId, prodversion: ENGINE }]);
    expect(staged).toMatchObject({ source: "store", id: storeId, refusal: null, warnings: [] });
    expect(staged.facts?.name).toBe("Wallet");
    expect(staged.reach?.allSites).toBe(true);
    expect((await manifestOf(staged.packageDir)).key).toBe(developer.publicKeyDer.toString("base64"));
    expect(await stager().readStaged(staged.stageId)).toEqual(staged);
  });

  it("refuses a store package without the publisher proof and records it (R7)", async () => {
    storePackages.set(storeId, storeCrx(mv3Manifest(), developer, false));
    const staged = await stager().stageStoreId(storeId);
    expect(staged.refusal).toEqual({ code: "not_store_signed", message: "The download is not signed by the Chrome Web Store." });
    const stageJson = JSON.parse(await readFile(join(stagingRoot, staged.stageId, "stage.json"), "utf8")) as {
      meta: { staged: { refusal: unknown } };
    };
    expect(stageJson.meta.staged.refusal).toEqual(staged.refusal);
  });

  it("refuses a store package whose id is not the requested id", async () => {
    const otherId = "a".repeat(32);
    storePackages.set(otherId, storeCrx(mv3Manifest()));
    const staged = await stager().stageStoreId(otherId);
    expect(staged.refusal?.code).toBe("id_mismatch");
    expect(staged.id).toBe(storeId);
  });

  it("throws a typed input error for a bad store ref and stages nothing", async () => {
    await expect(stager().stageStore("https://example.com/x")).rejects.toBeInstanceOf(ExtensionInputError);
    expect(downloads).toEqual([]);
    expect(await readdir(parent)).toEqual([]);
  });

  it("throws WebStoreHttpError on a download failure and removes the stage", async () => {
    await expect(stager().stageStoreId(storeId)).rejects.toBeInstanceOf(WebStoreHttpError);
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  describe("through the web store client and a fake update server (D6)", () => {
    let server: Server;
    let urls: URL[];
    beforeEach(async () => {
      urls = [];
      const crx = storeCrx(mv3Manifest());
      server = createServer((request, response) => {
        urls.push(new URL(request.url ?? "/", "http://fake"));
        response.writeHead(200).end(crx);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    });
    afterEach(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("downloads with prodversion=141.0.7390.54 and acceptformat=crx3", async () => {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/service/update2/crx`;
      const staged = await stager(createWebStoreClient({ baseUrl })).stageStoreId(storeId);
      expect(staged.refusal).toBeNull();
      expect(urls[0]?.searchParams.get("prodversion")).toBe("141.0.7390.54");
      expect(urls[0]?.searchParams.get("acceptformat")).toBe("crx3");
      expect(urls[0]?.searchParams.get("x")).toBe(`id=${storeId}&uc`);
    });
  });
});

describe("stageCrx", () => {
  it("accepts a .crx without the publisher proof and writes its key (R7, D2)", async () => {
    const staged = await stager().stageCrx(storeCrx(mv3Manifest(), developer, false));
    expect(staged).toMatchObject({ source: "crx", id: storeId, refusal: null });
    expect((await manifestOf(staged.packageDir)).key).toBe(developer.publicKeyDer.toString("base64"));
  });

  it("refuses a CRX2 file", async () => {
    const staged = await stager().stageCrx(buildCrx2(buildExtensionZip(mv3Manifest()), developer));
    expect(staged.refusal).toEqual({ code: "not_signed_crx3", message: "The file is not a signed CRX3 package." });
    expect(staged.facts).toBeNull();
  });

  it("refuses an archive with ../x and writes nothing outside the staging root (R5)", async () => {
    const archive = buildZip([
      { name: "manifest.json", data: JSON.stringify(mv3Manifest()) },
      { name: "../x", data: "evil" },
    ]);
    const staged = await stager().stageCrx(buildCrx3(archive, { developer }));
    expect(staged.refusal?.code).toBe("unsafe_archive");
    expect(await readdir(parent)).toEqual(["extensions"]);
    expect(await readdir(join(parent, "extensions"))).toEqual([".staging"]);
    expect(await readdir(join(stagingRoot, staged.stageId))).toEqual(["stage.json"]);
  });
});

describe("stageFolder", () => {
  it("copies a folder without key and gives it a generated stable id (D2)", async () => {
    const source = await writeFolder(join(parent, "src-v1"), mv3Manifest({ version: "1.0" }));
    const first = await stager().stageFolder(source);
    expect(first.source).toBe("folder");
    expect(first.id).toMatch(/^[a-p]{32}$/);
    expect(first.facts?.key).toBe((await manifestOf(first.packageDir)).key);
    expect((await manifestOf(source)).key).toBeUndefined();

    const key = (await manifestOf(first.packageDir)).key;
    const v2 = await writeFolder(join(parent, "src-v2"), mv3Manifest({ version: "2.0", key }));
    const second = await stager().stageFolder(v2);
    expect(second.id).toBe(first.id);
    expect(second.facts?.version).toBe("2.0");
  });

  it("throws a typed input error for a relative path", async () => {
    await expect(stager().stageFolder("relative/ext")).rejects.toBeInstanceOf(ExtensionInputError);
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("refuses a folder with no manifest.json at its top", async () => {
    const source = join(parent, "empty");
    await mkdir(join(source, "inner"), { recursive: true });
    await writeFile(join(source, "inner", "manifest.json"), "{}");
    const staged = await stager().stageFolder(source);
    expect(staged.refusal).toEqual({ code: "no_manifest", message: "The folder has no manifest.json at its top." });
  });

  it("refuses a folder with a symlink", async () => {
    const source = await writeFolder(join(parent, "linked"), mv3Manifest());
    await symlink("/etc/hostname", join(source, "link"));
    const staged = await stager().stageFolder(source);
    expect(staged.refusal?.code).toBe("unsafe_archive");
  });

  const refusalCases: [string, Record<string, unknown>, string, string][] = [
    ["Manifest V2", { manifest_version: 2 }, "manifest_v2", "This extension uses Manifest V2. Chrome 141 runs Manifest V3 extensions only."],
    [
      "a high minimum Chrome",
      { minimum_chrome_version: "150" },
      "minimum_chrome",
      "It needs Chrome 150 or later. This engine is Chrome 141.0.7390.54.",
    ],
    ["app", { app: { launch: { local_path: "a.html" } } }, "app_or_theme", "Apps and themes are not supported."],
    ["theme", { theme: { colors: {} } }, "app_or_theme", "Apps and themes are not supported."],
  ];
  for (const [label, override, code, message] of refusalCases) {
    it(`records the ${label} refusal with its text (D7)`, async () => {
      const source = await writeFolder(join(parent, "refused"), mv3Manifest(override));
      const staged = await stager().stageFolder(source);
      expect(staged.refusal).toEqual({ code, message });
      expect(staged.facts).not.toBeNull();
      expect((await stager().readStaged(staged.stageId))?.refusal).toEqual({ code, message });
    });
  }

  it("records the proxy permission as a risk and no refusal", async () => {
    const source = await writeFolder(join(parent, "vpn"), mv3Manifest({ permissions: ["proxy"] }));
    const staged = await stager().stageFolder(source);
    const risk = { code: "proxy_permission", message: "It can change the proxy, so the profile proxy would stop applying." };
    expect(staged.refusal).toBeNull();
    expect(staged.risks).toEqual([risk]);
    expect((await stager().readStaged(staged.stageId))?.risks).toEqual([risk]);
  });

  it("shows the privacy, debugger and nativeMessaging warnings and no refusal (R8)", async () => {
    const source = await writeFolder(
      join(parent, "warned"),
      mv3Manifest({ permissions: ["privacy", "debugger", "nativeMessaging"] }),
    );
    const staged = await stager().stageFolder(source);
    expect(staged.refusal).toBeNull();
    expect(staged.warnings.map((warning) => warning.code)).toEqual(["privacy", "debugger", "nativeMessaging"]);
  });
});

describe("manifest version (D3)", () => {
  const bad = ["../../victim", "", "..", "1.01", "65536", "1.2.3.4.5", "1..2", "-1", "1.0a", " 1.0"];
  const refusalOf = (version: string) => ({
    code: "invalid_version",
    message: `The manifest version "${version}" is not valid. Chrome takes one to four numbers from 0 to 65535, split by dots.`,
  });

  for (const version of bad) {
    it(`refuses the folder version ${JSON.stringify(version)}`, async () => {
      const source = await writeFolder(join(parent, "bad-version"), mv3Manifest({ version }));
      const staged = await stager().stageFolder(source);
      expect(staged.refusal).toEqual(refusalOf(version));
    });
  }

  it("refuses a bad version in a .crx", async () => {
    const staged = await stager().stageCrx(storeCrx(mv3Manifest({ version: "../../victim" }), developer, false));
    expect(staged.refusal).toEqual(refusalOf("../../victim"));
  });

  it("refuses a bad version in a store package", async () => {
    storePackages.set(storeId, storeCrx(mv3Manifest({ version: "" })));
    const staged = await stager().stageStoreId(storeId);
    expect(staged.refusal).toEqual(refusalOf(""));
  });

  it("refuses a version that is not a string", async () => {
    const source = await writeFolder(join(parent, "number-version"), mv3Manifest({ version: 1 }));
    expect((await stager().stageFolder(source)).refusal?.code).toBe("invalid_version");
  });

  for (const version of ["0", "1", "1.0", "0.0.0.0", "65535.65535.65535.65535", "10.2.30"]) {
    it(`accepts the version ${version}`, async () => {
      const source = await writeFolder(join(parent, "good-version"), mv3Manifest({ version }));
      expect((await stager().stageFolder(source)).refusal).toBeNull();
    });
  }
});
