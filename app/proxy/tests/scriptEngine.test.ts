import { afterEach, describe, expect, it } from "vitest";
import type { SecretReader } from "../src/lease/types.ts";
import { createScriptSource, parseScript, ScriptError, type ScriptSource, type ScriptSourceOptions } from "../src/script/index.ts";

const IPROYAL_SCRIPT = `
var meta = {
  name: "IPRoyal mobile",
  upstreamHosts: ["geo.iproyal.com"],
  secrets: ["iproyal.username", "iproyal.password"],
  params: { country: "us", lifetimeMinutes: 120 }
};

function acquire(ctx, request) {
  var country = (request.country || ctx.params.country).toLowerCase();
  var minutes = ctx.params.lifetimeMinutes;
  return {
    type: "HTTP",
    host: "geo.iproyal.com",
    port: 12321,
    username: ctx.secret("iproyal.username"),
    password: ctx.secret("iproyal.password") + "_country-" + country +
      "_session-" + ctx.randomString(8) + "_lifetime-" + minutes + "m",
    country: country.toUpperCase(),
    expiresAt: ctx.now() + minutes * 60 * 1000
  };
}

function FindProxyForURL(url, host) {
  if (host === "localhost") return "DIRECT";
  return "PROXY UPSTREAM";
}
`;

const PLAIN_PAC = `
function FindProxyForURL(url, host) {
  if (isPlainHostName(host) || dnsDomainIs(host, ".corp.test")) return "DIRECT";
  if (shExpMatch(host, "*.example.com")) return "PROXY 127.0.0.1:8081";
  if (shExpMatch(url, "http://media.*/video?id=*")) return "HTTPS 127.0.0.1:8443";
  if (isInNet(dnsResolve(host), "10.0.0.0", "255.0.0.0")) return "PROXY 10.0.0.1:3128"; // publish-audit: allow the private range 10/8 in a PAC test
  return "SOCKS5 127.0.0.1:1080; PROXY 127.0.0.1:8082";
}
`;

const NOW = Date.UTC(2026, 10, 19, 12, 0, 0);
const SECRETS = { "iproyal.username": "royaluser", "iproyal.password": "Base9pass" };

function secretReader(values: Record<string, string>): SecretReader {
  return { get: async (name) => values[name] ?? null };
}

const sources: ScriptSource[] = [];

afterEach(() => {
  while (sources.length > 0) sources.pop()?.dispose();
});

async function source(script: string, options: Partial<ScriptSourceOptions> = {}): Promise<ScriptSource> {
  const created = await createScriptSource({ id: "s1", source: script, secrets: secretReader(SECRETS), now: () => NOW, ...options });
  sources.push(created);
  return created;
}

