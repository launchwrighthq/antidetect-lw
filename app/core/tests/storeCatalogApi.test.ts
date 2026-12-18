// The store routes through Fastify inject against a local fake store (extensions-marketplace
// spec 3.3: "Search route", "Popular route", "Popular file", "Icon route", "Failure codes"; D2,
// D3, R4, D4, R6, R7, R15, R16, D9). No test reaches the network.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { CoreApi, type CoreContext } from "../src/coreApi.ts";
import { unprocessable } from "../src/errors.ts";
import { extensionIdFromPublicKey } from "../src/extensionId.ts";
import { createExtensionStager } from "../src/extensionStager.ts";
import { createStagingArea } from "../src/extensionStaging.ts";
import { ExtensionStore, type ExtensionFacts } from "../src/extensionStore.ts";
import { buildHttpApi } from "../src/httpApi.ts";
import { loadPopularExtensions, POPULAR_FILE, type PopularEntry } from "../src/storeCatalog/popularExtensions.ts";
import { createStoreCatalog, type StoreCatalogDeps } from "../src/storeCatalog/storeCatalog.ts";
import { ICON_FRESH_MS } from "../src/storeCatalog/storeIconCache.ts";
import { STORE_CATEGORIES, type PopularListing, type StoreListing } from "../src/storeCatalog/storeListing.ts";
import { StoreListingStore } from "../src/storeCatalog/storeListingStore.ts";
import { createWebStoreClient } from "../src/webStoreClient.ts";
import type { StagedExtension } from "../src/dto.ts";
import { buildCrx3, ecdsaKey, publisherKeyHash, rsaKey } from "./support/crxFixture.ts";
import { createTestLibrary, noStore, TEST_ENGINE_VERSION } from "./support/extensionLibraryFixture.ts";
import { refusingOrigin, startFakeStore, type FakeStore } from "./support/fakeStore.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";

const FIXTURES = join(import.meta.dirname, "fixtures", "webstore");
const METAMASK = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const UNLISTED = "abcdefghijklmnopabcdefghijklmnop";
// An id that neither the popular file nor store_listings holds.
const UNKNOWN = "ponmlkjihgfedcbaponmlkjihgfedcba";
const DEADLINES = { firstByteMs: 250, totalMs: 500 };
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("icon-bytes")]);
const HTML = { "content-type": "text/html; charset=utf-8" };
const FACTS: ExtensionFacts = {
  name: "MetaMask",
  manifestVersion: 3,
  minimumChromeVersion: null,
  permissions: [],
  hostPermissions: [],
  contentScriptMatches: [],
  hasWebAccessibleResources: false,
  iconPath: null,
};
const storeKey = rsaKey();
const publisher = ecdsaKey();

interface ErrorBody {
  message: string;
  code?: string;
  status?: number;
  chromeMajor?: number;
}

let dir: string;
let db: Db;
let store: FakeStore;
let clock: Date;
let apps: FastifyInstance[];
let app: FastifyInstance;

const fixture = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");
const libraryDir = (): string => join(dir, "extensions");

interface AppOptions {
  catalog?: Partial<StoreCatalogDeps>;
  updateUrl?: string;
}

// One core on the temp data dir. Its store hosts are the fake store unless the options say so.
async function startApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const profiles = new SqliteProfileStore({ db, dataRoot: dir });
  const webStore = createWebStoreClient({ baseUrl: options.updateUrl ?? store.updateUrl, deadlines: DEADLINES });
  const extensions = createTestLibrary({
    db,
    dir,
    profiles,
    deviceDb: { getConfig: () => sampleDesktopConfig() },
    webStore,
    publisherKeyHash: publisherKeyHash(publisher),
    runningSessions: () => [],
  });
  const staging = createStagingArea({ root: join(libraryDir(), ".staging") });
  const stager = createExtensionStager({ staging, webStore: noStore, engineChromeVersion: () => TEST_ENGINE_VERSION });
  const storeCatalog = createStoreCatalog({
    db,
    libraryDir: libraryDir(),
    installedIds: () => new Set(new ExtensionStore(db).list().map((row) => row.id)),
    readStaged: (stageId) => stager.readStaged(stageId),
    chromeVersion: () => TEST_ENGINE_VERSION,
    now: () => clock,
    storeUrl: store.origin,
    iconOrigin: store.origin,
    deadlines: DEADLINES,
    ...options.catalog,
  });
  const built = buildHttpApi(new CoreApi({ extensions } as unknown as CoreContext), { storeCatalog });
  await built.ready();
  apps.push(built);
  return built;
}

