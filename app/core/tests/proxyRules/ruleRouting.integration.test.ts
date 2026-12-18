// The proxy rules of a running profile (tab-and-domain-proxy D1, D2, D5, D6, D7, D11, R2, R4,
// R7), with the real relays, HTTP proxies on 127.0.0.1 and the fake engine.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ClearTabProxyToolResult,
  ProxyRuleDto,
  SetDomainProxyResult,
  SetTabProxyToolResult,
} from "@antidetect/contracts";
import { PROXY_RULES_MAX } from "@antidetect/contracts";
import { fakeProxyRoutes } from "@antidetect/fake-engine";
import type { JsonHttpClient } from "@antidetect/proxy";
import type { ProfileSummary } from "../../src/index.ts";
import { postJson, startCoreHarness, type CoreHarness } from "../support/coreHarness.ts";
import { LOGIN, ruleApi, startUpstream, upstreamChecker, type RuleApi, type Upstream } from "../support/ruleHarness.ts";

const TIMEOUT = 60_000;
const SITE = "http://shop.example.com/cart";
const OTHER = "http://news.example.org/";

let dir: string;
let harness: CoreHarness;
let api: RuleApi;
let profileId: string;
let upstreams: Upstream[];
let webshare: Array<{ port: number }>;
let checker: ReturnType<typeof upstreamChecker>;

// The address list of the Webshare API, with the upstreams of webshare.
const webshareHttp: JsonHttpClient = {
  getJson: async () => ({
    status: 200,
    body: {
      next: null,
      results: webshare.map(({ port }) => ({ proxy_address: "127.0.0.1", port, ...LOGIN, country_code: "DE", valid: true })),
    },
  }),
};

async function upstream(...args: Parameters<typeof startUpstream>): Promise<Upstream> {
  const started = await startUpstream(...args);
  upstreams.push(started);
  return started;
}

