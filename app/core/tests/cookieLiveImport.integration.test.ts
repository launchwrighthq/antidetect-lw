// An import into a running profile on the fake engine (cookie spec 2.5 to
// 2.8): the write and a request that carries it (R5), replace (R9), expiry
// (R11), the report order with refused and evicted cookies (R13), the country
// warning (R15), the 409 of a launching profile (R26), the round trip (R3)
// and a stop during the write (2.5).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CookieImportReport, CookieInput } from "@antidetect/contracts";
import { EngineCallError } from "@antidetect/engine-host";
import { openDatabase, type BrowserProfile } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { CookieImportStore } from "../src/cookieImportStore.ts";
import { CookieService } from "../src/cookieService.ts";
import { HttpError } from "../src/errors.ts";
import type { LaunchedSession } from "../src/sessionManager.ts";
import { importFile, importRows, navigationCookieHeader, rawRequest, startCookieCore, type CookieCore } from "./support/cookieCore.ts";
import { jsonFile, manyCookies, TEST_VALUE } from "./support/cookieFiles.ts";

const TIMEOUT = 60_000;

describe("cookie import into a running profile", () => {
  let dir: string;
  let core: CookieCore;

  async function runningProfile(name = "Live", proxyId?: string): Promise<string> {
    const profile = await core.profiles.create({ name, deviceProfileId: "dev-desktop", ...(proxyId ? { proxyId } : {}) });
    await core.sessions.launch(profile.id, { display: "visible" });
    return profile.id;
  }

  async function importJson(profileId: string, text: string, query = ""): Promise<CookieImportReport> {
    const answer = await importFile(core, profileId, text, query);
    expect(answer.status, answer.body).toBe(200);
    return JSON.parse(answer.body) as CookieImportReport;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-cookie-live-"));
    core = await startCookieCore(dir);
  });

  afterEach(async () => {
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("writes through the engine, and the next request carries the httpOnly cookie (R5)", { timeout: TIMEOUT }, async () => {
    const id = await runningProfile();
    const report = await importJson(id, jsonFile([{ name: "session", domain: "shop.example", httpOnly: true, days: 30 }]));
    expect(report.state).toBe("written");
    expect(report.entries).toEqual([{ index: 0, name: "session", domain: "shop.example", path: "/", status: "written" }]);
    const header = await navigationCookieHeader(core, id, "http://shop.example/account");
    expect(header).toContain(`session=${TEST_VALUE}-session`);
    expect(importRows(core, id).map((row) => row.state)).toEqual(["applied"]);
  });

  it("replace deletes every cookie of the profile before the write (R9, live)", { timeout: TIMEOUT }, async () => {
    const id = await runningProfile();
    await core.sessions.get(id)!.automation.navigate("http://old.example/");
    expect((await core.sessions.get(id)!.automation.getCookies()).length).toBeGreaterThan(0);
    await importJson(id, jsonFile([{ name: "fresh", domain: "shop.example", days: 30 }]), "?mode=replace");
    const jar = await core.sessions.get(id)!.automation.getCookies();
    expect(jar.map((cookie) => cookie.name)).toEqual(["fresh"]);
  });

  it("merge keeps the other cookies", { timeout: TIMEOUT }, async () => {
    const id = await runningProfile();
    await core.sessions.get(id)!.automation.navigate("http://old.example/");
    const before = (await core.sessions.get(id)!.automation.getCookies()).length;
    await importJson(id, jsonFile([{ name: "fresh", domain: "shop.example", days: 30 }]));
    expect((await core.sessions.get(id)!.automation.getCookies()).length).toBe(before + 1);
  });

  it("skips an expired cookie and warns on an expiry past 400 days (R11)", { timeout: TIMEOUT }, async () => {
    const id = await runningProfile();
    const report = await importJson(
      id,
      jsonFile([
        { name: "gone", domain: "shop.example", days: -1 },
        { name: "far", domain: "shop.example", days: 500 },
      ]),
    );
    expect(report.entries.map((entry) => [entry.name, entry.status, entry.reason])).toEqual([
      ["gone", "skipped", "expired"],
      ["far", "written", undefined],
    ]);
    expect(report.summary.warnings.map((warning) => warning.code)).toContain("expiry_clamped");
    const jar = await core.sessions.get(id)!.automation.getCookies();
    expect(jar.map((cookie) => cookie.name)).toEqual(["far"]);
  });

  it("reports one entry per input in order, with a refused and an evicted cookie (R13)", { timeout: TIMEOUT }, async () => {
    const id = await runningProfile();
    const site = manyCookies(181, "crowded.example");
    const entries = JSON.parse(
      jsonFile([
        { name: "chips", domain: "shop.example", secure: false, partitionKey: { topLevelSite: "https://top.example", hasCrossSiteAncestor: false } },
        { name: "dup", domain: "shop.example", days: 30 },
        { name: "dup", domain: "shop.example", days: 30 },
        ...site,
      ]),
    ) as unknown[];
    entries.splice(1, 0, { name: "novalue", domain: "shop.example" });
    const report = await importJson(id, JSON.stringify(entries));
    expect(report.entries.map((entry) => entry.index)).toEqual(report.entries.map((_, position) => position));
    expect(report.entries[0]).toMatchObject({ name: "chips", status: "refused" });
    expect(report.entries[0]?.reason).toMatch(/^EXCLUDE_/);
    expect(report.entries[1]).toMatchObject({ status: "skipped", reason: "invalid_entry" });
    expect(report.entries[2]).toMatchObject({ name: "dup", status: "skipped", reason: "duplicate" });
    expect(report.entries[3]).toMatchObject({ name: "dup", status: "written" });
    const crowded = report.entries.slice(4);
    expect(crowded.filter((entry) => entry.status === "evicted").length).toBeGreaterThanOrEqual(1);
    expect(crowded.filter((entry) => entry.status === "written").length).toBeLessThanOrEqual(180);
    expect(report.summary.evicted).toBe(crowded.filter((entry) => entry.status === "evicted").length);
    expect(JSON.stringify(report)).not.toContain(TEST_VALUE);
  });

  it("warns for .de cookies on a US exit and still applies them, and not for .com (R15)", { timeout: TIMEOUT }, async () => {
    const proxyId = await core.proxyStore.create({ type: "HTTP", host: "203.0.113.9", port: 8080 });
    core.proxyStore.recordCheck(proxyId, "203.0.113.10", "US", 40, new Date().toISOString(), null);
    const id = await runningProfile("Exit US", proxyId);
    const german = await importJson(
      id,
      jsonFile([
        { name: "a", domain: "shop.de", days: 30 },
        { name: "b", domain: "news.de", days: 30 },
      ]),
    );
    expect(german.summary.warnings).toContainEqual(
      expect.objectContaining({ code: "country_mismatch", country: "DE", message: "2 cookies are for .de sites. The proxy last exited in US." }),
    );
    expect(german.summary.written).toBe(2);
    const generic = await importJson(id, jsonFile([{ name: "c", domain: "shop.com", days: 30 }]));
    expect(generic.summary.warnings.filter((warning) => warning.code === "country_mismatch")).toEqual([]);
    expect(generic.summary.written).toBe(1);
  });

  it("says there is no exit country to compare for a profile with no proxy", { timeout: TIMEOUT }, async () => {
    const id = await runningProfile();
    const report = await importJson(id, jsonFile([{ name: "a", domain: "shop.de", days: 30 }]));
    expect(report.summary.warnings).toContainEqual(expect.objectContaining({ code: "no_exit_country" }));
  });

  it("answers 409 launching for an import into a profile that is launching (R26)", { timeout: TIMEOUT }, async () => {
    const profile = await core.profiles.create({ name: "Launching", deviceProfileId: "dev-desktop" });
    let release!: () => void;
    core.control.hold = new Promise((resolve) => {
      release = resolve;
    });
    const launching = core.sessions.launch(profile.id);
    expect(core.sessions.isLaunching?.(profile.id)).toBe(true);
    const answer = await importFile(core, profile.id, jsonFile([{ name: "a", domain: "shop.example", days: 30 }]));
    expect(answer.status).toBe(409);
    expect(JSON.parse(answer.body)).toMatchObject({ code: "launching" });
    core.control.hold = null;
    release();
    await launching;
    expect(core.store.pending(profile.id)).toBeNull();
  });

  it("round-trips a JSON export through an empty profile (R3)", { timeout: TIMEOUT }, async () => {
    const source = await runningProfile("Source");
    await importJson(
      source,
      jsonFile([
        { name: "host", domain: "shop.example", httpOnly: true, days: 30 },
        { name: "wide", domain: ".shop.example", sameSite: "strict", days: 60 },
        { name: "sess", domain: "shop.example", path: "/cart" },
      ]),
    );
    const exportJson = async (id: string): Promise<string> => {
      const answer = await rawRequest(core.port, "POST", `/api/profiles/${id}/cookies/export`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ format: "json" }),
      });
      expect(answer.status, answer.body).toBe(200);
      return answer.body;
    };
    const first = await exportJson(source);
    const target = await runningProfile("Target");
    expect(await core.sessions.get(target)!.automation.getCookies()).toEqual([]);
    await importJson(target, first);
    const second = await exportJson(target);
    expect(JSON.parse(second)).toEqual(JSON.parse(first));
    expect(JSON.parse(first)).toHaveLength(3);
  });
});

