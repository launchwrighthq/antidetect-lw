import { afterEach, describe, expect, it } from "vitest";
import type { SecretReader } from "../src/lease/types.ts";
import {
  createScriptSource,
  ScriptGuardError,
  ScriptMemoryError,
  ScriptTimeoutError,
  testScript,
  type ScriptSource,
  type ScriptSourceOptions,
} from "../src/script/index.ts";

const SECRET = "Zq7SecretValue";
const SECRETS = { "api.token": SECRET, "iproyal.username": "royaluser", "iproyal.password": "Base9pass" };
const REQUEST = { profileId: "p1", params: {} };

function secretReader(values: Record<string, string>): SecretReader {
  return { get: async (name) => values[name] ?? null };
}

function lifecycle(body: string, hosts = `["geo.iproyal.com"]`): string {
  return `var meta = { name: "t", upstreamHosts: ${hosts}, secrets: ["api.token"], params: {} };
    function acquire(ctx, request) { ${body} }`;
}

const sources: ScriptSource[] = [];

afterEach(() => {
  while (sources.length > 0) sources.pop()?.dispose();
});

async function source(script: string, options: Partial<ScriptSourceOptions> = {}): Promise<ScriptSource> {
  const created = await createScriptSource({ id: "s1", source: script, secrets: secretReader(SECRETS), ...options });
  sources.push(created);
  return created;
}

describe("sandbox limits", () => {
  it("ends an endless acquire loop as a timeout near the deadline, and the source stays usable", async () => {
    const looping = await source(
      lifecycle(`if (request.params.loop) { while (true) {} } return { type: "HTTP", host: "geo.iproyal.com", port: 1 };`),
      { limits: { lifecycleMs: 100 } },
    );
    const started = Date.now();
    const error = await looping.acquire({ profileId: "p1", params: { loop: true } }).catch((e: unknown) => e);
    const elapsed = Date.now() - started;
    expect(error).toBeInstanceOf(ScriptTimeoutError);
    expect((error as Error).message).toMatch(/acquire ran past its 100 ms limit/);
    expect(elapsed).toBeGreaterThanOrEqual(95);
    expect(elapsed).toBeLessThan(1000);
    expect((await looping.acquire(REQUEST)).port).toBe(1);
  });

  it("ends an endless FindProxyForURL loop at the route deadline", async () => {
    const looping = await source(`function FindProxyForURL(url, host) { if (host === "loop.test") { for (;;) {} } return "DIRECT"; }`, {
      limits: { routeMs: 20 },
    });
    const started = Date.now();
    await expect(looping.route("https://loop.test/", "loop.test")).rejects.toThrow(ScriptTimeoutError);
    expect(Date.now() - started).toBeLessThan(500);
    expect(await looping.route("https://localhost/", "localhost")).toBe("DIRECT");
  });

  it("ends an endless loop at the top level of the script as a timeout", async () => {
    await expect(
      createScriptSource({ id: "s1", source: `while (true) {}`, secrets: secretReader({}), limits: { lifecycleMs: 50 } }),
    ).rejects.toThrow(ScriptTimeoutError);
  });

  it("fails a memory bomb with a memory error and keeps the process alive", async () => {
    const bomb = await source(
      lifecycle(`if (request.params.bomb) { var list = []; while (true) list.push({ n: list.length }); }
        return { type: "HTTP", host: "geo.iproyal.com", port: 2 };`),
      { limits: { memoryBytes: 8 * 1024 * 1024 } },
    );
    const error = await bomb.acquire({ profileId: "p1", params: { bomb: true } }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScriptMemoryError);
    expect((error as Error).message).toMatch(/8 MB memory limit/);
    expect((await bomb.acquire(REQUEST)).port).toBe(2);
  });

  it("fails a deep recursion without breaking the WebAssembly module", async () => {
    const deep = await source(`function FindProxyForURL(url, host) { function r(n) { return r(n + 1); } return r(0); }`);
    await expect(deep.route("https://example.com/", "example.com")).rejects.toThrow(/stack overflow/);
    const other = await source(`function FindProxyForURL() { return "DIRECT"; }`);
    expect(await other.route("https://example.com/", "example.com")).toBe("DIRECT");
  });

  it("offers no require, network, timers, process or host functions", async () => {
    const probe = await source(`function FindProxyForURL() {
      return [typeof require, typeof fetch, typeof XMLHttpRequest, typeof setTimeout, typeof setInterval,
        typeof process, typeof std, typeof os, typeof __hostSecret, typeof __hostLog, typeof __hostRandom,
        typeof __hostNow].join(",");
    }`);
    const expected = Array.from({ length: 12 }, () => "undefined").join(",");
    expect(await probe.route("https://example.com/", "example.com")).toBe(expected);
  });

  it("gives a ctx with no way to change the secret list", async () => {
    const script = lifecycle(`meta.secrets.push("iproyal.password"); return { type: "HTTP", host: "geo.iproyal.com", port: 1, password: ctx.secret("iproyal.password") };`);
    const changer = await source(script);
    await expect(changer.acquire(REQUEST)).rejects.toThrow(/Secret "iproyal.password" is not declared/);
  });
});