async function setTab(tab: string, proxy: unknown): Promise<SetTabProxyToolResult> {
  const reply = await api.call<SetTabProxyToolResult>("PUT", `/tabs/${tab}/proxy`, { proxy });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

async function setDomain(domains: string[], proxy: unknown): Promise<SetDomainProxyResult> {
  const reply = await api.call<SetDomainProxyResult>("POST", "/proxy/domain-rules", { domains, proxy });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

async function engineTable() {
  return fakeProxyRoutes(await harness.socketOf(profileId));
}

function rows(table: string): Record<string, unknown>[] {
  return harness.db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-rules-"));
  upstreams = [];
  webshare = [];
  checker = upstreamChecker();
  harness = await startCoreHarness(dir, undefined, { proxy: { checker, http: webshareHttp } });
  profileId = (await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Rules", deviceProfileId: "dev-desktop" })).id;
  await postJson(harness.base, `/api/profiles/${profileId}/launch`);
  api = ruleApi(harness, profileId);
}, TIMEOUT);

afterEach(async () => {
  vi.restoreAllMocks();
  await harness.service.stop();
  for (const started of upstreams) await started.stop();
  await rm(dir, { recursive: true, force: true });
}, TIMEOUT);

describe("the order of the routes", { timeout: TIMEOUT }, () => {
  it("sends a ruled domain to the domain proxy, the rest of a tab to its proxy, and a plain tab to the launch proxy", async () => {
    const [tabProxy, domainProxy] = [await upstream("tab"), await upstream("domain")];
    const [plain] = await api.tabs();
    const routed = await api.newTab("https://start.example.net/");
    await setTab(routed.id, tabProxy.line);
    await setDomain(["shop.example.com"], domainProxy.line);

    expect(await api.fetchFrom(routed.id, SITE)).toMatchObject({ status: 200, body: "domain" });
    expect(await api.fetchFrom(routed.id, OTHER)).toMatchObject({ status: 200, body: "tab" });
    expect(await api.fetchFrom(plain!.id, "http://www.shop.example.com/")).toMatchObject({ status: 200, body: "domain" });
    // rule null is the proxy of the launch.
    expect(await api.fetchFrom(plain!.id, OTHER)).toEqual({ rule: null, port: null });
    expect(domainProxy.targets).toEqual([SITE, "http://www.shop.example.com/"]);
    expect(tabProxy.targets).toEqual([OTHER]);
  });

  it("answers no page of a dead proxy and sends its traffic nowhere else", async () => {
    const [tabProxy, domainProxy] = [await upstream("tab"), await upstream("domain")];
    const routed = await api.newTab("https://start.example.net/");
    await setTab(routed.id, tabProxy.line);
    await setDomain(["shop.example.com"], domainProxy.line);
    await tabProxy.stop();

    expect(await api.fetchFrom(routed.id, OTHER)).toMatchObject({ status: 502 });
    expect(await api.fetchFrom(routed.id, SITE)).toMatchObject({ status: 200, body: "domain" });
    expect(domainProxy.targets).toEqual([SITE]);
  });

  it("opens a new tab on its proxy from the first request", async () => {
    const tabProxy = await upstream("tab");
    const tab = await api.newTab("https://first.example.com/", tabProxy.line);
    expect(tab.proxy).toBe(`HTTP 127.0.0.1:${tabProxy.port}`);
    const { requests, table } = await engineTable();
    const first = requests.find((request) => request.tab === tab.id)!;
    expect(first).toMatchObject({ url: "https://first.example.com/", rule: tab.proxyRule });
    expect(first.port).toBe(table.routes.find((route) => route.rule === tab.proxyRule)!.port);
  });
});

describe("a set and a clear on a running profile", { timeout: TIMEOUT }, () => {
  it("moves a tab to its proxy, then to another, then back, with no relay or row left", async () => {
    const [one, two] = [await upstream("one"), await upstream("two")];
    const [tab] = await api.tabs();
    const first = await setTab(tab!.id, one.line);
    expect(first).toMatchObject({ exitIp: "203.0.113.50", exitCountry: "DE", tab: { id: tab!.id, proxy: `HTTP 127.0.0.1:${one.port}` } });
    expect(first.rule).toMatchObject({ kind: "tab", tabs: [tab!.id], domains: [], state: "ok", reason: null });

    const second = await setTab(tab!.id, two.line);
    expect(second.rule.id).not.toBe(first.rule.id);
    expect(await api.fetchFrom(tab!.id, OTHER)).toMatchObject({ body: "two" });
    const oldPort = (await engineTable()).tables.flatMap((table) => table.routes).find((route) => route.rule === first.rule.id)!.port;
    await expect(fetch(`http://127.0.0.1:${oldPort}/`)).rejects.toThrow();
    expect(rows("proxy_rules")).toHaveLength(1);

    const cleared = await api.call<ClearTabProxyToolResult>("DELETE", `/tabs/${tab!.id}/proxy`);
    expect(cleared).toMatchObject({ status: 200, body: { tab: { id: tab!.id } } });
    expect(cleared.body.tab.proxyRule).toBeUndefined();
    expect((await engineTable()).table).toEqual({ routes: [], domains: [] });
    expect([rows("proxy_rules"), rows("proxies")]).toEqual([[], []]);
    // A tab with no proxy stays as it is.
    expect((await api.call("DELETE", `/tabs/${tab!.id}/proxy`)).status).toBe(200);
  });

  it("refuses a dead proxy and changes nothing", async () => {
    const [alive, dead] = [await upstream("alive"), await upstream("dead", {}, LOGIN)];
    await dead.stop();
    const [tab] = await api.tabs();
    const kept = await setTab(tab!.id, alive.line);
    const domain = await setDomain(["shop.example.com"], alive.line);
    const before = { engine: (await engineTable()).tables.length, rules: rows("proxy_rules"), proxies: rows("proxies") };

    const refusals = [
      await api.call("PUT", `/tabs/${tab!.id}/proxy`, { proxy: dead.line }),
      await api.call("POST", "/proxy/domain-rules", { domains: ["other.example.com"], proxy: dead.line }),
      await api.call("PATCH", `/proxy/domain-rules/${domain.rule.id}`, { proxy: dead.line }),
      await api.call("POST", "/tools/new_tab", { url: OTHER, proxy: dead.line }),
    ];
    for (const refusal of refusals) {
      expect(refusal).toMatchObject({ status: 422, body: { code: "proxy_unreachable" } });
      expect(JSON.stringify(refusal.body)).not.toMatch(/SECRET/);
    }
    expect({ engine: (await engineTable()).tables.length, rules: rows("proxy_rules"), proxies: rows("proxies") }).toEqual(before);
    expect((await api.tabs()).map((open) => open.proxyRule)).toEqual([kept.rule.id]);
    expect(await api.fetchFrom(tab!.id, OTHER)).toMatchObject({ body: "alive" });
    expect(await harness.keychain.get(`proxy/${String(before.proxies[0]!.id)}/password`)).toBeNull();
  });

  it("takes an extension page in a tab: a set and a clear", async () => {
    await api.call("POST", "/stop");
    const { automation } = harness.context.profileOptions.get(profileId);
    expect((await api.call("PATCH", "", { options: { automation: { ...automation, extensions: true } } })).status).toBe(200);
    await api.call("POST", "/launch");
    const [one, two] = [await upstream("one"), await upstream("two")];
    const { id } = await api.newTab("https://start.example.net/", one.line);
    await api.tool("navigate", { tab: id, url: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/home.html" });
    const page = async () => (await api.tabs()).find((tab) => tab.id === id)!;
    expect(await page()).toMatchObject({ kind: "extension_page", proxy: `HTTP 127.0.0.1:${one.port}` });

    expect((await setTab(id, two.line)).tab).toMatchObject({ kind: "extension_page", proxy: `HTTP 127.0.0.1:${two.port}` });
    expect(await api.fetchFrom(id, OTHER)).toMatchObject({ body: "two" });
    expect((await api.call("DELETE", `/tabs/${id}/proxy`)).status).toBe(200);
    expect(await page()).not.toHaveProperty("proxyRule");
    expect(rows("proxy_rules")).toEqual([]);
  });

  it("gives a tab that shared the rule of its opener its own rule, and leaves the opener on the old one", async () => {
    const [one, two] = [await upstream("one"), await upstream("two")];
    const opener = await api.newTab("https://opener.example.com/", one.line);
    const automation = harness.sessions.get(profileId)!.automation;
    // A popup of the page takes the rule of its opener in the engine.
    const popup = await automation.newTab({ url: "https://popup.example.com/", proxyRule: opener.proxyRule! });
    expect((await api.list()).tabRules).toMatchObject([{ tabs: [opener.id, popup.id] }]);

    const own = await setTab(popup.id, two.line);
    expect(own.rule.id).not.toBe(opener.proxyRule);
    expect(await api.fetchFrom(opener.id, OTHER)).toMatchObject({ body: "one" });
    expect(await api.fetchFrom(popup.id, OTHER)).toMatchObject({ body: "two" });
    expect((await api.list()).tabRules.map((rule) => rule.tabs)).toEqual([[opener.id], [popup.id]]);
  });

  it("changes a domain rule in place: its proxy, then its domains, then the removal", async () => {
    const [one, two] = [await upstream("one", {}, LOGIN), await upstream("two")];
    const [tab] = await api.tabs();
    const made = await setDomain(["shop.example.com"], one.line);
    const replaced = await setDomain(["shop.example.com"], two.line);
    expect(replaced.rule.id).toBe(made.rule.id);
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ body: "two" });
    expect(rows("proxies")).toHaveLength(1);

    const path = `/proxy/domain-rules/${made.rule.id}`;
    await api.call("PATCH", path, { proxy: one.line });
    const moved = await api.call<SetDomainProxyResult>("PATCH", path, { domains: ["news.example.org", "https://www.cdn.example.net/x"] });
    expect(moved.body.rule).toMatchObject({ domains: ["news.example.org", "www.cdn.example.net"], proxy: { hasLogin: true } });
    // The proxy kept its login.
    expect(await api.fetchFrom(tab!.id, OTHER)).toMatchObject({ body: "one" });
    expect(await api.fetchFrom(tab!.id, SITE)).toEqual({ rule: null, port: null });

    expect((await api.tool("clear_domain_proxy", { domains: ["news.example.org", "absent.example.com"] })).body).toEqual({ removed: ["news.example.org"] });
    expect((await api.list()).domainRules.map((rule) => rule.domains)).toEqual([["www.cdn.example.net"]]);
    expect((await api.call("DELETE", path)).status).toBe(204);
    expect((await engineTable()).table).toEqual({ routes: [], domains: [] });
    expect([rows("proxy_rules"), rows("proxy_rule_domains"), rows("proxies")]).toEqual([[], [], []]);
    expect(await api.call("DELETE", path)).toMatchObject({ status: 404, body: { code: "no_such_rule" } });
  });

  it("runs two sets on one tab one after the other", async () => {
    const [one, two] = [await upstream("one"), await upstream("two")];
    const [tab] = await api.tabs();
    await Promise.all([setTab(tab!.id, one.line), setTab(tab!.id, two.line)]);
    expect(rows("proxy_rules")).toHaveLength(1);
    expect((await engineTable()).table.routes).toHaveLength(1);
    expect(await api.fetchFrom(tab!.id, OTHER)).toMatchObject({ body: "two" });
  });
});

describe("the sources of a rule", { timeout: TIMEOUT }, () => {
  it("takes a provider for a tab and for a domain, each with its own lease", async () => {
    const [one, two] = [await upstream("lease-one", {}, LOGIN), await upstream("lease-two", {}, LOGIN)];
    await harness.context.proxySecrets.set("webshare.apiKey", "api-key-SECRET-4471");
    const [tab] = await api.tabs();
    webshare = [one];
    const forTab = await setTab(tab!.id, { source: "provider", provider: "webshare", country: "de" });
    webshare = [two];
    const forDomain = await setDomain(["shop.example.com"], { source: "provider", provider: "webshare", country: "DE" });

    expect(forTab.rule.proxy).toEqual({ source: "provider", label: "Webshare DE", provider: "webshare", country: "DE" });
    expect(await api.fetchFrom(tab!.id, OTHER)).toMatchObject({ body: "lease-one" });
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ body: "lease-two" });
    expect(rows("proxy_leases").map((row) => row.rule_id).sort()).toEqual([forTab.rule.id, forDomain.rule.id].sort());
    expect(await harness.keychain.get(`proxy-lease/${profileId}/${forTab.rule.id}/password`)).toBe(LOGIN.password);

    // A manual proxy in place of the lease drops the lease and its password.
    const manual = await upstream("manual");
    await api.call("PATCH", `/proxy/domain-rules/${forDomain.rule.id}`, { proxy: manual.line });
    expect(rows("proxy_leases").map((row) => row.rule_id)).toEqual([forTab.rule.id]);
    expect(await harness.keychain.get(`proxy-lease/${profileId}/${forDomain.rule.id}/password`)).toBeNull();
  });

  it("swaps the lease of a domain rule under its id, and keeps the old one when the new one fails", async () => {
    const [one, two] = [await upstream("lease-one", {}, LOGIN), await upstream("lease-two", {}, LOGIN)];
    await harness.context.proxySecrets.set("webshare.apiKey", "api-key-SECRET-4471");
    const [tab] = await api.tabs();
    const provider = { source: "provider", provider: "webshare", country: "DE" };
    webshare = [one];
    const { rule } = await setDomain(["shop.example.com"], provider);

    webshare = [];
    const refused = await api.call("PATCH", `/proxy/domain-rules/${rule.id}`, { proxy: { ...provider, country: "US" } });
    expect(refused).toMatchObject({ status: 422, body: { code: "proxy_unreachable" } });
    expect(rows("proxy_leases")).toMatchObject([{ rule_id: rule.id, port: one.port }]);
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ body: "lease-one" });

    webshare = [two];
    await setDomain(["shop.example.com"], provider);
    expect(rows("proxy_leases")).toMatchObject([{ rule_id: rule.id, port: two.port }]);
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ body: "lease-two" });
    const renewed = await api.call<ProxyRuleDto>("POST", `/proxy/rules/${rule.id}/renew`);
    expect(renewed).toMatchObject({ status: 422, body: { code: "proxy_unreachable" } });
    expect((await api.list()).domainRules).toMatchObject([{ state: "failed" }]);
    // A failed rule blocks its own traffic.
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ rule: rule.id, status: 502 });
    webshare = [one];
    expect((await api.call<ProxyRuleDto>("POST", `/proxy/rules/${rule.id}/renew`)).body).toMatchObject({ state: "ok" });
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ body: "lease-one" });
  }, TIMEOUT);

  it("takes a script with a lease for a tab, and a plain PAC script for a domain", async () => {
    const exit = await upstream("script");
    const { proxyScripts } = harness.context;
    const lease = await proxyScripts.create({
      source: `var meta = { name: "Local", upstreamHosts: ["127.0.0.1"], secrets: [], params: {} };
        function acquire() { return { type: "HTTP", host: "127.0.0.1", port: ${exit.port} }; }`,
    });
    const pac = await proxyScripts.create({ source: `function FindProxyForURL() { return "PROXY 127.0.0.1:${exit.port}"; }`, name: "Plain" });
    const [tab] = await api.tabs();
    expect((await setTab(tab!.id, { source: "script", scriptId: lease.id })).rule.proxy).toMatchObject({ source: "script", label: "Local", scriptId: lease.id });
    const domain = await setDomain(["shop.example.com"], { source: "script", scriptId: pac.id });
    expect(domain).toMatchObject({ exitIp: "203.0.113.50", rule: { state: "ok" } });
    expect(await api.fetchFrom(tab!.id, OTHER)).toMatchObject({ body: "script" });
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ body: "script" });
    expect(await api.call("POST", `/proxy/rules/${domain.rule.id}/renew`)).toMatchObject({ status: 422, body: { code: "no_lease" } });
  });
});