async function get<T>(url: string, on: FastifyInstance = app): Promise<{ status: number; body: T }> {
  const response = await on.inject({ method: "GET", url });
  return { status: response.statusCode, body: response.json() as T };
}

async function stageFromStore(ref: string, on: FastifyInstance = app): Promise<{ status: number; body: ErrorBody & StagedExtension }> {
  const response = await on.inject({ method: "POST", url: "/api/extensions/stage", payload: { source: "store", ref } });
  return { status: response.statusCode, body: response.json() as ErrorBody & StagedExtension };
}

function saveListing(id: string, iconUrl: string): void {
  new StoreListingStore(db).save(
    [{ id, name: "Listed", description: "", iconUrl, users: null, rating: null, ratingCount: null }],
    clock.toISOString(),
  );
}

async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(condition()).toBe(true);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "store-api-"));
  db = openDatabase(join(dir, "app.db"));
  store = await startFakeStore();
  clock = new Date();
  apps = [];
  app = await startApp();
});

afterEach(async () => {
  for (const built of apps) await built.close();
  await store.close();
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("the popular file (D2)", () => {
  it("holds 24 entries or fewer with a 32-letter id, a name, a category of the four and an lh3 icon URL", () => {
    const entries = JSON.parse(readFileSync(POPULAR_FILE, "utf8")) as PopularEntry[];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThanOrEqual(24);
    for (const entry of entries) {
      expect(entry.id).toMatch(/^[a-p]{32}$/);
      expect(entry.name).not.toBe("");
      expect(typeof entry.description).toBe("string");
      expect(STORE_CATEGORIES).toContain(entry.category);
      expect(entry.iconUrl.startsWith("https://lh3.googleusercontent.com/")).toBe(true);
    }
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    expect(new Set(entries.map((entry) => entry.category))).toEqual(new Set(STORE_CATEGORIES));
    expect(loadPopularExtensions()).toEqual(entries);
  });
});

describe("GET /api/store/popular (D2)", () => {
  it("answers the file with installed per entry and makes no request", async () => {
    new ExtensionStore(db).insert(METAMASK, "store", "13.0.0", FACTS, clock.toISOString());
    const { status, body } = await get<{ items: PopularListing[] }>("/api/store/popular");
    expect(status).toBe(200);
    const file = loadPopularExtensions();
    expect(body.items).toEqual(
      file.map(({ id, name, description, category }) => ({
        id,
        name,
        description,
        category,
        users: null,
        rating: null,
        ratingCount: null,
        installed: id === METAMASK,
      })),
    );
    expect(body.items.filter((item) => item.installed).map((item) => item.id)).toEqual([METAMASK]);
    expect(store.requests).toEqual([]);
  });
});

describe("GET /api/store/search (D3, R4, D9)", () => {
  beforeEach(() => {
    store.answers.set("/search/", { headers: HTML, body: fixture("search-metamask.html") });
  });

  it("sends the query, hl=en, the curl user agent and no cookie", async () => {
    const { status, body } = await get<{ items: StoreListing[] }>("/api/store/search?q=meta%20mask");
    expect(status).toBe(200);
    expect(body.items).toHaveLength(4);
    expect(body.items[0]).toEqual({
      id: METAMASK,
      name: "MetaMask",
      description: "The world's most trusted crypto wallet",
      users: 12000000,
      rating: 2.0672268907563027,
      ratingCount: 5948,
      installed: false,
    });
    expect(store.requests).toHaveLength(1);
    const request = store.requests[0]!;
    expect(request.path).toBe("/search/meta mask");
    expect(request.query.get("hl")).toBe("en");
    expect(request.headers["user-agent"]).toBe("curl/8.5.0");
    expect(request.headers["accept-language"]).toBe("en");
    expect(request.headers.cookie).toBeUndefined();
  });

  it("answers a second call within 60 seconds from the cache, and asks again after it", async () => {
    await get("/api/store/search?q=metamask");
    clock = new Date(clock.getTime() + 59_000);
    const second = await get<{ items: StoreListing[] }>("/api/store/search?q=metamask");
    expect(second.body.items).toHaveLength(4);
    expect(store.requests).toHaveLength(1);
    clock = new Date(clock.getTime() + 2_000);
    await get("/api/store/search?q=metamask");
    expect(store.requests).toHaveLength(2);
  });

  it("writes each result to store_listings and marks a library id as installed", async () => {
    new ExtensionStore(db).insert(METAMASK, "store", "13.0.0", FACTS, clock.toISOString());
    const { body } = await get<{ items: StoreListing[] }>("/api/store/search?q=metamask");
    expect(body.items.map((item) => item.installed)).toEqual([true, false, false, false]);
    const rows = db.prepare("SELECT id, name, icon_url, users, fetched_at FROM store_listings ORDER BY rowid").all();
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      id: METAMASK,
      name: "MetaMask",
      icon_url:
        "https://lh3.googleusercontent.com/EQpmNpyWc98Rhu0bDzuPPS8ivQN2xZoc-saVhYHm5394wqS6eCRI5KyQFtxQf1z-OgS5HYVxvnUX8iv3uWy5jM2maw",
      users: 12000000,
      fetched_at: clock.toISOString(),
    });
  });

  it("answers an empty list for the recorded page with no results", async () => {
    store.answers.set("/search/", { headers: HTML, body: fixture("search-empty.html") });
    expect(await get("/api/store/search?q=zqxjkvwpqzzyxx")).toEqual({ status: 200, body: { items: [] } });
  });

  it("answers 30 items at most", async () => {
    const results = Array.from({ length: 35 }, (_, index) => {
      const id = String.fromCharCode(97 + (index % 16)).repeat(31) + String.fromCharCode(97 + Math.floor(index / 16));
      return `[["${id}","https://lh3.googleusercontent.com/i${index}","Result ${index}",4.5,10,null,"Text"]]`;
    });
    const page = `<script>AF_initDataCallback({key: 'ds:1', hash: '2', data:[[${results.join(",")}]], sideChannel: {}});</script>`;
    store.answers.set("/search/", { headers: HTML, body: page });
    const { body } = await get<{ items: StoreListing[] }>("/api/store/search?q=many");
    expect(body.items).toHaveLength(30);
  });

  it("refuses a query under 2 or over 100 characters with 422 and no request", async () => {
    for (const query of ["", "a", "%20a%20", "x".repeat(101)]) {
      const { status, body } = await get<ErrorBody>(`/api/store/search?q=${query}`);
      expect(status).toBe(422);
      expect(body.code).toBe("invalid_query");
    }
    expect((await get<ErrorBody>("/api/store/search")).status).toBe(422);
    expect(store.requests).toEqual([]);
  });
});