describe("plain PAC", () => {
  it("routes an unchanged PAC file by host", async () => {
    const pac = await source(PLAIN_PAC);
    expect(pac.plainPac).toBe(true);
    expect(pac.meta).toBeNull();
    expect(pac.upstreamHosts).toEqual([]);
    expect(await pac.route("https://intranet/", "intranet")).toBe("DIRECT");
    expect(await pac.route("https://wiki.corp.test/", "wiki.corp.test")).toBe("DIRECT");
    expect(await pac.route("https://www.example.com/", "www.example.com")).toBe("PROXY 127.0.0.1:8081");
    expect(await pac.route("http://media.site.test/video?id=7", "media.site.test")).toBe("HTTPS 127.0.0.1:8443");
    expect(await pac.route("https://other.test/", "other.test")).toBe("SOCKS5 127.0.0.1:1080; PROXY 127.0.0.1:8082");
  });

  it("refuses acquire on a plain PAC script", async () => {
    const pac = await source(PLAIN_PAC);
    await expect(pac.acquire({ profileId: "p1", params: {} })).rejects.toThrow(/plain PAC and has no acquire/);
  });

  it("answers DNS helpers as unresolved and keeps the standard helpers", async () => {
    const pac = await source(`function FindProxyForURL(url, host) {
      return [dnsResolve(host), isResolvable(host), isInNet(host, "1.0.0.0", "255.0.0.0"), myIpAddress(), // publish-audit: allow a netmask in a PAC call
        localHostOrDomainIs("www", "www.example.com"), localHostOrDomainIs("home", "www.example.com"),
        dnsDomainLevels("a.b.c"), convert_addr("1.1.1.1"), shExpMatch("a(b).test", "a(b).*")].join(",");
    }`);
    expect(await pac.route("https://example.com/", "example.com")).toBe(",false,false,127.0.0.1,true,false,2,16843009,true");
  });

  it("evaluates weekdayRange, dateRange and timeRange against the injected clock", async () => {
    // NOW is Thursday 2026-11-19 12:00 UTC.
    const pac = await source(`function FindProxyForURL(url, host) {
      return [weekdayRange("MON", "FRI", "GMT"), weekdayRange("SAT", "SUN", "GMT"), weekdayRange("THU", "GMT"),
        dateRange("NOV", "GMT"), dateRange(1, "NOV", 2026, 30, "NOV", 2026, "GMT"), dateRange("JAN", "MAR", "GMT"),
        dateRange(2026, "GMT"), timeRange(9, 17, "GMT"), timeRange(13, "GMT"), timeRange(11, 30, 12, 30, "GMT"),
        timeRange(22, 2, "GMT")].join(",");
    }`);
    expect(await pac.route("https://example.com/", "example.com")).toBe(
      "true,false,true,true,true,false,true,true,false,true,false",
    );
  });

  it("refuses a route result that is not a string", async () => {
    const pac = await source(`function FindProxyForURL() { return 42; }`);
    await expect(pac.route("https://example.com/", "example.com")).rejects.toThrow(/returned 42, not a string/);
  });
});