describe("the warnings and the checks", { timeout: TIMEOUT }, () => {
  it("names an exit in another time zone and a site that is open on another route", async () => {
    const timezone = harness.context.proxyRuleLifecycle.runningRules(profileId)!.timezone!;
    const near = await upstream("near", { timezone });
    const far = await upstream("far", { timezone: "Pacific/Auckland", country: "NZ" });
    const other = await api.newTab("https://www.example.co.uk/a");
    const tab = await api.newTab("https://login.example.co.uk/b");
    const alone = await api.newTab("https://single.example.com/");

    expect((await setTab(tab.id, near.line)).warnings).toEqual(["site_open_in_other_tab"]);
    expect((await setTab(alone.id, far.line)).warnings).toEqual(["timezone_mismatch"]);
    // Both tabs of the site now have one route.
    expect((await setDomain(["example.co.uk"], near.line)).warnings).toEqual([]);
    expect((await setDomain(["login.example.co.uk"], far.line)).warnings).toEqual(["timezone_mismatch", "site_open_in_other_tab"]);
    expect(other.proxyRule).toBeUndefined();
  });

  it("gives no warning about the tab of the set itself when a domain rule carries its page", async () => {
    const [near, own] = [await upstream("near"), await upstream("own")];
    await setDomain(["example.co.uk"], near.line);
    const tab = await api.newTab("https://www.example.co.uk/a");
    expect((await setTab(tab.id, own.line)).warnings).not.toContain("site_open_in_other_tab");
    await api.newTab("https://login.example.co.uk/b");
    expect((await setTab(tab.id, own.line)).warnings).not.toContain("site_open_in_other_tab");
    await setDomain(["login.example.co.uk"], own.line);
    expect((await setTab(tab.id, own.line)).warnings).toContain("site_open_in_other_tab");
  });

  it("reads a manual proxy that dies in use as failed, and as ok after a request works or a check passes", async () => {
    const proxy = await upstream("mortal", {}, LOGIN);
    const { rule } = await setDomain(["shop.example.com"], proxy.line);
    const [tab] = await api.tabs();
    const state = async () => (await api.list()).domainRules[0]!;
    const restart = () => upstream("mortal", {}, LOGIN, proxy.port);
    expect(await state()).toMatchObject({ state: "ok", reason: null });

    await proxy.stop();
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ rule: rule.id, status: 502, body: "" });
    const failed = await state();
    expect(failed).toMatchObject({ state: "failed", reason: expect.stringContaining("ECONNREFUSED") });
    expect(JSON.stringify(failed)).not.toMatch(/SECRET/);

    const back = await restart();
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ status: 200, body: "mortal" });
    expect(await state()).toMatchObject({ state: "ok", reason: null });

    await back.stop();
    await api.fetchFrom(tab!.id, SITE);
    expect(await state()).toMatchObject({ state: "failed" });
    await restart();
    expect((await api.call("POST", `/proxy/rules/${rule.id}/check`)).body).toMatchObject({ state: "ok", reason: null });
  });

  it("reads a proxy that died as failed on a check", async () => {
    const proxy = await upstream("checked");
    const { rule } = await setDomain(["shop.example.com"], proxy.line);
    await proxy.stop();
    const failed = await api.call<ProxyRuleDto>("POST", `/proxy/rules/${rule.id}/check`);
    expect(failed).toMatchObject({ status: 200, body: { id: rule.id, state: "failed", reason: expect.stringContaining("ECONNREFUSED") } });
    expect((await api.list()).domainRules).toMatchObject([{ state: "failed" }]);
  });
});

