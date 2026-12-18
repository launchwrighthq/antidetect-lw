// GET /api/proxy/countries (programmable proxy spec A2, R6): the exit countries a
// provider or script proxy can lease, from fake provider APIs. No body holds a secret.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain, type HttpResponse, type JsonHttpClient, type KeychainStore } from "@antidetect/proxy";
import { startHarness, type Harness } from "./support/proxyHarness.ts";

const IPROYAL_TOKEN = "iproyal-token-SECRET-4410";
const WEBSHARE_KEY = "webshare-key-SECRET-8123";
const TEAM_B_KEY = "webshare-team-b-SECRET-9931";
const IPROYAL_URL = "https://resi-api.iproyal.com/v1/access/countries";
const WEBSHARE_URL = "https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page_size=100";

const IPROYAL_SCRIPT = `
var meta = { name: "IPRoyal gateway", upstreamHosts: ["geo.iproyal.com"], secrets: ["iproyal.username"], params: {} };
function acquire(ctx, request) { return { type: "HTTP", host: "geo.iproyal.com", port: 12321 }; }
function FindProxyForURL(url, host) { return "PROXY UPSTREAM"; }
`;
const OTHER_SCRIPT = `function FindProxyForURL(url, host) { return "DIRECT"; }`;

function wsRow(host: string, country: string, valid = true) {
  return { proxy_address: host, port: 6000, username: "u", password: "p", country_code: country, valid };
}

function fakeProviders(iproyal: HttpResponse): JsonHttpClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async getJson(url, options) {
      calls.push(url);
      if (url === IPROYAL_URL) {
        expect(options?.headers?.Authorization).toBe(`Bearer ${IPROYAL_TOKEN}`);
        return iproyal;
      }
      if (url === WEBSHARE_URL) {
        expect(options?.headers?.Authorization).toBe(`Token ${WEBSHARE_KEY}`);
        const results = [wsRow("198.51.100.1", "us"), wsRow("198.51.100.2", "DE"), wsRow("198.51.100.3", "FR", false)];
        return { status: 200, body: { next: null, results } };
      }
      throw new Error(`unexpected URL ${url}`);
    },
  };
}

const IPROYAL_OK: HttpResponse = {
  status: 200,
  body: { prefix: "_country-", countries: [{ code: "us", name: "United States" }, { code: "am", name: "Armenia" }, { code: "us" }] },
};

let dir: string;
let keychain: KeychainStore;
let harness: Harness;

async function start(iproyal: HttpResponse = IPROYAL_OK): Promise<ReturnType<typeof fakeProviders>> {
  const http = fakeProviders(iproyal);
  harness = startHarness({ dir, keychain, http });
  return http;
}

async function putSecret(name: string, value: string): Promise<void> {
  expect((await harness.request("PUT", `/api/proxy-secrets/${name}`, { value })).status).toBe(204);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-countries-"));
  keychain = createInMemoryKeychain();
});

