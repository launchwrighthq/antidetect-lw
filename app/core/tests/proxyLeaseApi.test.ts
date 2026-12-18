// The control API of spec 2026-11-19-programmable-proxy 2.9 (R1, D10): lease read,
// renew and events, proxy scripts and named secrets, driven with Fastify inject over
// real stores. Every response body is scanned for the test secret values.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain, type JsonHttpClient, type KeychainStore } from "@antidetect/proxy";
import { startHarness, type Harness } from "./support/proxyHarness.ts";

const IPROYAL_USER = "iproyal-user-SECRET-7731";
const IPROYAL_BASE = "iproyal-base-SECRET-9042";
const WEBSHARE_KEY = "webshare-key-SECRET-5518";
const WEBSHARE_PASSWORD = "webshare-row-SECRET-2207";
const SCRIPT_TOKEN = "script-token-SECRET-6613";
const SECRET_VALUES = [IPROYAL_USER, IPROYAL_BASE, WEBSHARE_KEY, WEBSHARE_PASSWORD, SCRIPT_TOKEN];

const MOBILE_SCRIPT = `
var meta = { name: "Gateway mobile", upstreamHosts: ["gw.example"], secrets: ["gw.token"], params: { zone: "a" } };
function acquire(ctx, request) {
  ctx.log("token " + ctx.secret("gw.token"));
  return { type: "HTTP", host: "gw.example", port: 9000, username: "u-" + ctx.params.zone,
    password: ctx.secret("gw.token") + "-" + ctx.randomString(6), country: request.country || "US" };
}
function FindProxyForURL(url, host) { return "PROXY UPSTREAM"; }
`;

const PLAIN_PAC = `function FindProxyForURL(url, host) { return "DIRECT"; }`;

function webshareList(): JsonHttpClient & { calls: string[] } {
  const calls: string[] = [];
  const row = (host: string, country: string) => ({
    proxy_address: host,
    port: 6000,
    username: "ws-user",
    password: WEBSHARE_PASSWORD,
    country_code: country,
    valid: true,
  });
  return {
    calls,
    async getJson(url, options) {
      calls.push(url);
      expect(options?.headers?.Authorization).toBe(`Token ${WEBSHARE_KEY}`);
      return { status: 200, body: { next: null, results: [row("198.51.100.1", "US"), row("198.51.100.2", "US"), row("198.51.100.3", "DE")] } };
    },
  };
}

let dir: string;
let keychain: KeychainStore;
let harness: Harness;
let http: ReturnType<typeof webshareList>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-lease-api-"));
  keychain = createInMemoryKeychain();
  http = webshareList();
  harness = startHarness({ dir, keychain, http });
});