describe("the refusals", { timeout: TIMEOUT }, () => {
  it("answers the codes of the spec", async () => {
    const proxy = await upstream("codes");
    const [tab] = await api.tabs();
    await setDomain(["shop.example.com"], proxy.line);
    const domains = (list: unknown, value: unknown = proxy.line) => api.call("POST", "/proxy/domain-rules", { domains: list, proxy: value });
    const colonLine = `gw.example.com:8080:${LOGIN.username}:${LOGIN.password}`;
    const cases: Array<[string, Promise<{ status: number; body: Record<string, unknown> }>]> = [
      ["invalid_domain", domains(["shop.example.com:8080"])],
      ["invalid_domain", domains([colonLine])],
      ["invalid_domain", api.tool("set_domain_proxy", { domains: [colonLine], proxy: proxy.line })],
      ["invalid_domain", domains([])],
      ["invalid_domain", domains("shop.example.com")],
      ["domain_taken", domains(["shop.example.com", "b.example.com"])],
      ["invalid_proxy", domains(["b.example.com"], `${LOGIN.username}:${LOGIN.password}`)],
      ["invalid_proxy", domains(["b.example.com"], null)],
      ["invalid_proxy", domains(["b.example.com"], { type: "SSH", host: "h.example.com", port: 22 })],
      ["invalid_proxy", domains(["b.example.com"], { type: "HTTP", host: `http://${LOGIN.username}@h`, port: 22 })],
      ["invalid_proxy", domains(["b.example.com"], { source: "provider", provider: "webshare", country: LOGIN.password })],
      ["invalid_proxy", domains(["b.example.com"], { source: "script", scriptId: "absent" })],
      ["invalid_proxy", domains(["b.example.com"], { source: "script", scriptId: colonLine })],
      ["no_such_tab", api.call("PUT", "/tabs/tab-99/proxy", { proxy: proxy.line })],
      ["no_such_tab", api.call("DELETE", "/tabs/tab-99/proxy")],
      ["invalid_proxy", api.call("PUT", `/tabs/${tab!.id}/proxy`, { proxy: "nonsense" })],
      ["no_lease", api.call("POST", `/proxy/rules/${(await api.list()).domainRules[0]!.id}/renew`)],
    ];
    for (const [code, reply] of cases) {
      const { status, body } = await reply;
      expect([code, status, body.code]).toEqual([code, 422, code]);
      expect(JSON.stringify(body)).not.toMatch(/SECRET/);
    }
    expect(await api.call("POST", "/proxy/rules/absent/check")).toMatchObject({ status: 404, body: { code: "no_such_rule" } });
    expect(await api.call("PATCH", "/proxy/domain-rules/absent", { domains: ["x.example.com"] })).toMatchObject({ status: 404, body: { code: "no_such_rule" } });
  });

  it("drops the rules of closed tabs before it answers too_many_rules", async () => {
    const proxy = await upstream("many");
    const insertProxy = harness.db.prepare("INSERT INTO proxies (id, type, host, port, created_at) VALUES (?, 'HTTP', '127.0.0.1', 1, 't')");
    const insertRule = harness.db.prepare("INSERT INTO proxy_rules (id, profile_id, kind, proxy_id, created_at, updated_at) VALUES (?, ?, ?, ?, 't', 't')");
    const fill = (kind: "tab" | "domain") => {
      for (let i = 0; i < PROXY_RULES_MAX; i += 1) {
        insertProxy.run(`${kind}-proxy-${i}`);
        insertRule.run(`${kind}-${i}`, profileId, kind, `${kind}-proxy-${i}`);
      }
    };
    fill("tab");
    const [tab] = await api.tabs();
    const set = await setTab(tab!.id, proxy.line);
    expect(rows("proxy_rules").map((row) => row.id)).toEqual([set.rule.id]);

    fill("domain");
    expect(await api.call("POST", "/proxy/domain-rules", { domains: ["one-more.example.com"], proxy: proxy.line })).toMatchObject({
      status: 422,
      body: { code: "too_many_rules" },
    });
    // The tools answer the same code.
    expect((await api.tool("set_domain_proxy", { domains: ["one-more.example.com"], proxy: proxy.line })).body).toMatchObject({ code: "too_many_rules" });
  });
});

