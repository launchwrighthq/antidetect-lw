// Provider accounts and the secret value routes (proxy screen accounts spec D2, D3,
// D5, D6, R1): account CRUD over real stores, a fake Webshare server that records the
// key of each call, the Host and role checks of the value routes, and a scan of every
// other proxy response for the test values.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyRequest } from "fastify";
import { createInMemoryKeychain, type JsonHttpClient, type KeychainStore } from "@antidetect/proxy";
import type { TeamActor } from "../src/team/teamAuth.ts";
import { startHarness, type Harness, type HarnessOptions } from "./support/proxyHarness.ts";

const DEFAULT_KEY = "webshare-default-SECRET-3141";
const TEAM_B_KEY = "webshare-team-b-SECRET-2718";
const ROW_PASSWORD = "webshare-row-SECRET-1618";
const IMPORT_KEY = "import-key-SECRET-5772";
const TEST_VALUES = [DEFAULT_KEY, TEAM_B_KEY, ROW_PASSWORD, IMPORT_KEY];
const WEBSHARE_URL = "https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page_size=100";

// Each key owns its own address list, so a lease shows which key served it.
const ADDRESSES: Record<string, { host: string; country: string }[]> = {
  [DEFAULT_KEY]: [{ host: "198.51.100.10", country: "US" }],
  [TEAM_B_KEY]: [
    { host: "198.51.100.20", country: "US" },
    { host: "198.51.100.21", country: "DE" },
  ],
};

function fakeWebshare(): JsonHttpClient & { keys: string[] } {
  const keys: string[] = [];
  return {
    keys,
    async getJson(url, options) {
      if (url !== WEBSHARE_URL) throw new Error(`unexpected URL ${url}`);
      const key = (options?.headers?.Authorization ?? "").replace(/^Token /, "");
      keys.push(key);
      const list = ADDRESSES[key];
      if (!list) return { status: 401, body: { detail: "Invalid token." } };
      const results = list.map(({ host, country }) => ({
        proxy_address: host,
        port: 6000,
        username: "ws-user",
        password: ROW_PASSWORD,
        country_code: country,
        valid: true,
      }));
      return { status: 200, body: { next: null, results } };
    },
  };
}

interface Reply {
  status: number;
  body: unknown;
  headers: Record<string, unknown>;
}

// The lease settings of an account with no settings row.
const NO_ROW_SETTINGS = { assignment: "random", maxProfilesPerAddress: 1, onFault: "next", launchRecovery: null };

let dir: string;
let keychain: KeychainStore;
let http: ReturnType<typeof fakeWebshare>;
let harness: Harness;
// Every response outside the value routes, for the secret scan.
const scanned: { url: string; body: string }[] = [];

function start(options: Partial<HarnessOptions> = {}): void {
  harness = startHarness({ dir, keychain, http, ...options });
}

async function call(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown, host = "127.0.0.1"): Promise<Reply> {
  const res = await harness.app.inject({ method, url, headers: { host }, ...(payload === undefined ? {} : { payload: payload as object }) });
  if (!url.endsWith("/value")) scanned.push({ url, body: res.body });
  return { status: res.statusCode, body: res.body.length > 0 ? res.json() : null, headers: res.headers };
}

async function putSecret(name: string, value: string): Promise<void> {
  expect((await call("PUT", `/api/proxy-secrets/${name}`, { value })).status).toBe(204);
}

async function addAccount(provider: string, label: string, slug: string): Promise<Reply> {
  return call("POST", "/api/proxy-accounts", { provider, label, slug });
}

async function createProfile(proxy: unknown): Promise<string> {
  const res = await call("POST", "/api/profiles", { name: "Account", deviceProfileId: "dev-desktop", proxy });
  expect(res.status).toBe(200);
  return (res.body as { id: string }).id;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-accounts-"));
  keychain = createInMemoryKeychain();
  http = fakeWebshare();
  scanned.length = 0;
});