afterEach(async () => {
  for (const body of harness.bodies) for (const value of SECRET_VALUES) expect(body).not.toContain(value);
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

async function createProfile(proxy?: unknown): Promise<string> {
  const res = await harness.request("POST", "/api/profiles", { name: "Lease", deviceProfileId: "dev-desktop", ...(proxy ? { proxy } : {}) });
  expect(res.status).toBe(200);
  return (res.body as { id: string }).id;
}

async function putSecret(name: string, value: string): Promise<void> {
  expect((await harness.request("PUT", `/api/proxy-secrets/${name}`, { value })).status).toBe(204);
}

async function storeIproyalSecrets(): Promise<void> {
  await putSecret("iproyal.username", IPROYAL_USER);
  await putSecret("iproyal.password", IPROYAL_BASE);
}

const IPROYAL_US = { source: "provider", provider: "iproyal", country: "us" };

describe("proxy secrets API", () => {
  it("lists the built-in names, writes a value, reports only set, and removes it", async () => {
    const before = await harness.request("GET", "/api/proxy-secrets");
    expect(before.body).toEqual([
      { name: "iproyal.username", set: false, usedBy: [] },
      { name: "iproyal.password", set: false, usedBy: [] },
      { name: "iproyal.apiToken", set: false, usedBy: [] },
      { name: "webshare.apiKey", set: false, usedBy: [] },
    ]);
    await putSecret("iproyal.username", IPROYAL_USER);
    expect(await keychain.get("proxy-secret/iproyal.username")).toBe(IPROYAL_USER);
    const after = await harness.request("GET", "/api/proxy-secrets");
    expect(after.body).toContainEqual({ name: "iproyal.username", set: true, usedBy: [] });

    expect((await harness.request("DELETE", "/api/proxy-secrets/iproyal.username")).status).toBe(204);
    expect(await keychain.get("proxy-secret/iproyal.username")).toBeNull();
  });

  it("answers 422 for a name outside the pattern or an empty value", async () => {
    const badName = await harness.request("PUT", "/api/proxy-secrets/9bad", { value: "x" });
    expect(badName.status).toBe(422);
    expect((badName.body as { message: string }).message).toMatch(/9bad/);
    expect((await harness.request("DELETE", "/api/proxy-secrets/has space")).status).toBe(422);
    expect((await harness.request("PUT", "/api/proxy-secrets/ok.name", { value: "" })).status).toBe(422);
  });

  it("adds every secret name a saved script declares, with the names of the scripts that read it", async () => {
    await harness.request("POST", "/api/proxy-scripts", { source: MOBILE_SCRIPT });
    const list = await harness.request("GET", "/api/proxy-secrets");
    expect(list.body).toContainEqual({ name: "gw.token", set: false, usedBy: ["Gateway mobile"] });
  });
});

describe("proxy scripts API", () => {
  it("creates, reads, lists, updates and deletes a script", async () => {
    const created = await harness.request("POST", "/api/proxy-scripts", { source: MOBILE_SCRIPT });
    expect(created.status).toBe(201);
    const script = created.body as { id: string; name: string; plainPac: boolean; meta: { upstreamHosts: string[] } };
    expect(script).toMatchObject({ name: "Gateway mobile", plainPac: false, meta: { upstreamHosts: ["gw.example"], secrets: ["gw.token"] } });

    expect((await harness.request("GET", `/api/proxy-scripts/${script.id}`)).body).toMatchObject({ id: script.id, source: MOBILE_SCRIPT });
    expect((await harness.request("GET", "/api/proxy-scripts")).body).toHaveLength(1);

    const updated = await harness.request("PUT", `/api/proxy-scripts/${script.id}`, { source: PLAIN_PAC, name: "Local only" });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ name: "Local only", plainPac: true, meta: null });

    expect((await harness.request("DELETE", `/api/proxy-scripts/${script.id}`)).status).toBe(204);
    expect((await harness.request("GET", `/api/proxy-scripts/${script.id}`)).status).toBe(404);
    expect((await harness.request("PUT", `/api/proxy-scripts/${script.id}`, { source: PLAIN_PAC })).status).toBe(404);
    expect((await harness.request("DELETE", `/api/proxy-scripts/${script.id}`)).status).toBe(404);
  });

  it("names a script with no meta Untitled script", async () => {
    const created = await harness.request("POST", "/api/proxy-scripts", { source: PLAIN_PAC });
    expect(created.body).toMatchObject({ name: "Untitled script", plainPac: true });
  });

  it("answers 422 for a syntax error or a bad meta", async () => {
    const syntax = await harness.request("POST", "/api/proxy-scripts", { source: "function FindProxyForURL(url, host) {" });
    expect(syntax.status).toBe(422);
    const badMeta = await harness.request("POST", "/api/proxy-scripts", {
      source: `var meta = { name: "x", upstreamHosts: "gw", secrets: [], params: {} }; function acquire() { return null; }`,
    });
    expect(badMeta.status).toBe(422);
    expect((badMeta.body as { message: string }).message).toMatch(/upstreamHosts/);
  });

  it("answers 409 when a profile uses the script", async () => {
    const script = (await harness.request("POST", "/api/proxy-scripts", { source: MOBILE_SCRIPT })).body as { id: string };
    await createProfile({ source: "script", scriptId: script.id });
    const res = await harness.request("DELETE", `/api/proxy-scripts/${script.id}`);
    expect(res.status).toBe(409);
    expect((res.body as { message: string }).message).toMatch(/in use/);
  });

  it("tests a script: lease without credentials, route, redacted logs, and an optional check", async () => {
    await putSecret("gw.token", SCRIPT_TOKEN);
    const script = (await harness.request("POST", "/api/proxy-scripts", { source: MOBILE_SCRIPT })).body as { id: string };

    const plain = await harness.request("POST", `/api/proxy-scripts/${script.id}/test`, { country: "de" });
    expect(plain.status).toBe(200);
    expect(plain.body).toEqual({
      lease: { type: "HTTP", host: "gw.example", port: 9000, country: "DE", expiresAt: null },
      route: "PROXY UPSTREAM",
      logs: ["token [secret]"],
      check: null,
      gate: null,
      error: null,
    });

    const checked = await harness.request("POST", `/api/proxy-scripts/${script.id}/test`, { check: true });
    expect((checked.body as { check: { reachable: boolean; exitIp: string } }).check).toMatchObject({ reachable: true, country: "US" });
    expect((checked.body as { gate: unknown }).gate).toBeNull();
    const used = harness.checker.configs.at(-1)!;
    expect(used).toMatchObject({ host: "gw.example", port: 9000, username: "u-a" });
    expect(used.password).toMatch(new RegExp(`^${SCRIPT_TOKEN}-`));
  });

  it("reports a missing secret as the test error", async () => {
    const script = (await harness.request("POST", "/api/proxy-scripts", { source: MOBILE_SCRIPT })).body as { id: string };
    const res = await harness.request("POST", `/api/proxy-scripts/${script.id}/test`, {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ lease: null, route: "PROXY UPSTREAM", check: null });
    expect((res.body as { error: string }).error).toMatch(/gw\.token/);
  });
});