describe("lifecycle script", () => {
  it("returns PROXY UPSTREAM when it has no FindProxyForURL", async () => {
    const script = IPROYAL_SCRIPT.replace(/function FindProxyForURL[\s\S]*$/, "");
    const lifecycle = await source(script);
    expect(lifecycle.plainPac).toBe(false);
    expect(await lifecycle.route("https://example.com/", "example.com")).toBe("PROXY UPSTREAM");
  });

  it("builds the IPRoyal session password of spec 2.7", async () => {
    const iproyal = await source(IPROYAL_SCRIPT);
    expect(iproyal.kind).toBe("script");
    expect(iproyal.name).toBe("s1");
    expect(iproyal.upstreamHosts).toEqual(["geo.iproyal.com"]);
    const lease = await iproyal.acquire({ profileId: "p1", params: {} });
    expect(lease.type).toBe("HTTP");
    expect(lease.host).toBe("geo.iproyal.com");
    expect(lease.port).toBe(12321);
    expect(lease.username).toBe("royaluser");
    expect(lease.password).toMatch(/^Base9pass_country-us_session-[A-Za-z0-9]{8}_lifetime-120m$/);
    expect(lease.country).toBe("US");
    expect(lease.acquiredAt).toBe(NOW);
    expect(lease.expiresAt).toBe(NOW + 120 * 60 * 1000);
    expect(await iproyal.route("http://localhost/", "localhost")).toBe("DIRECT");
    expect(await iproyal.route("https://example.com/", "example.com")).toBe("PROXY UPSTREAM");
  });

  it("uses the request country and gives a new session key on each acquire", async () => {
    const iproyal = await source(IPROYAL_SCRIPT);
    const first = await iproyal.acquire({ profileId: "p1", country: "DE", params: {} });
    const second = await iproyal.acquire({ profileId: "p1", country: "DE", params: {} });
    expect(first.password).toMatch(/_country-de_/);
    expect(first.country).toBe("DE");
    expect(first.password).not.toBe(second.password);
  });

  it("merges meta.params, source params and request params in that order", async () => {
    const script = `var meta = { name: "p", upstreamHosts: ["h.test"], secrets: [], params: { a: 1, b: 1, c: 1 } };
      function acquire(ctx) { ctx.log(JSON.stringify(ctx.params)); return { type: "SOCKS5", host: "h.test", port: 1080 }; }`;
    const merged = await source(script, { params: { b: 2, c: 2 } });
    await merged.acquire({ profileId: "p1", params: { c: 3 } });
    expect(merged.logs()).toEqual(['{"a":1,"b":2,"c":3}']);
  });

  it("calls renew without the lease password and gives up on null", async () => {
    const script = `var meta = { name: "r", upstreamHosts: ["h.test"], secrets: [], params: {} };
      function acquire() { return { type: "HTTP", host: "h.test", port: 8080, username: "u", password: "p" }; }
      function renew(ctx, lease, fault) { ctx.log(fault + " " + typeof lease.password + " " + lease.username + " " + lease.host); return null; }`;
    const renewing = await source(script);
    const lease = await renewing.acquire({ profileId: "p1", params: {} });
    expect(await renewing.renew(lease, "expired", { profileId: "p1", params: {} })).toBeNull();
    expect(renewing.logs()).toEqual(["expired undefined u h.test"]);
  });

  it("returns the lease from renew when it gives one", async () => {
    const script = `var meta = { name: "r", upstreamHosts: ["a.test", "b.test"], secrets: [], params: {} };
      function acquire() { return { type: "HTTP", host: "a.test", port: 8080 }; }
      function renew(ctx, lease) { return { type: "HTTP", host: lease.host === "a.test" ? "b.test" : "a.test", port: 8080 }; }`;
    const renewing = await source(script);
    const lease = await renewing.acquire({ profileId: "p1", params: {} });
    const next = await renewing.renew(lease, "auth_rejected", { profileId: "p1", params: {} });
    expect(next?.host).toBe("b.test");
  });

  it("calls acquire for renew when the script has no renew", async () => {
    const iproyal = await source(IPROYAL_SCRIPT);
    const lease = await iproyal.acquire({ profileId: "p1", params: {} });
    const next = await iproyal.renew(lease, "expired", { profileId: "p1", params: {} });
    expect(next?.host).toBe("geo.iproyal.com");
    expect(next?.password).not.toBe(lease.password);
  });

  it("refuses a lease with a bad type, port or country", async () => {
    const make = (lease: string) =>
      source(`var meta = { name: "b", upstreamHosts: ["h.test"], secrets: [], params: {} }; function acquire() { return ${lease}; }`);
    const request = { profileId: "p1", params: {} };
    await expect((await make(`{ type: "SSH", host: "h.test", port: 22 }`)).acquire(request)).rejects.toThrow(/type "SSH"/);
    await expect((await make(`{ type: "HTTP", host: "h.test", port: 70000 }`)).acquire(request)).rejects.toThrow(/port 70000/);
    await expect((await make(`{ type: "HTTP", host: "h.test", port: 1.5 }`)).acquire(request)).rejects.toThrow(/port 1.5/);
    await expect((await make(`{ type: "HTTP", host: "h.test", port: 80, country: "USA" }`)).acquire(request)).rejects.toThrow(/country "USA"/);
    await expect((await make(`{ type: "HTTP", host: "h.test", port: 80, expiresAt: "soon" }`)).acquire(request)).rejects.toThrow(/expiresAt/);
    await expect((await make(`null`)).acquire(request)).rejects.toThrow(/returned null, not a lease/);
    const lower = await (await make(`{ type: "HTTPS", host: "h.test", port: 443, country: "fr" }`)).acquire(request);
    expect(lower.country).toBe("FR");
  });

  it("uses the injected random bytes and alphabet for ctx.randomString", async () => {
    const script = `var meta = { name: "r", upstreamHosts: ["h.test"], secrets: [], params: {} };
      function acquire(ctx) { ctx.log(ctx.randomString(6, "ab")); ctx.log(ctx.randomString(4)); return { type: "HTTP", host: "h.test", port: 80 }; }`;
    let counter = 0;
    const randomBytes = (count: number) => Uint8Array.from({ length: count }, () => counter++ % 256);
    const random = await source(script, { randomBytes });
    await random.acquire({ profileId: "p1", params: {} });
    expect(random.logs()).toEqual(["ababab", "MNOP"]);
  });

  it("refuses a bad ctx.randomString length", async () => {
    const script = `var meta = { name: "r", upstreamHosts: ["h.test"], secrets: [], params: {} };
      function acquire(ctx) { ctx.randomString(0); }`;
    const random = await source(script);
    await expect(random.acquire({ profileId: "p1", params: {} })).rejects.toThrow(/length 0/);
  });

  it("refuses every call after dispose", async () => {
    const iproyal = await source(IPROYAL_SCRIPT);
    iproyal.dispose();
    await expect(iproyal.route("https://example.com/", "example.com")).rejects.toThrow(/disposed/);
    await expect(iproyal.acquire({ profileId: "p1", params: {} })).rejects.toThrow(/disposed/);
  });
});