afterEach(async () => {
  for (const body of harness.bodies) {
    expect(body).not.toContain(IPROYAL_TOKEN);
    expect(body).not.toContain(WEBSHARE_KEY);
    expect(body).not.toContain(TEAM_B_KEY);
  }
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

describe("proxy countries API", () => {
  it("lists the IPRoyal countries upper case, sorted and unique", async () => {
    await start();
    await putSecret("iproyal.apiToken", IPROYAL_TOKEN);
    const res = await harness.request("GET", "/api/proxy/countries?provider=iproyal");
    expect(res).toEqual({ status: 200, body: { countries: ["AM", "US"], note: null } });
  });

  it("answers null with a note that names the secret when the IPRoyal token is not set", async () => {
    const http = await start();
    const res = await harness.request("GET", "/api/proxy/countries?provider=iproyal");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ countries: null, note: expect.stringContaining("iproyal.apiToken") });
    expect(http.calls).toEqual([]);
  });

  it("answers 502 that names IPRoyal when it refuses the token", async () => {
    await start({ status: 401, body: { message: "Unauthenticated." } });
    await putSecret("iproyal.apiToken", IPROYAL_TOKEN);
    const res = await harness.request("GET", "/api/proxy/countries?provider=iproyal");
    expect(res.status).toBe(502);
    expect((res.body as { message: string }).message).toMatch(/IPRoyal country list: .*status 401/);
  });

  it("lists the countries of the valid Webshare addresses", async () => {
    await start();
    await putSecret("webshare.apiKey", WEBSHARE_KEY);
    const res = await harness.request("GET", "/api/proxy/countries?provider=webshare");
    expect(res).toEqual({ status: 200, body: { countries: ["DE", "US"], note: null } });
  });

  it("lists the countries of the account in the query, and Default with no account (R3)", async () => {
    const keys: string[] = [];
    const lists: Record<string, ReturnType<typeof wsRow>[]> = {
      [WEBSHARE_KEY]: [wsRow("198.51.100.1", "US")],
      [TEAM_B_KEY]: [wsRow("198.51.100.7", "JP"), wsRow("198.51.100.8", "FR")],
    };
    harness = startHarness({
      dir,
      keychain,
      http: {
        async getJson(url, options) {
          expect(url).toBe(WEBSHARE_URL);
          const key = (options?.headers?.Authorization ?? "").replace(/^Token /, "");
          keys.push(key);
          return { status: 200, body: { next: null, results: lists[key] ?? [] } };
        },
      },
    });
    expect((await harness.request("POST", "/api/proxy-accounts", { provider: "webshare", label: "Team B", slug: "team-b" })).status).toBe(201);
    await harness.request("POST", "/api/proxy-accounts", { provider: "iproyal", label: "Mobile", slug: "mobile" });

    const unset = await harness.request("GET", "/api/proxy/countries?provider=webshare&account=team-b");
    expect(unset.body).toEqual({ countries: null, note: expect.stringContaining("webshare.team-b.apiKey") });
    await putSecret("webshare.apiKey", WEBSHARE_KEY);
    await putSecret("webshare.team-b.apiKey", TEAM_B_KEY);

    const team = await harness.request("GET", "/api/proxy/countries?provider=webshare&account=team-b");
    expect(team).toEqual({ status: 200, body: { countries: ["FR", "JP"], note: null } });
    expect((await harness.request("GET", "/api/proxy/countries?provider=webshare")).body).toEqual({ countries: ["US"], note: null });
    expect((await harness.request("GET", "/api/proxy/countries?provider=webshare&account=default")).body).toEqual({ countries: ["US"], note: null });
    expect(keys).toEqual([TEAM_B_KEY, WEBSHARE_KEY, WEBSHARE_KEY]);

    const iproyal = await harness.request("GET", "/api/proxy/countries?provider=iproyal&account=mobile");
    expect(iproyal.body).toEqual({ countries: null, note: expect.stringContaining("iproyal.mobile.apiToken") });
    const ghost = await harness.request("GET", "/api/proxy/countries?provider=webshare&account=ghost");
    expect(ghost.status).toBe(422);
    expect((ghost.body as { message: string }).message).toMatch(/ghost/);
  });

  it("reads the IPRoyal list for a script on the IPRoyal gateway and null for another script", async () => {
    await start();
    await putSecret("iproyal.apiToken", IPROYAL_TOKEN);
    const iproyal = await harness.request("POST", "/api/proxy-scripts", { source: IPROYAL_SCRIPT });
    const other = await harness.request("POST", "/api/proxy-scripts", { name: "Plain", source: OTHER_SCRIPT });
    const iproyalId = (iproyal.body as { id: string }).id;
    const otherId = (other.body as { id: string }).id;

    expect((await harness.request("GET", `/api/proxy/countries?script=${iproyalId}`)).body).toEqual({
      countries: ["AM", "US"],
      note: null,
    });
    expect((await harness.request("GET", `/api/proxy/countries?script=${otherId}`)).body).toEqual({
      countries: null,
      note: "This script names no provider with a country list.",
    });
  });

  it("answers 400 with no query or an unknown provider, and 404 for a missing script", async () => {
    await start();
    expect((await harness.request("GET", "/api/proxy/countries")).status).toBe(400);
    expect((await harness.request("GET", "/api/proxy/countries?provider=tor")).status).toBe(400);
    expect((await harness.request("GET", "/api/proxy/countries?script=nope")).status).toBe(404);
  });
});