describe("profile proxy source and lease API", () => {
  it("stores a provider source and shows it with the default policy and no endpoint", async () => {
    const id = await createProfile(IPROYAL_US);
    const detail = (await harness.request("GET", `/api/profiles/${id}`)).body as { proxy: Record<string, unknown> };
    expect(detail.proxy).toMatchObject({
      source: "provider",
      sourceConfig: { provider: "iproyal", country: "US", policy: { onLaunch: "reuse", leadSeconds: 60, maxAttempts: 3 } },
      type: "HTTP",
      host: "",
      port: 0,
      username: null,
      credentialSet: false,
    });
    expect((await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).status).toBe(404);
    const summary = ((await harness.request("GET", "/api/profiles")).body as { proxyState: string }[])[0]!;
    expect(summary.proxyState).toBe("unchecked");
  });

  it("refuses a bad provider, a bad country, a bad policy and an unknown script", async () => {
    const id = await createProfile();
    const patch = (proxy: unknown) => harness.request("PATCH", `/api/profiles/${id}`, { proxy });
    expect((await patch({ source: "provider", provider: "dataimpulse", country: "US" })).status).toBe(400);
    expect((await patch({ source: "provider", provider: "iproyal", country: "USA" })).status).toBe(400);
    expect((await patch({ ...IPROYAL_US, policy: { maxAttempts: 0 } })).status).toBe(400);
    expect((await patch({ source: "script", scriptId: "script-missing" })).status).toBe(422);
  });

  it("renews a stopped profile: stores the lease, mirrors it in the detail and logs a manual event", async () => {
    await storeIproyalSecrets();
    const id = await createProfile({ ...IPROYAL_US, lifetimeMinutes: 30, policy: { onLaunch: "fresh" } });

    const renewed = await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
    expect(renewed.status).toBe(200);
    const lease = renewed.body as { expiresAt: string; acquiredAt: string };
    expect(renewed.body).toMatchObject({
      source: "provider",
      type: "HTTP",
      host: "geo.iproyal.com",
      port: 12321,
      country: "US",
      exitIp: "203.0.113.1",
      renewals: 0,
      lastFault: null,
    });
    expect(Date.parse(lease.expiresAt) - Date.parse(lease.acquiredAt)).toBe(30 * 60_000);
    expect(harness.checker.configs[0]!.password).toMatch(new RegExp(`^${IPROYAL_BASE}_country-us_session-[A-Za-z0-9]{8}_lifetime-30m$`));

    expect((await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).body).toEqual(renewed.body);
    const detail = (await harness.request("GET", `/api/profiles/${id}`)).body as { proxy: Record<string, unknown> };
    expect(detail.proxy).toMatchObject({ host: "geo.iproyal.com", port: 12321, lastExitIp: "203.0.113.1", lastExitCountry: "US" });

    const second = await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
    expect(second.body).toMatchObject({ renewals: 1, exitIp: "203.0.113.2" });
    const events = (await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body as { fault: string; toExit: string }[];
    expect(events.map((event) => [event.fault, event.toExit])).toEqual([
      ["manual", "203.0.113.2"],
      ["manual", "203.0.113.1"],
    ]);
    const summary = ((await harness.request("GET", "/api/profiles")).body as { proxyState: string }[])[0]!;
    expect(summary.proxyState).toBe("ok");
  });

  it("answers 422 to renew a static proxy or no proxy, and 404 for a missing profile", async () => {
    const statik = await createProfile({ type: "HTTP", host: "proxy.example", port: 8080 });
    expect((await harness.request("POST", `/api/profiles/${statik}/proxy/renew`)).status).toBe(422);
    const bare = await createProfile();
    expect((await harness.request("POST", `/api/profiles/${bare}/proxy/renew`)).status).toBe(422);
    expect((await harness.request("POST", "/api/profiles/nope/proxy/renew")).status).toBe(404);
    expect((await harness.request("GET", "/api/profiles/nope/proxy/events")).status).toBe(404);
  });

  it("answers 502 when every attempt fails, and the profile reads fail", async () => {
    const id = await createProfile(IPROYAL_US);
    const res = await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
    expect(res.status).toBe(502);
    expect((res.body as { message: string }).message).toMatch(/iproyal\.username is not set/);
    const summary = ((await harness.request("GET", "/api/profiles")).body as { proxyState: string }[])[0]!;
    expect(summary.proxyState).toBe("fail");
    const events = (await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body as { fault: string; toExit: null }[];
    expect(events).toMatchObject([{ fault: "manual", toExit: null }]);
  });

  it("answers 502 when the launch acquire fails, and the profile reads fail", async () => {
    const id = await createProfile(IPROYAL_US);
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(502);
    const summary = ((await harness.request("GET", "/api/profiles")).body as { proxyState: string }[])[0]!;
    expect(summary.proxyState).toBe("fail");
    const events = (await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body as { fault: string; message: string }[];
    expect(events).toMatchObject([{ fault: "acquire_failed", toExit: null }]);
    expect(events[0]!.message).toMatch(/iproyal\.username is not set/);
  });

  it("launches a provider profile through the relay with its manager, and renew switches the running lease", async () => {
    await storeIproyalSecrets();
    const id = await createProfile(IPROYAL_US);
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(200);
    expect(harness.relayManagers).toHaveLength(1);
    const manager = harness.relayManagers[0]!;
    const first = manager.current()!;
    expect(first.host).toBe("geo.iproyal.com");

    const renewed = await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
    expect(renewed.status).toBe(200);
    expect(manager.current()).not.toBe(first);
    expect(manager.current()!.password).not.toBe(first.password);
    expect(renewed.body).toMatchObject({ renewals: 1 });
    const faults = ((await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body as { fault: string }[]).map((event) => event.fault);
    expect(faults).toEqual(["manual", "acquired"]);
  });

  it("drops the stored lease and its events when the source changes", async () => {
    await storeIproyalSecrets();
    const id = await createProfile(IPROYAL_US);
    await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
    expect(await keychain.get(`proxy-lease/${id}/password`)).not.toBeNull();

    await harness.request("PATCH", `/api/profiles/${id}`, { proxy: { ...IPROYAL_US, country: "DE" } });
    expect((await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).status).toBe(404);
    expect((await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body).toEqual([]);
    expect(await keychain.get(`proxy-lease/${id}/password`)).toBeNull();
  });

  it("removes the stored static password when a profile switches to a provider source", async () => {
    const id = await createProfile({ type: "HTTP", host: "proxy.example", port: 8080, username: "u", password: "static-pw" });
    const before = (await harness.request("GET", `/api/profiles/${id}`)).body as { proxy: { id: string } };
    expect(await keychain.get(`proxy/${before.proxy.id}/password`)).toBe("static-pw");
    await harness.request("PATCH", `/api/profiles/${id}`, { proxy: IPROYAL_US });
    const detail = (await harness.request("GET", `/api/profiles/${id}`)).body as { proxy: { credentialSet: boolean } };
    expect(detail.proxy.credentialSet).toBe(false);
    expect(await keychain.get(`proxy/${before.proxy.id}/password`)).toBeNull();
  });

  it("renews a Webshare profile to a valid address in the country, skipping the recent exit", async () => {
    await putSecret("webshare.apiKey", WEBSHARE_KEY);
    const id = await createProfile({ source: "provider", provider: "webshare", country: "US" });
    const first = (await harness.request("POST", `/api/profiles/${id}/proxy/renew`)).body as { host: string; expiresAt: null };
    expect(["198.51.100.1", "198.51.100.2"]).toContain(first.host);
    expect(first.expiresAt).toBeNull();
    expect(http.calls[0]).toMatch(/\/api\/v2\/proxy\/list\/\?mode=direct/);
  });

  it("renews a script profile through the script acquire", async () => {
    await putSecret("gw.token", SCRIPT_TOKEN);
    const script = (await harness.request("POST", "/api/proxy-scripts", { source: MOBILE_SCRIPT })).body as { id: string };
    const id = await createProfile({ source: "script", scriptId: script.id, country: "us", params: { zone: "b" } });
    const lease = await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
    expect(lease.body).toMatchObject({ source: "script", host: "gw.example", port: 9000, country: "US" });
    expect(harness.checker.configs.at(-1)).toMatchObject({ username: "u-b" });
    const detail = (await harness.request("GET", `/api/profiles/${id}`)).body as { proxy: Record<string, unknown> };
    expect(detail.proxy).toMatchObject({ source: "script", sourceConfig: { scriptId: script.id, country: "US", params: { zone: "b" } } });
  });

  it("launches a plain PAC script profile with no lease, and answers 422 to renew it", async () => {
    const script = (await harness.request("POST", "/api/proxy-scripts", { source: PLAIN_PAC })).body as { id: string };
    const id = await createProfile({ source: "script", scriptId: script.id });
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(200);
    expect(harness.relayManagers).toHaveLength(1);
    const manager = harness.relayManagers[0]!;
    expect(manager.source.plainPac).toBe(true);
    expect(manager.current()).toBeNull();
    expect(manager.state()).toBe("ok");
    expect(await manager.route("https://example.com/", "example.com")).toBe("DIRECT");

    const renew = await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
    expect(renew.status).toBe(422);
    expect((renew.body as { message: string }).message).toMatch(/plain PAC script, which holds no lease to renew/);
    expect((await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body).toEqual([]);
  });

  it("checks a source profile through its stored lease", async () => {
    await storeIproyalSecrets();
    const id = await createProfile(IPROYAL_US);
    expect((await harness.request("POST", `/api/profiles/${id}/proxy/check`)).status).toBe(422);
    await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
    const res = await harness.request("POST", `/api/profiles/${id}/proxy/check`);
    expect(res.status).toBe(200);
    expect(harness.checker.configs.at(-1)).toMatchObject({ host: "geo.iproyal.com", username: IPROYAL_USER });
  });
});