describe("a profile that stops during a live import", () => {
  it("fails with 409 not_launched, the partial report, and nothing queued", async () => {
    const dir = await mkdtemp(join(tmpdir(), "antidetect-cookie-stop-"));
    const db = openDatabase(join(dir, "app.db"));
    const store = new CookieImportStore(db, createInMemoryKeychain());
    let running = true;
    const batches: number[] = [];
    const session = {
      automation: {
        direct: async (_method: string, params: { cookies: CookieInput[] }) => {
          batches.push(params.cookies.length);
          if (batches.length === 2) {
            running = false;
            throw new EngineCallError("not_launched", "the engine closed");
          }
          return { results: params.cookies.map((cookie) => ({ name: cookie.name, domain: cookie.domain ?? "", path: "/", ok: true })) };
        },
        getCookies: async () => [],
      },
    } as unknown as LaunchedSession;
    const service = new CookieService({
      profiles: { get: async (id: string) => ({ id, name: "P" }) as BrowserProfile },
      sessions: { get: () => (running ? session : undefined), isLaunching: () => false },
      store,
      proxyStore: { record: () => null },
    });
    const error = await service
      .importCookies("p1", { text: jsonFile(manyCookies(700, "shop.example")), format: "auto", mode: "merge", dryRun: false })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HttpError);
    const http = error as HttpError;
    expect([http.statusCode, http.code]).toEqual([409, "not_launched"]);
    const report = http.fields.report as CookieImportReport;
    expect(batches).toEqual([500, 200]);
    expect(report.summary.written).toBe(500);
    expect(report.summary.ready).toBe(200);
    expect(store.pending("p1")).toBeNull();
    expect(db.prepare("SELECT COUNT(1) AS n FROM cookie_imports").get()).toEqual({ n: 0 });
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
});