describe("GET /api/store/icon/:id (D4, R6)", () => {
  const iconPath = `/icons/${UNLISTED}`;

  beforeEach(() => {
    saveListing(UNLISTED, `${store.origin}${iconPath}`);
    store.answers.set("/icons/", { headers: { "content-type": "image/png" }, body: PNG });
  });

  it("fetches at 128 px and stores on the first call, and makes no request on the second", async () => {
    const first = await app.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` });
    expect(first.statusCode).toBe(200);
    expect(first.headers["content-type"]).toBe("image/png");
    expect(first.headers["cache-control"]).toBe("max-age=86400");
    expect(first.rawPayload.equals(PNG)).toBe(true);
    expect(store.requests.map((request) => request.path)).toEqual([`${iconPath}=s128`]);
    expect(store.requests[0]?.headers["user-agent"]).toContain("Chrome/141.0.0.0"); // publish-audit: allow version string
    expect(store.requests[0]?.headers.cookie).toBeUndefined();
    expect((await readFile(join(libraryDir(), ".store-icons", UNLISTED))).equals(PNG)).toBe(true);

    const second = await app.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` });
    expect(second.statusCode).toBe(200);
    expect(second.rawPayload.equals(PNG)).toBe(true);
    expect(store.requests).toHaveLength(1);
  });

  it("serves a stored icon to a second core process with no request", async () => {
    await app.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` });
    const other = await startApp();
    const answer = await other.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` });
    expect(answer.statusCode).toBe(200);
    expect(store.requests).toHaveLength(1);
  });

  it("serves an icon older than 7 days at once and refreshes it in the background", async () => {
    await app.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` });
    clock = new Date(clock.getTime() + ICON_FRESH_MS - 60_000);
    await app.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` });
    expect(store.requests).toHaveLength(1);

    const newer = Buffer.concat([PNG, Buffer.from("-newer")]);
    store.answers.set("/icons/", { headers: { "content-type": "image/png" }, body: newer });
    clock = new Date(clock.getTime() + 120_000);
    const stale = await app.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` });
    expect(stale.rawPayload.equals(PNG)).toBe(true);
    await until(() => store.requests.length === 2);
    await until(() => readFileSync(join(libraryDir(), ".store-icons", UNLISTED)).equals(newer));
  });

  it("refuses an icon URL of another host or of plain http with 404 and no request", async () => {
    for (const url of ["https://evil.test/icon.png", "http://lh3.googleusercontent.com/icon", "not a url"]) {
      saveListing(UNLISTED, url);
      const answer = await get<ErrorBody>(`/api/store/icon/${UNLISTED}`);
      expect(answer.status).toBe(404);
    }
    expect(store.requests).toEqual([]);
  });

  it("answers 404 for a 2 MB image, an HTML body, and bytes that are no image", async () => {
    const answers = [
      { headers: { "content-type": "image/png" }, body: Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]) },
      { headers: HTML, body: "<html>sign in</html>" },
      { headers: { "content-type": "image/png" }, body: "<html>not a png</html>" },
    ];
    for (const answer of answers) {
      store.answers.set("/icons/", answer);
      expect((await get<ErrorBody>(`/api/store/icon/${UNLISTED}`)).status).toBe(404);
    }
    await expect(readFile(join(libraryDir(), ".store-icons", UNLISTED))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("answers 404 when the icon host stalls or refuses the connection", async () => {
    store.answers.set("/icons/", { stall: true });
    expect((await get<ErrorBody>(`/api/store/icon/${UNLISTED}`)).status).toBe(404);
    const refusing = await startApp({ catalog: { iconOrigin: await refusingOrigin() } });
    saveListing(UNKNOWN, `${await refusingOrigin()}/icons/x`);
    expect((await get<ErrorBody>(`/api/store/icon/${UNKNOWN}`, refusing)).status).toBe(404);
  });

  it("reads og:image from the detail page for an unknown id and writes the row", async () => {
    const page = fixture("detail-metamask.html").replace("https://lh3.googleusercontent.com/", `${store.origin}/icons/`);
    store.answers.set(`/detail/${UNKNOWN}`, { headers: HTML, body: page });
    const answer = await app.inject({ method: "GET", url: `/api/store/icon/${UNKNOWN}` });
    expect(answer.statusCode).toBe(200);
    expect(answer.rawPayload.equals(PNG)).toBe(true);
    expect(store.requests.map((request) => request.path)).toEqual([
      `/detail/${UNKNOWN}`,
      "/icons/EQpmNpyWc98Rhu0bDzuPPS8ivQN2xZoc-saVhYHm5394wqS6eCRI5KyQFtxQf1z-OgS5HYVxvnUX8iv3uWy5jM2maw=s128",
    ]);
    expect(store.requests[0]?.query.get("hl")).toBe("en");
    expect(new StoreListingStore(db).get(UNKNOWN)).toMatchObject({
      name: "MetaMask",
      description: "The world's most trusted crypto wallet",
      iconUrl: `${store.origin}/icons/EQpmNpyWc98Rhu0bDzuPPS8ivQN2xZoc-saVhYHm5394wqS6eCRI5KyQFtxQf1z-OgS5HYVxvnUX8iv3uWy5jM2maw=s128-rj-sc0x00ffffff`,
    });
  });

  it("follows the store's own redirect of a detail page to its slug form", async () => {
    const page = fixture("detail-metamask.html").replace("https://lh3.googleusercontent.com/", `${store.origin}/icons/`);
    store.answers.set(`/detail/${UNKNOWN}`, { status: 301, headers: { location: `/detail/metamask/${UNKNOWN}?hl=en` } });
    store.answers.set(`/detail/metamask/${UNKNOWN}`, { headers: HTML, body: page });
    expect((await app.inject({ method: "GET", url: `/api/store/icon/${UNKNOWN}` })).statusCode).toBe(200);
  });

  it("answers 404 for an id that the store does not know, and for a text that is no id", async () => {
    store.answers.set("/detail/", { headers: HTML, body: fixture("detail-unknown.html") });
    expect((await get<ErrorBody>(`/api/store/icon/${UNKNOWN}`)).status).toBe(404);
    expect(new StoreListingStore(db).get(UNKNOWN)).toBeNull();
    expect((await get<ErrorBody>("/api/store/icon/..%2F..%2Fapp.db")).status).toBe(404);
    expect(store.requestsTo("/icons/")).toEqual([]);
  });

  it("takes the icon URL of the popular file before store_listings", async () => {
    const popular: PopularEntry[] = [
      { id: UNLISTED, name: "Popular", description: "", category: "tools", iconUrl: `${store.origin}/icons/from-popular` },
    ];
    const other = await startApp({ catalog: { popular } });
    expect((await other.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` })).statusCode).toBe(200);
    expect(store.requests.map((request) => request.path)).toEqual(["/icons/from-popular=s128"]);
  });

  it("reads the detail page when the icon host no longer serves a known URL", async () => {
    const page = fixture("detail-metamask.html").replace("https://lh3.googleusercontent.com/", `${store.origin}/icons/`);
    store.answers.set(iconPath, { status: 404 });
    store.answers.set(`/detail/${UNLISTED}`, { headers: HTML, body: page });
    expect((await app.inject({ method: "GET", url: `/api/store/icon/${UNLISTED}` })).statusCode).toBe(200);
    expect(store.requests.map((request) => request.path.split("/")[1])).toEqual(["icons", "detail", "icons"]);
  });
});