afterEach(async () => {
  for (const { url, body } of scanned) for (const value of TEST_VALUES) expect(body, url).not.toContain(value);
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

describe("provider accounts API", () => {
  it("lists the Default accounts, Webshare first, and a stored webshare.apiKey shows as set with no migration", async () => {
    await keychain.set("proxy-secret/webshare.apiKey", DEFAULT_KEY);
    start();
    const res = await call("GET", "/api/proxy-accounts");
    expect(res).toMatchObject({ status: 200 });
    expect(res.body).toEqual([
      {
        id: "default-webshare",
        provider: "webshare",
        slug: "default",
        label: "Default",
        builtin: true,
        profileCount: 0,
        secrets: [{ name: "webshare.apiKey", set: true }],
        ...NO_ROW_SETTINGS,
      },
      {
        id: "default-iproyal",
        provider: "iproyal",
        slug: "default",
        label: "Default",
        builtin: true,
        profileCount: 0,
        secrets: [
          { name: "iproyal.username", set: false },
          { name: "iproyal.password", set: false },
          { name: "iproyal.apiToken", set: false },
        ],
        ...NO_ROW_SETTINGS,
      },
    ]);
  });

  it("adds, renames and lists an account after the Default account of its provider", async () => {
    start();
    const created = await addAccount("webshare", "Team B", "team-b");
    expect(created.status).toBe(201);
    const account = created.body as { id: string };
    expect(created.body).toEqual({
      id: expect.stringMatching(/^account-/),
      provider: "webshare",
      slug: "team-b",
      label: "Team B",
      builtin: false,
      profileCount: 0,
      secrets: [{ name: "webshare.team-b.apiKey", set: false }],
      ...NO_ROW_SETTINGS,
    });
    await addAccount("iproyal", "Mobile", "mobile");
    await putSecret("webshare.team-b.apiKey", TEAM_B_KEY);

    const renamed = await call("PATCH", `/api/proxy-accounts/${account.id}`, { label: "  Team Bravo " });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ label: "Team Bravo", slug: "team-b", secrets: [{ name: "webshare.team-b.apiKey", set: true }] });

    const list = (await call("GET", "/api/proxy-accounts")).body as { provider: string; slug: string }[];
    expect(list.map((row) => `${row.provider}/${row.slug}`)).toEqual(["webshare/default", "webshare/team-b", "iproyal/default", "iproyal/mobile"]);
  });

  it("answers 409 slug_taken for a slug its provider holds, and allows it under the other provider", async () => {
    start();
    await addAccount("webshare", "Team B", "team-b");
    const again = await addAccount("webshare", "Other", "team-b");
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "slug_taken" });
    expect((await addAccount("iproyal", "Team B", "team-b")).status).toBe(201);
  });

  it("answers 422 for a bad provider, label or slug", async () => {
    start();
    expect((await addAccount("dataimpulse", "X", "x")).status).toBe(422);
    expect((await addAccount("webshare", "", "x")).status).toBe(422);
    expect((await addAccount("webshare", "y".repeat(65), "x")).status).toBe(422);
    for (const slug of ["default", "Team", "a.b", "-a", "a".repeat(33), ""]) {
      const res = await addAccount("webshare", "Label", slug);
      expect(res.status, slug).toBe(422);
    }
    expect((await call("POST", "/api/proxy-accounts", ["webshare"])).status).toBe(422);
    const created = (await addAccount("webshare", "Ok", "ok")).body as { id: string };
    expect((await call("PATCH", `/api/proxy-accounts/${created.id}`, { label: "" })).status).toBe(422);
  });

  it("answers 409 account_builtin to rename or remove a Default account, and 404 for an unknown id", async () => {
    start();
    for (const id of ["default-webshare", "default-iproyal"]) {
      const rename = await call("PATCH", `/api/proxy-accounts/${id}`, { label: "Mine" });
      expect(rename).toMatchObject({ status: 409, body: { code: "account_builtin" } });
      expect((await call("DELETE", `/api/proxy-accounts/${id}`)).body).toMatchObject({ code: "account_builtin" });
    }
    expect((await call("DELETE", "/api/proxy-accounts/account-missing")).status).toBe(404);
  });

  it("refuses to remove an account that profiles use with 409 account_in_use and the count, and keeps the row and values", async () => {
    start();
    const account = (await addAccount("webshare", "Team B", "team-b")).body as { id: string };
    await putSecret("webshare.team-b.apiKey", TEAM_B_KEY);
    await createProfile({ source: "provider", provider: "webshare", account: "team-b", country: "US" });
    await createProfile({ source: "provider", provider: "webshare", account: "team-b", country: "DE" });
    await createProfile({ source: "provider", provider: "webshare", country: "US" });

    const refused = await call("DELETE", `/api/proxy-accounts/${account.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "account_in_use", profiles: 2 });
    expect(await keychain.get("proxy-secret/webshare.team-b.apiKey")).toBe(TEAM_B_KEY);
    const list = (await call("GET", "/api/proxy-accounts")).body as { slug: string; profileCount: number }[];
    expect(list.filter((row) => row.slug !== "default" || row.profileCount > 0).map((row) => [row.slug, row.profileCount])).toEqual([
      ["default", 1],
      ["team-b", 2],
    ]);
  });

  it("removes an unused account with every keychain value of its names", async () => {
    start();
    const account = (await addAccount("iproyal", "Mobile", "mobile")).body as { id: string };
    await putSecret("iproyal.mobile.username", "mobile-user");
    await putSecret("iproyal.mobile.password", "mobile-pass");
    await putSecret("iproyal.username", "default-user");
    expect((await call("DELETE", `/api/proxy-accounts/${account.id}`)).status).toBe(204);
    expect(await keychain.get("proxy-secret/iproyal.mobile.username")).toBeNull();
    expect(await keychain.get("proxy-secret/iproyal.mobile.password")).toBeNull();
    expect(await keychain.get("proxy-secret/iproyal.username")).toBe("default-user");
    const list = (await call("GET", "/api/proxy-accounts")).body as { slug: string }[];
    expect(list.map((row) => row.slug)).toEqual(["default", "default"]);
  });

  it("does not count a profile in the trash, so the account can go", async () => {
    start();
    const account = (await addAccount("webshare", "Team B", "team-b")).body as { id: string };
    const live = await createProfile({ source: "provider", provider: "webshare", account: "team-b", country: "US" });
    const trashed = await createProfile({ source: "provider", provider: "webshare", account: "team-b", country: "DE" });
    expect((await call("DELETE", `/api/profiles/${trashed}`)).status).toBe(204);

    const list = (await call("GET", "/api/proxy-accounts")).body as { slug: string; profileCount: number }[];
    expect(list.find((row) => row.slug === "team-b")?.profileCount).toBe(1);
    expect((await call("DELETE", `/api/proxy-accounts/${account.id}`)).body).toMatchObject({ code: "account_in_use", profiles: 1 });

    expect((await call("PATCH", `/api/profiles/${live}`, { proxy: { source: "provider", provider: "webshare", country: "US" } })).status).toBe(200);
    expect((await call("DELETE", `/api/proxy-accounts/${account.id}`)).status).toBe(204);
  });

  it("removes the row and names the values the keychain failed to remove", async () => {
    const base = createInMemoryKeychain();
    keychain = {
      get: (key) => base.get(key),
      set: (key, value) => base.set(key, value),
      remove: async (key) => {
        if (key.endsWith("iproyal.mobile.password")) throw new Error("keychain locked");
        await base.remove(key);
      },
    };
    start();
    const account = (await addAccount("iproyal", "Mobile", "mobile")).body as { id: string };
    await putSecret("iproyal.mobile.password", "mobile-pass");

    const res = await call("DELETE", `/api/proxy-accounts/${account.id}`);
    expect(res.status).toBe(500);
    const list = (await call("GET", "/api/proxy-accounts")).body as { slug: string }[];
    expect(list.map((row) => row.slug)).toEqual(["default", "default"]);
  });
});

describe("the account of a provider source", () => {
  it("leases each profile with the key of its own account (D3)", async () => {
    start();
    await addAccount("webshare", "Team B", "team-b");
    await putSecret("webshare.apiKey", DEFAULT_KEY);
    await putSecret("webshare.team-b.apiKey", TEAM_B_KEY);
    const onDefault = await createProfile({ source: "provider", provider: "webshare", country: "US" });
    const onTeamB = await createProfile({ source: "provider", provider: "webshare", account: "team-b", country: "US" });

    const first = await call("POST", `/api/profiles/${onDefault}/proxy/renew`);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ host: "198.51.100.10" });
    const second = await call("POST", `/api/profiles/${onTeamB}/proxy/renew`);
    expect(second.body).toMatchObject({ host: "198.51.100.20" });
    expect(http.keys).toEqual([DEFAULT_KEY, TEAM_B_KEY]);

    const detail = (await call("GET", `/api/profiles/${onTeamB}`)).body as { proxy: { sourceConfig: Record<string, unknown> } };
    expect(detail.proxy.sourceConfig).toMatchObject({ provider: "webshare", account: "team-b" });
    const plain = (await call("GET", `/api/profiles/${onDefault}`)).body as { proxy: { sourceConfig: Record<string, unknown> } };
    expect(plain.proxy.sourceConfig).not.toHaveProperty("account");
  });

  it("names the secret and the account label when the account key is empty", async () => {
    start();
    await addAccount("webshare", "Team B", "team-b");
    const id = await createProfile({ source: "provider", provider: "webshare", account: "team-b", country: "US" });
    const res = await call("POST", `/api/profiles/${id}/proxy/renew`);
    expect(res.status).toBe(502);
    expect((res.body as { message: string }).message).toMatch(/webshare\.team-b\.apiKey is not set for account "Team B"/);
    expect(http.keys).toEqual([]);
  });

  it("refuses a source on an unknown account, and fails a lease that names a removed slug with the slug", async () => {
    start();
    const unknown = await call("POST", "/api/profiles", {
      name: "Bad",
      deviceProfileId: "dev-desktop",
      proxy: { source: "provider", provider: "webshare", account: "ghost", country: "US" },
    });
    expect(unknown.status).toBe(422);
    expect((unknown.body as { message: string }).message).toMatch(/ghost/);
    const badSlug = await call("POST", "/api/profiles", {
      name: "Bad",
      deviceProfileId: "dev-desktop",
      proxy: { source: "provider", provider: "webshare", account: "Not A Slug", country: "US" },
    });
    expect(badSlug.status).toBe(400);

    await addAccount("webshare", "Team B", "team-b");
    const id = await createProfile({ source: "provider", provider: "webshare", account: "team-b", country: "US" });
    harness.db.prepare("DELETE FROM proxy_accounts WHERE slug = 'team-b'").run();
    const res = await call("POST", `/api/profiles/${id}/proxy/renew`);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((res.body as { message: string }).message).toMatch(/team-b/);
  });
});

describe("secret value routes (D5)", () => {
  it("answers the value to a local Host with no-store, and 403 forbidden_host to a foreign Host", async () => {
    start();
    await addAccount("webshare", "Team B", "team-b");
    await putSecret("webshare.team-b.apiKey", TEAM_B_KEY);
    for (const host of ["127.0.0.1", "localhost:80", "[::1]"]) {
      const res = await call("GET", "/api/proxy-secrets/webshare.team-b.apiKey/value", undefined, host);
      expect(res.status, host).toBe(200);
      expect(res.body).toEqual({ name: "webshare.team-b.apiKey", value: TEAM_B_KEY });
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    const foreign = await call("GET", "/api/proxy-secrets/webshare.team-b.apiKey/value", undefined, "evil.example");
    expect(foreign.status).toBe(403);
    expect(foreign.body).toMatchObject({ code: "forbidden_host" });
    expect(JSON.stringify(foreign.body)).not.toContain(TEAM_B_KEY);
  });

  it("answers 403 forbidden_host to a network peer that sends a local Host", async () => {
    start();
    await putSecret("webshare.apiKey", DEFAULT_KEY);
    await call("POST", "/api/proxy/providers/webshare/key", { apiKey: IMPORT_KEY });
    for (const url of ["/api/proxy-secrets/webshare.apiKey/value", "/api/proxy/providers/webshare/key/value"]) {
      const res = await harness.app.inject({ method: "GET", url, headers: { host: "127.0.0.1" }, remoteAddress: "203.0.113.5" });
      expect(res.statusCode, url).toBe(403);
      expect(res.json(), url).toMatchObject({ code: "forbidden_host" });
      expect(res.body).not.toContain(DEFAULT_KEY);
      expect(res.body).not.toContain(IMPORT_KEY);
    }
  });

  it("answers a listed name or an account name only, and 404 when the name is empty", async () => {
    start();
    await putSecret("webshare.apiKey", DEFAULT_KEY);
    await putSecret("unlisted.name", "unlisted-value");
    expect((await call("GET", "/api/proxy-secrets/webshare.apiKey/value")).body).toEqual({ name: "webshare.apiKey", value: DEFAULT_KEY });
    expect((await call("GET", "/api/proxy-secrets/unlisted.name/value")).status).toBe(404);
    expect((await call("GET", "/api/proxy-secrets/iproyal.username/value")).status).toBe(404);
    const script = await call("POST", "/api/proxy-scripts", {
      source: `var meta = { name: "Reads it", upstreamHosts: ["gw.example"], secrets: ["unlisted.name"], params: {} };
function acquire(ctx, request) { return { type: "HTTP", host: "gw.example", port: 1 }; }
function FindProxyForURL(url, host) { return "PROXY UPSTREAM"; }`,
    });
    expect(script.status).toBe(201);
    expect((await call("GET", "/api/proxy-secrets/unlisted.name/value")).body).toEqual({ name: "unlisted.name", value: "unlisted-value" });
  });

  it("answers only an owner or admin on a core with a team", async () => {
    let role = "member";
    const authHook = async (request: FastifyRequest) => {
      request.teamActor = {
        userId: "user-1",
        tokenId: null,
        tokenName: null,
        via: "ui",
        subject: { role, grants: {} },
      } as unknown as TeamActor;
    };
    start({ httpOptions: { team: { authHook, routes: [] } } });
    await putSecret("webshare.apiKey", DEFAULT_KEY);
    const member = await call("GET", "/api/proxy-secrets/webshare.apiKey/value");
    expect(member.status).toBe(403);
    expect(member.body).toMatchObject({ code: "forbidden_role" });
    expect((await call("GET", "/api/proxy/providers/webshare/key/value")).status).toBe(403);
    role = "admin";
    expect((await call("GET", "/api/proxy-secrets/webshare.apiKey/value")).body).toEqual({ name: "webshare.apiKey", value: DEFAULT_KEY });
    role = "owner";
    expect((await call("GET", "/api/proxy-secrets/webshare.apiKey/value")).status).toBe(200);
  });
});

describe("proxy-list import keys (D6)", () => {
  it("lists set or empty, reads one value under the guards, and clears it", async () => {
    start();
    expect((await call("POST", "/api/proxy/providers/webshare/key", { apiKey: IMPORT_KEY })).status).toBe(204);
    expect((await call("GET", "/api/proxy/providers/keys")).body).toEqual([
      { provider: "iproyal", set: false },
      { provider: "webshare", set: true },
      { provider: "dataimpulse", set: false },
    ]);
    const value = await call("GET", "/api/proxy/providers/webshare/key/value");
    expect(value.body).toEqual({ provider: "webshare", value: IMPORT_KEY });
    expect(value.headers["cache-control"]).toBe("no-store");
    expect((await call("GET", "/api/proxy/providers/webshare/key/value", undefined, "evil.example")).status).toBe(403);
    expect((await call("GET", "/api/proxy/providers/iproyal/key/value")).status).toBe(404);
    expect((await call("GET", "/api/proxy/providers/tor/key/value")).status).toBe(404);

    expect((await call("DELETE", "/api/proxy/providers/webshare/key")).status).toBe(204);
    expect(await keychain.get("proxy-provider/webshare/api-key")).toBeNull();
    expect((await call("GET", "/api/proxy/providers/webshare/key/value")).status).toBe(404);
  });
});

describe("no value outside the value routes (D5)", () => {
  it("scans every proxy route response for the test values", async () => {
    start();
    await addAccount("webshare", "Team B", "team-b");
    await putSecret("webshare.apiKey", DEFAULT_KEY);
    await putSecret("webshare.team-b.apiKey", TEAM_B_KEY);
    await call("POST", "/api/proxy/providers/webshare/key", { apiKey: IMPORT_KEY });
    const id = await createProfile({ source: "provider", provider: "webshare", account: "team-b", country: "US" });
    await call("POST", `/api/profiles/${id}/proxy/renew`);
    const reads = [
      "/api/proxy-secrets",
      "/api/proxy-accounts",
      "/api/proxy/providers/keys",
      "/api/proxy/countries?provider=webshare",
      "/api/proxy/countries?provider=webshare&account=team-b",
      "/api/proxy-scripts",
      `/api/profiles/${id}`,
      "/api/profiles",
      `/api/profiles/${id}/proxy/lease`,
      `/api/profiles/${id}/proxy/events`,
    ];
    for (const url of reads) expect((await call("GET", url)).status, url).toBe(200);
    expect((await call("GET", "/api/proxy-secrets/webshare.team-b.apiKey/value")).body).toMatchObject({ value: TEAM_B_KEY });
    expect(scanned.length).toBeGreaterThan(reads.length);
  });
});
