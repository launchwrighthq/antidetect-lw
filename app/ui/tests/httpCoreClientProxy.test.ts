import { describe, expect, it, vi } from "vitest";
import { CoreApiError, HttpCoreClient } from "../src/api/client.ts";

type FetchArgs = [input: string, init?: RequestInit];

function respond(body: unknown, status = 200): Response {
  if (status === 204) return new Response(null, { status });
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function clientFor(body: unknown, status = 200) {
  const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () => respond(body, status));
  return { fetchImpl, client: new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch }) };
}

function call(fetchImpl: ReturnType<typeof clientFor>["fetchImpl"]) {
  const [url, init] = fetchImpl.mock.calls[0] as FetchArgs;
  return { url, method: init?.method, body: init?.body === undefined ? undefined : JSON.parse(init.body as string) };
}

describe("HttpCoreClient lease routes", () => {
  it("reads the lease from GET /proxy/lease", async () => {
    const { fetchImpl, client } = clientFor({ source: "provider", host: "geo.iproyal.com" });
    expect(await client.getProxyLease("p 1")).toEqual({ source: "provider", host: "geo.iproyal.com" });
    expect(call(fetchImpl)).toEqual({ url: "/api/profiles/p%201/proxy/lease", method: "GET", body: undefined });
  });

  it("gives null when no lease is stored (404)", async () => {
    const { client } = clientFor({ message: "no lease" }, 404);
    expect(await client.getProxyLease("p1")).toBeNull();
  });

  it("throws other lease errors with the core message", async () => {
    const { client } = clientFor({ message: "core down" }, 500);
    await expect(client.getProxyLease("p1")).rejects.toThrow(new CoreApiError(500, "core down"));
  });

  it("renews with an empty POST and surfaces a 502 message", async () => {
    const ok = clientFor({ exitIp: "203.0.113.4" });
    await ok.client.renewProxyLease("p1");
    expect(call(ok.fetchImpl)).toEqual({ url: "/api/profiles/p1/proxy/renew", method: "POST", body: undefined });

    const failed = clientFor({ message: "every attempt failed" }, 502);
    await expect(failed.client.renewProxyLease("p1")).rejects.toMatchObject({ status: 502, message: "every attempt failed" });
  });

  it("lists the lease events", async () => {
    const { fetchImpl, client } = clientFor([]);
    await client.listProxyEvents("p1");
    expect(call(fetchImpl).url).toBe("/api/profiles/p1/proxy/events");
  });
});

describe("HttpCoreClient script routes", () => {
  it("lists, reads, creates, updates and deletes scripts", async () => {
    const list = clientFor([]);
    await list.client.listProxyScripts();
    expect(call(list.fetchImpl)).toMatchObject({ url: "/api/proxy-scripts", method: "GET" });

    const read = clientFor({ id: "s1" });
    await read.client.getProxyScript("s1");
    expect(call(read.fetchImpl)).toMatchObject({ url: "/api/proxy-scripts/s1", method: "GET" });

    const create = clientFor({ id: "s2" }, 201);
    await create.client.createProxyScript({ source: "var meta = {};", name: "A" });
    expect(call(create.fetchImpl)).toEqual({
      url: "/api/proxy-scripts",
      method: "POST",
      body: { source: "var meta = {};", name: "A" },
    });

    const update = clientFor({ id: "s1" });
    await update.client.updateProxyScript("s1", { source: "x" });
    expect(call(update.fetchImpl)).toEqual({ url: "/api/proxy-scripts/s1", method: "PUT", body: { source: "x" } });

    const remove = clientFor(null, 204);
    await remove.client.deleteProxyScript("s1");
    expect(call(remove.fetchImpl)).toMatchObject({ url: "/api/proxy-scripts/s1", method: "DELETE" });
  });

  it("duplicates a built-in with an empty POST and surfaces a 409 message", async () => {
    const ok = clientFor({ id: "s9", builtin: false }, 201);
    expect(await ok.client.duplicateProxyScript("builtin:iproyal-sticky-gated")).toEqual({ id: "s9", builtin: false });
    expect(call(ok.fetchImpl)).toEqual({
      url: "/api/proxy-scripts/builtin%3Aiproyal-sticky-gated/duplicate",
      method: "POST",
      body: undefined,
    });

    const refused = clientFor({ message: "built-in scripts are read-only; duplicate it to change it" }, 409);
    await expect(refused.client.updateProxyScript("builtin:iproyal-sticky-gated", { source: "x" })).rejects.toMatchObject({
      status: 409,
      message: "built-in scripts are read-only; duplicate it to change it",
    });
  });

  it("posts the test request", async () => {
    const { fetchImpl, client } = clientFor({ lease: null, route: null, logs: [], check: null, error: null });
    await client.testProxyScript("s1", { country: "US", check: true });
    expect(call(fetchImpl)).toEqual({
      url: "/api/proxy-scripts/s1/test",
      method: "POST",
      body: { country: "US", check: true },
    });
  });
});