describe("GET /api/extensions/stage/:stageId/icon (R7)", () => {
  function packageAnswer(manifest: Record<string, unknown>): void {
    const archive = buildExtensionZip(manifest, { "images/icon-128.png": "PNGDATA", "content.js": "1" });
    store.answers.set("/service/update2/crx", { body: buildCrx3(archive, { developer: storeKey, publisher }) });
  }

  it("serves the manifest icon of the staged package", async () => {
    packageAnswer(mv3Manifest({ icons: { "16": "images/icon-16.png", "128": "images/icon-128.png" } }));
    const staged = await stageFromStore(extensionIdFromPublicKey(storeKey.publicKeyDer));
    expect(staged.status).toBe(200);
    const icon = await app.inject({ method: "GET", url: `/api/extensions/stage/${staged.body.stageId}/icon` });
    expect(icon.statusCode).toBe(200);
    expect(icon.headers["content-type"]).toBe("image/png");
    expect(icon.body).toBe("PNGDATA");
  });

  it("answers 404 for a package with no icon and for a stage that does not exist", async () => {
    packageAnswer(mv3Manifest());
    const staged = await stageFromStore(extensionIdFromPublicKey(storeKey.publicKeyDer));
    expect((await get<ErrorBody>(`/api/extensions/stage/${staged.body.stageId}/icon`)).status).toBe(404);
    expect((await get<ErrorBody>("/api/extensions/stage/00000000-0000-4000-8000-000000000000/icon")).status).toBe(404);
  });
});