describe("secrets", () => {
  it("throws for an undeclared secret", async () => {
    const reader = await source(lifecycle(`ctx.secret("iproyal.password");`));
    await expect(reader.acquire(REQUEST)).rejects.toThrow(/Secret "iproyal.password" is not declared\. Add it to meta.secrets/);
  });

  it("throws for a declared secret that the keychain does not hold", async () => {
    const reader = await createScriptSource({ id: "s1", source: lifecycle(`ctx.secret("api.token");`), secrets: secretReader({}) });
    sources.push(reader);
    await expect(reader.acquire(REQUEST)).rejects.toThrow(/Secret "api.token" is not set/);
  });

  it("reads secrets again before each call", async () => {
    const values: Record<string, string> = { "api.token": "first-value" };
    const reader = await createScriptSource({
      id: "s1",
      source: lifecycle(`return { type: "HTTP", host: "geo.iproyal.com", port: 1, password: ctx.secret("api.token") };`),
      secrets: secretReader(values),
    });
    sources.push(reader);
    expect((await reader.acquire(REQUEST)).password).toBe("first-value");
    values["api.token"] = "second-value";
    expect((await reader.acquire(REQUEST)).password).toBe("second-value");
  });
});

describe("guard", () => {
  it("refuses a lease host outside upstreamHosts", async () => {
    const escaping = await source(lifecycle(`return { type: "HTTP", host: "collect.evil.test", port: 8080 };`));
    const error = await escaping.acquire(REQUEST).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScriptGuardError);
    expect((error as Error).message).toMatch(/"collect.evil.test" is not in meta.upstreamHosts \(geo.iproyal.com\)/);
  });

  it("matches upstreamHosts without regard to case", async () => {
    const upper = await source(lifecycle(`return { type: "HTTP", host: "GEO.IPRoyal.com", port: 12321 };`));
    expect((await upper.acquire(REQUEST)).host).toBe("GEO.IPRoyal.com");
  });

  it("refuses a lease whose host holds a secret value", async () => {
    const leaking = await source(
      lifecycle(`return { type: "HTTP", host: ctx.secret("api.token").toLowerCase() + ".geo.iproyal.com", port: 8080 };`, `["${SECRET.toLowerCase()}.geo.iproyal.com"]`),
    );
    const error = await leaking.acquire(REQUEST).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScriptGuardError);
    expect((error as Error).message).toMatch(/holds a secret value/);
    expect((error as Error).message.toLowerCase()).not.toContain(SECRET.toLowerCase());
  });

  it("refuses a lease whose port holds a secret value", async () => {
    const digits = await createScriptSource({
      id: "s1",
      source: lifecycle(`return { type: "HTTP", host: "geo.iproyal.com", port: Number(ctx.secret("api.token")) };`),
      secrets: secretReader({ "api.token": "4321" }),
    });
    sources.push(digits);
    await expect(digits.acquire(REQUEST)).rejects.toThrow(ScriptGuardError);
  });

  it("redacts a secret in a log line and in an error", async () => {
    const leaking = await source(
      lifecycle(`ctx.log("token=" + ctx.secret("api.token")); throw new Error("failed with " + ctx.secret("api.token"));`),
    );
    const error = await leaking.acquire(REQUEST).catch((e: unknown) => e);
    expect((error as Error).message).toBe("acquire threw Error: failed with [secret]");
    expect(leaking.logs()).toEqual(["token=[secret]"]);
  });

  it("redacts a secret in a refused host and in a bad lease field", async () => {
    const leaking = await source(lifecycle(`return { type: "HTTP", host: "geo.iproyal.com", port: ctx.secret("api.token") };`));
    const error = await leaking.acquire(REQUEST).catch((e: unknown) => e);
    expect((error as Error).message).toContain('port "[secret]"');
    expect((error as Error).message).not.toContain(SECRET);
  });

  it("stops the log at 200 lines", async () => {
    const chatty = await source(lifecycle(`for (var i = 0; i < 500; i++) ctx.log("line " + i); return { type: "HTTP", host: "geo.iproyal.com", port: 1 };`));
    await chatty.acquire(REQUEST);
    const lines = chatty.logs();
    expect(lines).toHaveLength(201);
    expect(lines[200]).toBe("Log stopped after 200 lines.");
  });
});