describe("HttpCoreClient secret routes", () => {
  it("lists secrets, writes a value with PUT and clears with DELETE", async () => {
    const list = clientFor([{ name: "iproyal.username", set: true }]);
    expect(await list.client.listProxySecrets()).toEqual([{ name: "iproyal.username", set: true }]);
    expect(call(list.fetchImpl)).toMatchObject({ url: "/api/proxy-secrets", method: "GET" });

    const put = clientFor(null, 204);
    await put.client.setProxySecret("iproyal.password", "fake-value");
    expect(call(put.fetchImpl)).toEqual({
      url: "/api/proxy-secrets/iproyal.password",
      method: "PUT",
      body: { value: "fake-value" },
    });

    const remove = clientFor(null, 204);
    await remove.client.deleteProxySecret("webshare.apiKey");
    expect(call(remove.fetchImpl)).toMatchObject({ url: "/api/proxy-secrets/webshare.apiKey", method: "DELETE" });
  });
});

describe("HttpCoreClient proxy accounts and value routes (proxy screen spec 2.3, 2.6, 2.7)", () => {
  it("reads one secret value from the value route", async () => {
    const { fetchImpl, client } = clientFor({ name: "webshare.team-b.apiKey", value: "fake-value" });
    expect(await client.getProxySecretValue("webshare.team-b.apiKey")).toBe("fake-value");
    expect(call(fetchImpl)).toMatchObject({ url: "/api/proxy-secrets/webshare.team-b.apiKey/value", method: "GET" });
  });

  it("keeps the 403 status of a refused value route", async () => {
    const { client } = clientFor({ message: "forbidden", code: "forbidden_host" }, 403);
    await expect(client.getProxySecretValue("webshare.apiKey")).rejects.toMatchObject({ status: 403, code: "forbidden_host" });
  });

  it("lists, creates, renames and removes accounts", async () => {
    const list = clientFor([]);
    await list.client.listProxyAccounts();
    expect(call(list.fetchImpl)).toMatchObject({ url: "/api/proxy-accounts", method: "GET" });

    const create = clientFor({ id: "a1" }, 201);
    await create.client.createProxyAccount({ provider: "webshare", label: "Team B", slug: "team-b" });
    expect(call(create.fetchImpl)).toEqual({
      url: "/api/proxy-accounts",
      method: "POST",
      body: { provider: "webshare", label: "Team B", slug: "team-b" },
    });

    const rename = clientFor({ id: "a1" });
    await rename.client.renameProxyAccount("a1", "Team C");
    expect(call(rename.fetchImpl)).toEqual({ url: "/api/proxy-accounts/a1", method: "PATCH", body: { label: "Team C" } });

    const remove = clientFor(null, 204);
    await remove.client.deleteProxyAccount("a1");
    expect(call(remove.fetchImpl)).toMatchObject({ url: "/api/proxy-accounts/a1", method: "DELETE" });
  });

  it("gives the count of an account in use as fields.profiles", async () => {
    const { client } = clientFor({ message: "in use", code: "account_in_use", profiles: 3 }, 409);
    await expect(client.deleteProxyAccount("a1")).rejects.toMatchObject({ code: "account_in_use", fields: { profiles: 3 } });
  });

  it("lists, reads and clears the import keys", async () => {
    const list = clientFor([{ provider: "webshare", set: true }]);
    expect(await list.client.listProviderKeys()).toEqual([{ provider: "webshare", set: true }]);
    expect(call(list.fetchImpl)).toMatchObject({ url: "/api/proxy/providers/keys", method: "GET" });

    const value = clientFor({ provider: "webshare", value: "fake-key" });
    expect(await value.client.getProviderKeyValue("webshare")).toBe("fake-key");
    expect(call(value.fetchImpl)).toMatchObject({ url: "/api/proxy/providers/webshare/key/value", method: "GET" });

    const remove = clientFor(null, 204);
    await remove.client.deleteProviderKey("dataimpulse");
    expect(call(remove.fetchImpl)).toMatchObject({ url: "/api/proxy/providers/dataimpulse/key", method: "DELETE" });
  });

  it("asks the countries of an account", async () => {
    const own = clientFor({ countries: [], note: null });
    await own.client.listProxyCountries({ provider: "webshare", account: "team-b" });
    expect(call(own.fetchImpl)).toMatchObject({ url: "/api/proxy/countries?provider=webshare&account=team-b" });

    const fallback = clientFor({ countries: [], note: null });
    await fallback.client.listProxyCountries({ provider: "webshare" });
    expect(call(fallback.fetchImpl)).toMatchObject({ url: "/api/proxy/countries?provider=webshare" });
  });
});
