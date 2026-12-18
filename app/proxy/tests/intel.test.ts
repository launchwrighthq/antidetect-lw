// The IP intel lookup and merge (spec D42) over JSON in the shapes of the three
// sources. A fake HTTP client serves the fixtures, so no test reaches the
// network.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createIpIntelLookup, mergeIntel, type HttpResponse, type JsonHttpClient } from "../src/index.ts";

const FIXTURES = join(import.meta.dirname, "fixtures", "intel");
const CHECKED_AT = new Date("2026-11-20T00:00:00.000Z");

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
}

function fixtureName(url: string): string {
  const ip = /(\d+\.\d+\.\d+\.\d+)/.exec(url)?.[1];
  if (url.startsWith("http://ip-api.com/")) return `ip-api-com-${ip}.json`;
  if (url.startsWith("https://ipwho.is/")) return `ipwho-is-${ip}.json`;
  if (url.startsWith("https://ipinfo.io/")) return `ipinfo-io-${ip}.json`;
  throw new Error(`no fixture for ${url}`);
}

// Serves the recorded body per URL. `override` replaces the answer of one host.
function fixtureHttp(override: Record<string, (signal?: AbortSignal) => Promise<HttpResponse>> = {}): JsonHttpClient {
  return {
    async getJson(url, options) {
      const host = new URL(url).host;
      if (override[host]) return override[host](options?.signal);
      return { status: 200, body: fixture(fixtureName(url)) };
    },
  };
}

function lookup(http: JsonHttpClient, timeoutMs?: number) {
  return createIpIntelLookup({ http, timeoutMs, now: () => CHECKED_AT });
}

describe("IP intel lookup", () => {
  it("merges a residential-looking proxy exit that ip-api.com flags as a proxy", async () => {
    const intel = await lookup(fixtureHttp()).lookup("203.0.113.81");
    expect(intel).toEqual({
      ip: "203.0.113.81",
      country: "US",
      region: "Ohio",
      city: "Columbus",
      isp: "Example Broadband Inc",
      org: "Example Networks",
      asn: "AS64500",
      connection: "residential",
      vpn: null,
      proxy: true,
      tor: null,
      hosting: false,
      geo: { lat: 39.9612, lon: -82.9988 },
      sources: [
        { name: "ip-api.com", ok: true },
        { name: "ipwho.is", ok: true },
        { name: "ipinfo.io", ok: true },
      ],
      checkedAt: "2026-11-20T00:00:00.000Z",
    });
  });

  it("reads a hosting address as a data center", async () => {
    const intel = await lookup(fixtureHttp()).lookup("8.8.8.8");
    expect(intel.connection).toBe("datacenter");
    expect(intel.hosting).toBe(true);
    expect(intel.asn).toBe("AS15169");
    expect(intel.org).toBe("Google Public DNS");
  });

  it("keeps the other sources when one fails, and records the failure", async () => {
    const http = fixtureHttp({ "ip-api.com": async () => ({ status: 429, body: null }) });
    const intel = await lookup(http).lookup("8.8.8.8");
    expect(intel.sources[0]).toEqual({ name: "ip-api.com", ok: false, note: "ip-api.com rate limit reached (HTTP 429)" });
    expect(intel.country).toBe("US");
    expect(intel.org).toBe("Google LLC");
    expect(intel.asn).toBe("AS15169");
    // No source left that answers the flags.
    expect(intel.connection).toBe("unknown");
    expect(intel.hosting).toBeNull();
    expect(intel.proxy).toBeNull();
  });

  it("notes a source that misses its deadline", async () => {
    const hang = (signal?: AbortSignal) =>
      new Promise<HttpResponse>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
    const intel = await lookup(fixtureHttp({ "ipwho.is": hang }), 20).lookup("8.8.8.8");
    expect(intel.sources[1]).toEqual({ name: "ipwho.is", ok: false, note: "no answer within 20 ms" });
    expect(intel.sources.filter((source) => source.ok)).toHaveLength(2);
  });

  it("returns every source refusal for a reserved address, with no fields", async () => {
    const intel = await lookup(fixtureHttp()).lookup("192.0.2.1");
    expect(intel.sources).toEqual([
      { name: "ip-api.com", ok: false, note: "ip-api.com refused the lookup: reserved range" },
      { name: "ipwho.is", ok: false, note: "ipwho.is refused the lookup: Reserved range" },
      { name: "ipinfo.io", ok: false, note: "ipinfo.io reports a bogon address" },
    ]);
    expect(intel.country).toBeNull();
    expect(intel.connection).toBe("unknown");
    expect(intel.geo).toBeUndefined();
  });
});

describe("mergeIntel", () => {
  it("takes the majority country and the location of a source that agrees with it", () => {
    const intel = mergeIntel(
      "198.51.100.1",
      [
        { name: "a", ok: true, answer: { country: "DE", city: "Berlin", geo: { lat: 52.5, lon: 13.4 } } },
        { name: "b", ok: true, answer: { country: "NL", city: "Amsterdam", geo: { lat: 52.4, lon: 4.9 } } },
        { name: "c", ok: true, answer: { country: "NL", city: "Rotterdam" } },
      ],
      "t",
    );
    expect(intel.country).toBe("NL");
    expect(intel.city).toBe("Amsterdam");
    expect(intel.geo).toEqual({ lat: 52.4, lon: 4.9 });
  });

  it("reads mobile from a mobile flag, and true wins over false for a risk flag", () => {
    const intel = mergeIntel(
      "198.51.100.2",
      [
        { name: "a", ok: true, answer: { hosting: false, mobile: true, vpn: false } },
        { name: "b", ok: true, answer: { vpn: true } },
      ],
      "t",
    );
    expect(intel.connection).toBe("mobile");
    expect(intel.vpn).toBe(true);
    expect(intel.tor).toBeNull();
  });
});