describe("the secrets", { timeout: TIMEOUT }, () => {
  it("shows no username and no password in an answer, a log line, a table or the routes of the engine", async () => {
    const written: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    const proxy = await upstream("secret", {}, LOGIN);
    const [tab] = await api.tabs();
    const answers: unknown[] = [];
    answers.push(await setTab(tab!.id, proxy.line));
    answers.push(await setDomain(["shop.example.com"], { type: "HTTP", host: "127.0.0.1", port: proxy.port, ...LOGIN }));
    answers.push(await api.list(), await api.tabs(), await api.newTab(OTHER, proxy.line));
    answers.push((await api.tool("list_proxies")).body);
    answers.push((await api.call("POST", `/proxy/rules/${(await api.list()).domainRules[0]!.id}/check`)).body);
    answers.push(await engineTable());
    await proxy.stop();
    answers.push((await api.call("PUT", `/tabs/${tab!.id}/proxy`, { proxy: proxy.line })).body, await api.fetchFrom(tab!.id, OTHER));
    expect(proxy.authorized).toBe(true);
    expect(JSON.stringify(answers)).not.toMatch(/SECRET/);
    expect(written.join("")).not.toMatch(/SECRET/);
    expect((await api.list()).domainRules[0]!.proxy).toEqual({
      source: "static",
      label: `HTTP 127.0.0.1:${proxy.port}`,
      type: "HTTP",
      host: "127.0.0.1",
      port: proxy.port,
      hasLogin: true,
    });
    // The password stays in the keychain. The database and the profile folder hold none.
    for (const folder of [dir, join(dir, "user-data", profileId)]) {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        expect((await readFile(join(folder, entry.name))).toString("latin1"), entry.name).not.toContain(LOGIN.password);
      }
    }
  });
});