describe("the failure codes of spec 2.9 (R15, R16)", () => {
  it("refuses a text that is no store link and no id with invalid_store_ref and no request", async () => {
    for (const ref of ["add metamask please", `https://example.com/detail/${METAMASK}`, `https://chromewebstore.google.com/detail/${METAMASK}/${UNLISTED}`]) {
      const { status, body } = await stageFromStore(ref);
      expect(status).toBe(422);
      expect(body).toEqual({ code: "invalid_store_ref", message: "This is not a Chrome Web Store link or an extension id." });
    }
    expect(store.requests).toEqual([]);
  });

  it("answers web_store_unreachable when the store refuses the connection", async () => {
    const refusing = await startApp({ updateUrl: `${await refusingOrigin()}/service/update2/crx` });
    const { status, body } = await stageFromStore(METAMASK, refusing);
    expect(status).toBe(502);
    expect(body).toEqual({ code: "web_store_unreachable", message: "Cannot reach the Chrome Web Store. Check this computer's connection." });
  });

  it("answers web_store_timeout when the store does not answer within the deadline", async () => {
    store.answers.set("/service/update2/crx", { stall: true });
    const started = Date.now();
    const { status, body } = await stageFromStore(METAMASK);
    expect(status).toBe(504);
    expect(body).toEqual({ code: "web_store_timeout", message: "The Chrome Web Store did not answer in time." });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("answers web_store_no_version with the Chrome major for 204", async () => {
    store.answers.set("/service/update2/crx", { status: 204 });
    const { status, body } = await stageFromStore(METAMASK);
    expect(status).toBe(422);
    expect(body).toEqual({
      code: "web_store_no_version",
      message: "The store has no version of this extension for Chrome 141.",
      status: 204,
      chromeMajor: 141,
    });
  });

  it("answers web_store_not_found for 404", async () => {
    store.answers.set("/service/update2/crx", { status: 404 });
    const { status, body } = await stageFromStore(`https://chromewebstore.google.com/detail/${METAMASK}`);
    expect(status).toBe(404);
    expect(body).toEqual({ code: "web_store_not_found", message: "The store has no extension with this id.", status: 404 });
  });

  it("answers web_store_failed with the status for any other status", async () => {
    store.answers.set("/service/update2/crx", { status: 500 });
    const { status, body } = await stageFromStore(METAMASK);
    expect(status).toBe(502);
    expect(body).toEqual({ code: "web_store_failed", message: "The Chrome Web Store answered HTTP 500.", status: 500 });
  });

  it("sends the Chrome user agent of the engine and no cookie with the package request", async () => {
    store.answers.set("/service/update2/crx", { status: 404 });
    await stageFromStore(METAMASK);
    const request = store.requests[0]!;
    expect(request.query.get("prodversion")).toBe(TEST_ENGINE_VERSION);
    expect(request.headers["user-agent"]).toContain("Chrome/141.0.0.0 Safari/537.36"); // publish-audit: allow version string
    expect(request.headers["accept-language"]).toBe("en");
    expect(request.headers.cookie).toBeUndefined();
  });

  it("answers web_store_search_unreadable for a search page with no result array", async () => {
    store.answers.set("/search/", { headers: HTML, body: "<html><body>Before you continue</body></html>" });
    const { status, body } = await get<ErrorBody>("/api/store/search?q=metamask");
    expect(status).toBe(502);
    expect(body).toEqual({ code: "web_store_search_unreadable", message: "The store search changed. Paste the extension link instead." });
    expect(db.prepare("SELECT count(*) AS n FROM store_listings").get()).toEqual({ n: 0 });
  });

  it("answers web_store_failed for a search that the store redirects to another host, and does not follow it", async () => {
    store.answers.set("/search/", { status: 302, headers: { location: `${await refusingOrigin()}/m?continue=x` } });
    const { status, body } = await get<ErrorBody>("/api/store/search?q=metamask");
    expect(status).toBe(502);
    expect(body).toEqual({ code: "web_store_failed", message: "The Chrome Web Store answered HTTP 302.", status: 302 });
    expect(store.requests).toHaveLength(1);
  });

  it("answers web_store_timeout, web_store_unreachable and web_store_failed for the search page", async () => {
    store.answers.set("/search/", { stall: true });
    expect(await get<ErrorBody>("/api/store/search?q=stalled")).toMatchObject({ status: 504, body: { code: "web_store_timeout" } });
    store.answers.set("/search/", { status: 429 });
    expect(await get<ErrorBody>("/api/store/search?q=limited")).toMatchObject({
      status: 502,
      body: { code: "web_store_failed", status: 429 },
    });
    const refusing = await startApp({ catalog: { storeUrl: await refusingOrigin() } });
    expect(await get<ErrorBody>("/api/store/search?q=refused", refusing)).toMatchObject({
      status: 502,
      body: { code: "web_store_unreachable" },
    });
  });

  it("answers engine_not_installed when no engine gives a Chrome version", async () => {
    const chromeVersion = (): string => {
      throw unprocessable("No usable engine is installed", { code: "engine_not_installed" });
    };
    const noEngine = await startApp({ catalog: { chromeVersion } });
    expect(await get<ErrorBody>("/api/store/search?q=metamask", noEngine)).toMatchObject({
      status: 422,
      body: { code: "engine_not_installed" },
    });
    expect(store.requests).toEqual([]);
  });

  it("answers 501 for the store routes of a core with no store catalog", async () => {
    const bare = buildHttpApi(new CoreApi({} as unknown as CoreContext));
    apps.push(bare);
    expect(await get<ErrorBody>("/api/store/popular", bare)).toMatchObject({ status: 501, body: { code: "store_unavailable" } });
  });
});
