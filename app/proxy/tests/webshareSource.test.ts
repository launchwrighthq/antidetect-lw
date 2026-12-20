import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { HttpRequestOptions, HttpResponse, JsonHttpClient } from "../src/httpClient.ts";
import {
  createWebshareSource,
  listWebshareAddresses,
  listWebshareCountries,
  type AddressKey,
} from "../src/lease/webshareSource.ts";
import type { Lease, LeaseRequest, SecretReader } from "../src/lease/types.ts";

const KEY = "ws-secret-key-123";
const FIRST_URL = "https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page_size=100";
const SECOND_URL = "https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page=2&page_size=100";

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
}

interface FakeHttp extends JsonHttpClient {
  calls: { url: string; options?: HttpRequestOptions }[];
}

function fakeHttp(pages: Record<string, HttpResponse>): FakeHttp {
  const calls: FakeHttp["calls"] = [];
  return {
    calls,
    async getJson(url, options) {
      calls.push({ url, options });
      const page = pages[url];
      if (page === undefined) throw new Error(`unexpected URL ${url}`);
      return page;
    },
  };
}

function listPages(): Record<string, HttpResponse> {
  return {
    [FIRST_URL]: { status: 200, body: fixture("webshare-list-page1.json") },
    [SECOND_URL]: { status: 200, body: fixture("webshare-list-page2.json") },
  };
}

const secrets: SecretReader = { get: async (name) => (name === "webshare.apiKey" ? KEY : null) };
const us: LeaseRequest = { profileId: "p1", country: "US", params: {} };

async function errorOf(promise: Promise<unknown>): Promise<Error> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (caught: unknown) => caught as Error,
  );
}

