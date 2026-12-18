// What happens to the proxy rules of a whole profile (tab-and-domain-proxy spec 2.8, R6): a
// clone copies the domain rules, a delete for good removes every row and secret, and the trash
// keeps the rules and drops the leases.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LeaseStore, type ProfileSummary } from "../../src/index.ts";
import { postJson, requestJson, startCoreHarness, type CoreHarness } from "../support/coreHarness.ts";
import { LOGIN, ruleApi, startUpstream, upstreamChecker, type RuleApi, type Upstream } from "../support/ruleHarness.ts";
import { openFileKeychain } from "@antidetect/proxy";

const TIMEOUT = 60_000;

describe("the proxy rules of a whole profile", { timeout: TIMEOUT }, () => {
  let dir: string;
  let secretsFile: string;
  let harness: CoreHarness;
  let api: RuleApi;
  let profileId: string;
  let proxy: Upstream;

  const rows = (table: string) => harness.db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
  const secretKeys = async () => Object.keys(JSON.parse(await readFile(secretsFile, "utf8")) as object).filter((key) => key.startsWith("proxy"));

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-rule-records-"));
    secretsFile = join(dir, "secrets.json");
    harness = await startCoreHarness(dir, undefined, {
      keychain: await openFileKeychain(secretsFile),
      proxy: {
        checker: upstreamChecker(),
        http: {
          getJson: async () => ({
            status: 200,
            body: { next: null, results: [{ proxy_address: "127.0.0.1", port: proxy.port, ...LOGIN, country_code: "DE", valid: true }] },
          }),
        },
      },
    });
    proxy = await startUpstream("records", {}, LOGIN);
    profileId = (await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Whole", deviceProfileId: "dev-desktop" })).id;
    api = ruleApi(harness, profileId);
    await harness.context.proxySecrets.set("webshare.apiKey", "key");
    await api.call("POST", "/launch");
    const [tab] = await api.tabs();
    await api.call("PUT", `/tabs/${tab!.id}/proxy`, { proxy: proxy.line });
    await api.call("POST", "/proxy/domain-rules", { domains: ["shop.example.com", "cdn.example.net"], proxy: proxy.line });
    await api.call("POST", "/proxy/domain-rules", {
      domains: ["leased.example.com"],
      proxy: { source: "provider", provider: "webshare", country: "DE" },
    });
    await api.call("POST", "/stop");
    expect([rows("proxy_rules").length, rows("proxies").length, rows("proxy_leases").length]).toEqual([3, 3, 1]);
  });

  afterEach(async () => {
    await harness.service.stop();
    await proxy.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("a clone gets the domain rules with rows, ids and secrets of its own, and no tab rule or lease", async () => {
    const clone = await postJson<ProfileSummary>(harness.base, `/api/profiles/${profileId}/clone`);
    const copies = await ruleApi(harness, clone.id).list();
    expect(copies.tabRules).toEqual([]);
    expect(copies.domainRules.map((rule) => rule.domains)).toEqual([["shop.example.com", "cdn.example.net"], ["leased.example.com"]]);
    const { domainRules } = await api.list();
    expect(copies.domainRules.some((copy) => domainRules.some((rule) => rule.id === copy.id))).toBe(false);
    expect(new Set(rows("proxy_rules").map((row) => row.proxy_id)).size).toBe(5);
    expect(rows("proxy_leases")).toHaveLength(1);

    // The copy stands alone: the source goes, and the copy still sends the login.
    await requestJson(harness.base, "DELETE", `/api/profiles/${profileId}?permanent=true`);
    const copyApi = ruleApi(harness, clone.id);
    await copyApi.call("POST", "/launch");
    const [tab] = await copyApi.tabs();
    expect(await copyApi.fetchFrom(tab!.id, "http://shop.example.com/")).toMatchObject({ status: 200, body: "records" });
  });

  it("a delete for good removes every rule with its proxy, lease and secret", async () => {
    expect((await requestJson(harness.base, "DELETE", `/api/profiles/${profileId}?permanent=true`)).status).toBeLessThan(300);
    for (const table of ["proxy_rules", "proxy_rule_domains", "proxies", "proxy_leases", "proxy_lease_events"]) {
      expect([table, rows(table)]).toEqual([table, []]);
    }
    expect(await secretKeys()).toEqual(["proxy-secret/webshare.apiKey"]);
  });

  it("the trash keeps the rules and their secrets, and drops the lease", async () => {
    await requestJson(harness.base, "DELETE", `/api/profiles/${profileId}`);
    expect(rows("proxy_rules")).toHaveLength(3);
    expect(rows("proxy_leases")).toEqual([]);
    expect(await api.call("GET", "/proxy/rules")).toMatchObject({ status: 409, body: { code: "profile_in_trash" } });
    expect((await secretKeys()).filter((key) => key.startsWith("proxy-lease/"))).toEqual([]);
    await api.call("POST", "/restore");
    expect((await api.list()).domainRules).toHaveLength(2);
  });

  it("an account that only a rule names is in use", async () => {
    const account = await requestJson<{ id: string }>(harness.base, "POST", "/api/proxy-accounts", { provider: "webshare", label: "Team B", slug: "team-b" });
    await harness.context.proxySecrets.set("webshare.team-b.apiKey", "key");
    const proxyInput = { source: "provider", provider: "webshare", account: "team-b", country: "DE" };
    const set = await api.call("POST", "/proxy/domain-rules", { domains: ["b.example.com"], proxy: proxyInput });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(await requestJson(harness.base, "DELETE", `/api/proxy-accounts/${account.body.id}`)).toMatchObject({
      status: 409,
      body: { code: "account_in_use", profiles: 1 },
    });
  });

  it("moves no lease of a rule when the profile proxy changes", async () => {
    await api.call("PATCH", "", { proxy: { type: "HTTP", host: "203.0.113.9", port: 8080 } });
    await api.call("PATCH", "", { proxy: { source: "provider", provider: "webshare", country: "US" } });
    expect(rows("proxy_leases")).toHaveLength(1);
    expect(new LeaseStore(harness.db, harness.keychain).dto(profileId)).toBeNull();
    expect((await api.list()).profile).toEqual({ label: "Webshare US", exitIp: null, exitCountry: null });
  });
});
