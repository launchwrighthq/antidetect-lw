// The IP intel cache (spec D42) over a real SQLite app database: one source
// lookup per IP per 24 hours, shared by every replica through the table.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { IpIntel } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { INTEL_CLAIM_LEASE_MS, INTEL_TTL_MS, IpIntelCache } from "../src/index.ts";

function intel(ip: string, ok: boolean): IpIntel {
  return {
    ip,
    country: ok ? "US" : null,
    region: null,
    city: null,
    isp: null,
    org: null,
    asn: null,
    connection: "unknown",
    vpn: null,
    proxy: null,
    tor: null,
    hosting: null,
    sources: [{ name: "ip-api.com", ok, ...(ok ? {} : { note: "down" }) }],
    checkedAt: "t",
  };
}

describe("IpIntelCache", () => {
  let dir: string;
  let db: Db;
  let clock: number;
  let calls: string[];
  let answerOk: boolean;
  const now = () => new Date(clock);
  const fetchIntel = async (ip: string) => {
    calls.push(ip);
    return intel(ip, answerOk);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-intel-"));
    db = openDatabase(join(dir, "app.db"));
    clock = Date.parse("2026-11-20T00:00:00.000Z");
    calls = [];
    answerOk = true;
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("asks the sources once per IP in 24 hours, also from a second replica", async () => {
    const first = new IpIntelCache(db, fetchIntel, now);
    const second = new IpIntelCache(db, fetchIntel, now);
    expect((await first.intelFor("203.0.113.4"))?.country).toBe("US");
    clock += INTEL_TTL_MS - 1;
    expect((await second.intelFor("203.0.113.4"))?.country).toBe("US");
    expect(calls).toEqual(["203.0.113.4"]);
    clock += 1;
    await second.intelFor("203.0.113.4");
    expect(calls).toEqual(["203.0.113.4", "203.0.113.4"]);
  });

  it("does not cache a lookup where every source failed", async () => {
    const cache = new IpIntelCache(db, fetchIntel, now);
    answerOk = false;
    expect((await cache.intelFor("198.51.100.8"))?.sources[0]?.ok).toBe(false);
    answerOk = true;
    expect((await cache.intelFor("198.51.100.8"))?.country).toBe("US");
    expect(calls).toEqual(["198.51.100.8", "198.51.100.8"]);
  });

  it("returns null while a peer holds the claim, and takes over a dead claim", async () => {
    db.prepare("INSERT INTO ip_intel_cache (ip, intel_json, fetched_at) VALUES (?, NULL, ?)").run(
      "9.9.9.9",
      new Date(clock).toISOString(),
    );
    const cache = new IpIntelCache(db, fetchIntel, now);
    expect(await cache.intelFor("9.9.9.9")).toBeNull();
    expect(calls).toEqual([]);
    clock += INTEL_CLAIM_LEASE_MS + 1;
    expect((await cache.intelFor("9.9.9.9"))?.country).toBe("US");
    expect(calls).toEqual(["9.9.9.9"]);
  });
});