describe("Webshare source", () => {
  it("is a provider source named webshare", () => {
    const source = createWebshareSource({ secrets, http: fakeHttp({}) });
    expect(source.kind).toBe("provider");
    expect(source.name).toBe("webshare");
  });

  it("follows next, sends the Token header and keeps valid addresses in the country", async () => {
    const http = fakeHttp(listPages());
    const seen: number[] = [];
    const source = createWebshareSource({ secrets, http, pick: (count) => (seen.push(count), 1), now: () => 7 });
    const lease = await source.acquire(us);
    expect(http.calls.map((call) => call.url)).toEqual([FIRST_URL, SECOND_URL]);
    for (const call of http.calls) expect(call.options?.headers).toEqual({ Authorization: `Token ${KEY}` });
    // 198.51.100.1 and 198.51.100.4 are valid US rows; 198.51.100.2 is invalid, 198.51.100.3 and 198.51.100.5 are not US.
    expect(seen).toEqual([2]);
    expect(lease).toEqual({
      type: "HTTP",
      host: "198.51.100.4",
      port: 6004,
      username: "wsuser",
      password: "wspass4",
      country: "US",
      acquiredAt: 7,
    });
    expect(lease.expiresAt).toBeUndefined();
  });

  it("keeps every valid address when no country is set", async () => {
    const seen: number[] = [];
    const source = createWebshareSource({ secrets, http: fakeHttp(listPages()), pick: (count) => (seen.push(count), 0) });
    await source.acquire({ profileId: "p1", params: {} });
    expect(seen).toEqual([4]);
  });

  it("drops the hosts the profile used recently", async () => {
    const asked: string[] = [];
    const source = createWebshareSource({
      secrets,
      http: fakeHttp(listPages()),
      recentHosts: async (profileId) => (asked.push(profileId), ["198.51.100.1"]),
      pick: () => 0,
    });
    const lease = await source.acquire(us);
    expect(asked).toEqual(["p1"]);
    expect(lease.host).toBe("198.51.100.4");
  });

  it("reuses a recent host when every address was used recently", async () => {
    const source = createWebshareSource({
      secrets,
      http: fakeHttp(listPages()),
      recentHosts: async () => ["198.51.100.1", "198.51.100.4"],
      pick: () => 0,
    });
    expect((await source.acquire(us)).host).toBe("198.51.100.1");
  });

  it("renews to a different host", async () => {
    const source = createWebshareSource({ secrets, http: fakeHttp(listPages()), pick: () => 0 });
    const first = await source.acquire(us);
    expect(first.host).toBe("198.51.100.1");
    const renewed = await source.renew(first, "connect_failed", us);
    expect(renewed?.host).toBe("198.51.100.4");
  });

  it("returns null on renew when no other address is left", async () => {
    const source = createWebshareSource({ secrets, http: fakeHttp(listPages()), pick: () => 0 });
    const only: Lease = { type: "HTTP", host: "198.51.100.3", port: 6003, country: "DE", acquiredAt: 0 };
    expect(await source.renew(only, "unavailable", { profileId: "p1", country: "DE", params: {} })).toBeNull();
  });

  it("refuses acquire when the country has no valid address", async () => {
    const source = createWebshareSource({ secrets, http: fakeHttp(listPages()) });
    const error = await errorOf(source.acquire({ profileId: "p1", country: "JP", params: {} }));
    expect(error.message).toMatch(/no valid address in country JP/);
  });

  it("stops after 100 pages", async () => {
    let calls = 0;
    const http: JsonHttpClient = {
      async getJson(url) {
        calls += 1;
        const row = { proxy_address: `10.1.0.${calls}`, port: 1, username: "u", password: "p", country_code: "US" };
        return { status: 200, body: { next: `${url.split("#")[0]}#${calls}`, results: [row] } };
      },
    };
    const seen: number[] = [];
    await createWebshareSource({ secrets, http, pick: (count) => (seen.push(count), 0) }).acquire(us);
    expect(calls).toBe(100);
    expect(seen).toEqual([100]);
  });

  it("refuses a next URL on another origin", async () => {
    const page = { status: 200, body: { next: "https://evil.example/steal", results: [] } };
    const source = createWebshareSource({ secrets, http: fakeHttp({ [FIRST_URL]: page }) });
    const error = await errorOf(source.acquire(us));
    expect(error.message).toMatch(/next page URL is not on https:\/\/proxy\.webshare\.io/);
  });

  it("throws the status on a non-200 answer and never the key", async () => {
    for (const status of [401, 500]) {
      const source = createWebshareSource({ secrets, http: fakeHttp({ [FIRST_URL]: { status, body: null } }) });
      const error = await errorOf(source.acquire(us));
      expect(error.message).toContain(`status ${status}`);
      expect(error.message).not.toContain(KEY);
    }
  });

  it("names the missing API key secret", async () => {
    const http = fakeHttp(listPages());
    const source = createWebshareSource({ secrets: { get: async () => null }, http });
    const error = await errorOf(source.acquire(us));
    expect(error.message).toContain("webshare.apiKey");
    expect(http.calls).toEqual([]);
  });

  it("reads the API key of the account option, and the Default name with none (proxy screen accounts D3)", async () => {
    const both: SecretReader = {
      get: async (name) => ({ "webshare.apiKey": "default-key", "webshare.team-b.apiKey": "team-b-key" })[name] ?? null,
    };
    const http = fakeHttp(listPages());
    const account = { slug: "team-b", label: "Team B" };
    await createWebshareSource({ secrets: both, http, account, pick: () => 0 }).acquire(us);
    await createWebshareSource({ secrets: both, http, pick: () => 0 }).acquire(us);
    await listWebshareCountries({ secrets: both, http, account });
    const keys = http.calls.filter((call) => call.url === FIRST_URL).map((call) => call.options?.headers?.Authorization);
    expect(keys).toEqual(["Token team-b-key", "Token default-key", "Token team-b-key"]);
  });

  it("names the secret and the label of an account with no key", async () => {
    const http = fakeHttp(listPages());
    const source = createWebshareSource({ secrets, http, account: { slug: "team-b", label: "Team B" } });
    const error = await errorOf(source.acquire(us));
    expect(error.message).toMatch(/the secret webshare\.team-b\.apiKey is not set for account "Team B"/);
    expect(error.message).not.toContain(KEY);
    expect(http.calls).toEqual([]);
  });

  it("uses the baseUrl option", async () => {
    const url = "http://127.0.0.1:9/api/v2/proxy/list/?mode=direct&page_size=100";
    const http = fakeHttp({ [url]: { status: 200, body: fixture("webshare-list-page2.json") } });
    const source = createWebshareSource({ secrets, http, baseUrl: "http://127.0.0.1:9", pick: () => 0 });
    expect((await source.acquire({ profileId: "p1", country: "GB", params: {} })).host).toBe("198.51.100.5");
  });
});