describe("parseScript", () => {
  it("reads meta and the hooks of a lifecycle script", async () => {
    const parsed = await parseScript(IPROYAL_SCRIPT);
    expect(parsed).toEqual({
      meta: {
        name: "IPRoyal mobile",
        upstreamHosts: ["geo.iproyal.com"],
        secrets: ["iproyal.username", "iproyal.password"],
        params: { country: "us", lifetimeMinutes: 120 },
        gate: null,
      },
      hasAcquire: true,
      hasRenew: false,
      hasRoute: true,
      hasAccept: false,
      plainPac: false,
    });
  });

  it("accepts a plain PAC file with no meta", async () => {
    const parsed = await parseScript(PLAIN_PAC);
    expect(parsed).toEqual({ meta: null, hasAcquire: false, hasRenew: false, hasRoute: true, hasAccept: false, plainPac: true });
  });

  it("evaluates the script as a classic script, not a module", async () => {
    await expect(parseScript(`export function FindProxyForURL() { return "DIRECT"; }`)).rejects.toThrow(/SyntaxError/);
  });

  it("refuses a syntax error", async () => {
    const error = await parseScript(`function FindProxyForURL(url, host) { return "DIRECT"`).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScriptError);
    expect((error as Error).message).toMatch(/SyntaxError/);
  });

  it("refuses a bad meta", async () => {
    const acquire = `function acquire() { return null; }`;
    await expect(parseScript(`var meta = "x"; ${acquire}`)).rejects.toThrow(/meta is not an object/);
    await expect(parseScript(`var meta = { name: "n", upstreamHosts: "h", secrets: [], params: {} }; ${acquire}`)).rejects.toThrow(
      /meta.upstreamHosts is not an array/,
    );
    await expect(parseScript(`var meta = { name: "n", upstreamHosts: [], secrets: [1], params: {} }; ${acquire}`)).rejects.toThrow(
      /meta.secrets is not an array/,
    );
    await expect(parseScript(`var meta = { name: "n", upstreamHosts: [], secrets: [], params: [] }; ${acquire}`)).rejects.toThrow(
      /meta.params is not an object/,
    );
    await expect(parseScript(`var meta = { upstreamHosts: [], secrets: [], params: {} }; ${acquire}`)).rejects.toThrow(/meta.name/);
  });

  it("refuses a script with no hook, acquire with no meta, and renew with no acquire", async () => {
    await expect(parseScript(`var x = 1;`)).rejects.toThrow(/neither FindProxyForURL nor acquire/);
    await expect(parseScript(`function acquire() { return null; }`)).rejects.toThrow(/acquire but no meta/);
    await expect(parseScript(`function FindProxyForURL() { return "DIRECT"; } function renew() { return null; }`)).rejects.toThrow(
      /renew but no acquire/,
    );
    await expect(parseScript(`   `)).rejects.toThrow(/source is empty/);
  });

  it("refuses an error thrown at the top level", async () => {
    await expect(parseScript(`throw new Error("boom"); function FindProxyForURL() {}`)).rejects.toThrow(/The script threw Error: boom/);
  });
});