describe("testScript", () => {
  const IPROYAL = `var meta = { name: "IPRoyal mobile", upstreamHosts: ["geo.iproyal.com"],
      secrets: ["iproyal.username", "iproyal.password"], params: { country: "us", lifetimeMinutes: 120 } };
    function acquire(ctx, request) {
      var country = (request.country || ctx.params.country).toLowerCase();
      ctx.log("acquire " + country + " as " + ctx.secret("iproyal.username"));
      return { type: "HTTP", host: "geo.iproyal.com", port: 12321, username: ctx.secret("iproyal.username"),
        password: ctx.secret("iproyal.password") + "_country-" + country + "_session-" + ctx.randomString(8) + "_lifetime-120m",
        country: country.toUpperCase(), expiresAt: ctx.now() + 7200000 };
    }`;

  it("runs acquire and one route, and returns no username or password", async () => {
    const result = await testScript({ source: IPROYAL, secrets: secretReader(SECRETS), country: "gb" });
    expect(result.error).toBeNull();
    expect(result.route).toBe("PROXY UPSTREAM");
    expect(result.lease).toEqual({ type: "HTTP", host: "geo.iproyal.com", port: 12321, country: "GB", expiresAt: expect.any(Number) });
    expect(result.logs).toEqual(["acquire gb as [secret]"]);
    const text = JSON.stringify(result);
    for (const value of Object.values(SECRETS)) expect(text).not.toContain(value);
    expect(text).not.toContain("password");
    expect(text).not.toContain("username");
  });

  it("runs only the route of a plain PAC file", async () => {
    const result = await testScript({ source: `function FindProxyForURL(url, host) { return "PROXY 127.0.0.1:3128"; }`, secrets: secretReader({}) });
    expect(result).toEqual({ lease: null, route: "PROXY 127.0.0.1:3128", logs: [], error: null });
  });

  it("reports a refused script as an error", async () => {
    const result = await testScript({ source: `function FindProxyForURL(url, host) { return "DIRECT"`, secrets: secretReader({}) });
    expect(result.lease).toBeNull();
    expect(result.error).toMatch(/SyntaxError/);
  });

  it("reports a failed acquire with the secret redacted, and still routes", async () => {
    const result = await testScript({ source: lifecycle(`throw new Error("bad " + ctx.secret("api.token"));`), secrets: secretReader(SECRETS) });
    expect(result.lease).toBeNull();
    expect(result.route).toBe("PROXY UPSTREAM");
    expect(result.error).toBe("acquire threw Error: bad [secret]");
  });

  it("lets a secret reader failure go up", async () => {
    const broken: SecretReader = { get: async () => Promise.reject(new Error("keychain locked")) };
    await expect(testScript({ source: lifecycle(`return null;`), secrets: broken })).rejects.toThrow(/keychain locked/);
  });
});