describe("Webshare source with a claim", () => {
  it("passes the country candidates to claim and leases the claimed address with its credentials", async () => {
    const offered: AddressKey[][] = [];
    const source = createWebshareSource({
      secrets,
      http: fakeHttp(listPages()),
      recentHosts: async () => {
        throw new Error("claim replaces recentHosts");
      },
      pick: () => {
        throw new Error("claim replaces pick");
      },
      claim: (candidates) => (offered.push([...candidates]), candidates[1]!),
      now: () => 7,
    });
    const lease = await source.acquire(us);
    expect(offered).toEqual([
      [
        { host: "198.51.100.1", port: 6001 },
        { host: "198.51.100.4", port: 6004 },
      ],
    ]);
    expect(lease).toEqual({
      type: "HTTP",
      host: "198.51.100.4",
      port: 6004,
      username: "wsuser",
      password: "wspass4",
      country: "US",
      acquiredAt: 7,
    });
  });

  it("leaves the current host out of the candidates on renew", async () => {
    const offered: AddressKey[][] = [];
    const source = createWebshareSource({
      secrets,
      http: fakeHttp(listPages()),
      claim: (candidates) => (offered.push([...candidates]), candidates[0]!),
    });
    const current: Lease = { type: "HTTP", host: "198.51.100.1", port: 6001, country: "US", acquiredAt: 0 };
    const renewed = await source.renew(current, "connect_failed", us);
    expect(offered).toEqual([[{ host: "198.51.100.4", port: 6004 }]]);
    expect(renewed).toMatchObject({ host: "198.51.100.4", port: 6004, password: "wspass4" });
  });

  it("passes the error of a refusing claim on unchanged", async () => {
    const refusal = new Error("webshare Default: no free address in US; 2 leases hold 2 addresses at 1 per address");
    const source = createWebshareSource({
      secrets,
      http: fakeHttp(listPages()),
      claim: () => {
        throw refusal;
      },
    });
    expect(await errorOf(source.acquire(us))).toBe(refusal);
  });

  it("refuses a claim that returns no candidate", async () => {
    const source = createWebshareSource({
      secrets,
      http: fakeHttp(listPages()),
      claim: () => ({ host: "198.51.100.3", port: 6003 }),
    });
    expect((await errorOf(source.acquire(us))).message).toMatch(/claim returned 198\.51\.100\.3:6003, which is no candidate/);
  });
});

describe("Webshare stillValid", () => {
  const lease = (host: string, port: number): Lease => ({ type: "HTTP", host, port, country: "US", acquiredAt: 0 });

  it("reads the live list on each call and answers whether host and port are listed as valid", async () => {
    const http = fakeHttp(listPages());
    const source = createWebshareSource({ secrets, http });
    expect(await source.stillValid!(lease("198.51.100.1", 6001), us)).toBe(true);
    expect(await source.stillValid!(lease("198.51.100.4", 6004), us)).toBe(true);
    expect(await source.stillValid!(lease("198.51.100.2", 6002), us)).toBe(false);
    expect(await source.stillValid!(lease("198.51.100.9", 6001), us)).toBe(false);
    expect(await source.stillValid!(lease("198.51.100.1", 7001), us)).toBe(false);
    expect(http.calls.filter((call) => call.url === FIRST_URL)).toHaveLength(5);
  });
});

describe("listWebshareAddresses", () => {
  it("lists the valid addresses with host, port and country only", async () => {
    const addresses = await listWebshareAddresses({ secrets, http: fakeHttp(listPages()) });
    expect(addresses).toEqual([
      { host: "198.51.100.1", port: 6001, country: "US" },
      { host: "198.51.100.3", port: 6003, country: "DE" },
      { host: "198.51.100.4", port: 6004, country: "US" },
      { host: "198.51.100.5", port: 6005, country: "GB" },
    ]);
    expect(JSON.stringify(addresses)).not.toContain("wspass");
  });
});
