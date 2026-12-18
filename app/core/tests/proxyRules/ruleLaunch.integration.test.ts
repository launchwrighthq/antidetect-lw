// The proxy rules at a launch, a restart and an engine exit (tab-and-domain-proxy D9, D14, R5,
// spec 2.7, 2.8, 2.10), with the real relays and the fake engine.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { access, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SetDomainProxyResult, SetTabProxyToolResult } from "@antidetect/contracts";
import type { EngineLaunchOptions } from "@antidetect/engine-host";
import { fakeProxyRoutes, fakeTabProxyMenu, NO_PROXY_ROUTES_SWITCH, RESTORE_TABS_SWITCH, type RestoredTab } from "@antidetect/fake-engine";
import { createInMemoryKeychain, type JsonHttpClient, type KeychainStore } from "@antidetect/proxy";
import type { ProfileSummary } from "../../src/index.ts";
import { crashEngine, postJson, requestJson, startCoreHarness, waitFor, type CoreHarness } from "../support/coreHarness.ts";
import { LOGIN, ruleApi, startUpstream, upstreamChecker, type RuleApi, type Upstream } from "../support/ruleHarness.ts";

const TIMEOUT = 60_000;
const SITE = "http://shop.example.com/cart";
const OTHER = "http://news.example.org/";

let dir: string;
let keychain: KeychainStore;
let harness: CoreHarness;
let api: RuleApi;
let profileId: string;
let upstreams: Upstream[];
let launches: EngineLaunchOptions[];
// Answers the Webshare list. A test replaces it to hold or fail a lease.
let addresses: () => Promise<Array<{ port: number }>>;

const http: JsonHttpClient = {
  getJson: async () => ({
    status: 200,
    body: {
      next: null,
      results: (await addresses()).map(({ port }) => ({ proxy_address: "127.0.0.1", port, ...LOGIN, country_code: "DE", valid: true })),
    },
  }),
};

async function start(engineArgs: string[] = [], extra: { torSocksEndpoint?: string } = {}): Promise<void> {
  harness = await startCoreHarness(dir, undefined, {
    keychain,
    engineArgs,
    proxy: { checker: upstreamChecker(), http, ruleTimes: { restoreSettleMs: 20, tabSweepMs: 50 } },
    wrapEngineHost: (host) => ({
      launch: (options) => {
        launches.push(options);
        return host.launch(options);
      },
    }),
    ...extra,
  });
  if (profileId) api = ruleApi(harness, profileId);
}

async function createProfile(): Promise<void> {
  profileId = (await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Launch", deviceProfileId: "dev-desktop" })).id;
  api = ruleApi(harness, profileId);
}

async function upstream(name: string, login?: typeof LOGIN): Promise<Upstream> {
  const started = await startUpstream(name, {}, login);
  upstreams.push(started);
  return started;
}

const launch = () => api.call("POST", "/launch");
const stop = () => api.call("POST", "/stop");
const routes = async () => fakeProxyRoutes(await harness.socketOf(profileId));
const gone = (path: string) => access(path).then(() => false, () => true);
const refused = (port: number) => fetch(`http://127.0.0.1:${port}/`).then(() => false, () => true);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-rule-launch-"));
  keychain = createInMemoryKeychain();
  upstreams = [];
  launches = [];
  profileId = "";
  addresses = async () => [];
});

afterEach(async () => {
  await harness.service.stop();
  for (const started of upstreams) await started.stop();
  await rm(dir, { recursive: true, force: true });
}, TIMEOUT);

describe("a launch with proxy rules", { timeout: TIMEOUT }, () => {
  it("takes the rules of a stopped profile from a file that holds only ids, domains and ports", async () => {
    await start();
    await createProfile();
    const proxy = await upstream("site", LOGIN);
    const saved = await api.call<SetDomainProxyResult>("POST", "/proxy/domain-rules", { domains: ["shop.example.com"], proxy: proxy.line });
    // Nothing checks a proxy of a stopped profile.
    expect(saved.body).toMatchObject({ exitIp: null, exitCountry: null, warnings: [], rule: { state: "unchecked" } });
    expect((await launch()).status).toBe(200);

    const path = launches[0]!.proxyRoutesPath!;
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    const { switchPath, table } = await routes();
    expect(switchPath).toBe(path);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(table);
    expect(table).toEqual({
      routes: [{ rule: saved.body.rule.id, port: expect.any(Number) }],
      domains: [{ domain: "shop.example.com", rule: saved.body.rule.id }],
    });
    const [tab] = await api.tabs();
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ status: 200, body: "site" });
    await waitFor(async () => (await api.list()).domainRules[0]!.state === "ok", "the launch check");
    expect((await api.list()).domainRules[0]).toMatchObject({ exitIp: "203.0.113.50", exitCountry: "DE" });

    await stop();
    expect(await gone(path)).toBe(true);
    expect(await refused(table.routes[0]!.port)).toBe(true);
  });

  it("passes no switch and writes no file for a profile with no rule", async () => {
    await start();
    await createProfile();
    await launch();
    expect(launches[0]).not.toHaveProperty("proxyRoutesPath");
    expect(await gone(join(dir, "user-data", profileId, "proxy-routes.json"))).toBe(true);
    expect((await routes()).switchPath).toBeNull();
    expect(await api.list()).toEqual({ profile: null, domainRules: [], tabRules: [] });
  });

  it("gives a restored tab its proxy at the first request after a core restart, and drops the rule of a closed tab", async () => {
    const tabsFile = join(dir, "tabs.json");
    const restoreTabs = (tabs: RestoredTab[]) => writeFile(tabsFile, JSON.stringify(tabs));
    await restoreTabs([]);
    await start([`${RESTORE_TABS_SWITCH}=${tabsFile}`]);
    await createProfile();
    const [kept, closed, site] = [await upstream("kept", LOGIN), await upstream("closed"), await upstream("site")];
    await launch();
    const rule = (await api.newTab("https://mail.example.com/", kept.line)).proxyRule!;
    const closedRule = (await api.newTab("https://closed.example.com/", closed.line)).proxyRule!;
    await api.call("POST", "/proxy/domain-rules", { domains: ["shop.example.com"], proxy: site.line });
    await harness.service.stop();
    expect((await stat(dir)).isDirectory()).toBe(true);

    await restoreTabs([{ url: "https://mail.example.com/", proxyRule: rule }, { url: "https://plain.example.com/" }]);
    await start([`${RESTORE_TABS_SWITCH}=${tabsFile}`]);
    expect((await api.list()).tabRules.map((entry) => [entry.id, entry.tabs])).toEqual([[rule, []], [closedRule, []]]);
    await launch();
    const { requests, tables } = await routes();
    const port = tables[0]!.routes.find((route) => route.rule === rule)!.port;
    expect(requests[0]).toMatchObject({ url: "https://mail.example.com/", rule, port });
    const [mail] = await api.tabs();
    expect(mail).toMatchObject({ proxyRule: rule, proxy: `HTTP 127.0.0.1:${kept.port}` });
    expect(await api.fetchFrom(mail!.id, OTHER)).toMatchObject({ status: 200, body: "kept" });
    expect(await api.fetchFrom(mail!.id, SITE)).toMatchObject({ status: 200, body: "site" });

    const tabRuleIds = () => harness.db.prepare("SELECT id FROM proxy_rules WHERE kind = 'tab'").pluck().all();
    await waitFor(() => tabRuleIds().length === 1, "the purge of the closed tab's rule");
    expect(tabRuleIds()).toEqual([rule]);
    expect((await routes()).table.routes.map((route) => route.rule)).not.toContain(closedRule);
    // The domain rule takes part in no purge.
    expect((await api.list()).domainRules).toHaveLength(1);
  });

  it("closes the relay and removes the rule of a tab that closes during the session", async () => {
    await start();
    await createProfile();
    const [kept, closed] = [await upstream("kept"), await upstream("closed", LOGIN)];
    await launch();
    const stays = await api.newTab("https://mail.example.com/", kept.line);
    const tab = await api.newTab("https://closed.example.com/", closed.line);
    const port = (await routes()).table.routes.find((route) => route.rule === tab.proxyRule)!.port;
    expect((await api.tool("close_tab", { tab: tab.id })).status).toBe(200);
    await waitFor(() => harness.db.prepare("SELECT COUNT(*) FROM proxy_rules").pluck().get() === 1, "the rule of the closed tab to go");
    await waitFor(() => refused(port), "the relay of the closed tab to close");
    expect((await routes()).table.routes.map((route) => route.rule)).toEqual([stays.proxyRule]);
    await waitFor(() => harness.db.prepare("SELECT COUNT(*) FROM proxies").pluck().get() === 1, "the proxy of the closed tab to go");
    expect(await api.fetchFrom(stays.id, OTHER)).toMatchObject({ status: 200, body: "kept" });
  });

  it("shows a tab with no rule left as missing, fails its requests, and a clear repairs it", async () => {
    const tabsFile = join(dir, "tabs.json");
    await writeFile(tabsFile, JSON.stringify([{ url: "https://mail.example.com/", proxyRule: "rule-gone" }]));
    await start([`${RESTORE_TABS_SWITCH}=${tabsFile}`]);
    await createProfile();
    await launch();
    const [tab] = await api.tabs();
    expect(tab).not.toHaveProperty("proxy");
    expect((await api.list()).tabRules).toMatchObject([{ id: "rule-gone", tabs: [tab!.id], proxy: null, state: "missing" }]);
    expect(await api.fetchFrom(tab!.id, OTHER)).toMatchObject({ rule: "rule-gone", netError: "ERR_PROXY_CONNECTION_FAILED" });
    expect((await api.call("DELETE", `/tabs/${tab!.id}/proxy`)).status).toBe(200);
    expect((await api.list()).tabRules).toEqual([]);
    expect(await api.fetchFrom(tab!.id, OTHER)).toEqual({ rule: null, port: null });
  });

  it("launches with a rule that fails, fails that rule only, and holds the requests of a slow lease", async () => {
    await start();
    await createProfile();
    await harness.context.proxySecrets.set("webshare.apiKey", "key");
    const [good, slow] = [await upstream("good"), await upstream("slow", LOGIN)];
    const add = async (domain: string, proxy: unknown) =>
      (await api.call<SetDomainProxyResult>("POST", "/proxy/domain-rules", { domains: [domain], proxy })).body.rule.id;
    const goodRule = await add("shop.example.com", good.line);
    const leased = await add("slow.example.com", { source: "provider", provider: "webshare", country: "DE" });
    let answer: (ports: Array<{ port: number }>) => void = () => {};
    addresses = () => new Promise((resolve) => (answer = resolve));

    expect((await launch()).status).toBe(200);
    const [tab] = await api.tabs();
    const held = api.fetchFrom(tab!.id, "http://slow.example.com/");
    expect((await api.list()).domainRules.find((rule) => rule.id === leased)!.state).toBe("starting");
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ status: 200, body: "good" });
    answer([slow]);
    expect(await held).toMatchObject({ status: 200, body: "slow" });
    await stop();

    // The stored lease and the manual proxy are dead now, and no new address comes.
    await slow.stop();
    await good.stop();
    addresses = async () => [];
    expect((await launch()).status).toBe(200);
    await waitFor(async () => (await api.list()).domainRules.every((rule) => rule.state === "failed"), "both rules to fail", 30_000);
    const states = (await api.list()).domainRules;
    expect(states.map((rule) => rule.id)).toEqual([goodRule, leased]);
    expect(states.every((rule) => rule.reason !== null)).toBe(true);
    expect(JSON.stringify(states)).not.toMatch(/SECRET/);
    const [after] = await api.tabs();
    expect(await api.fetchFrom(after!.id, "http://slow.example.com/")).toMatchObject({ rule: leased, status: 502 });
    expect(await api.fetchFrom(after!.id, OTHER)).toEqual({ rule: null, port: null });
  });

  it("applies the rules on top of TOR, which takes the place of the profile proxy", async () => {
    await start([], { torSocksEndpoint: "127.0.0.1:9050" });
    await createProfile();
    await api.call("PATCH", "", { options: { tor: true } });
    const proxy = await upstream("site");
    await api.call("POST", "/proxy/domain-rules", { domains: ["shop.example.com"], proxy: proxy.line });
    await launch();
    expect(launches[0]).toMatchObject({ proxy: { type: "SOCKS5", port: 9050 }, proxyRoutesPath: expect.any(String) });
    expect((await api.list()).profile).toEqual({ label: "TOR", exitIp: null, exitCountry: null });
  });

  it("closes the relays and removes the file when the engine exits by itself", async () => {
    await start();
    await createProfile();
    const proxy = await upstream("site");
    await api.call("POST", "/proxy/domain-rules", { domains: ["shop.example.com"], proxy: proxy.line });
    await launch();
    const { table } = await routes();
    crashEngine(harness.sessions.get(profileId)!.pid);
    await waitFor(() => refused(table.routes[0]!.port), "the relay to close");
    await waitFor(() => gone(launches[0]!.proxyRoutesPath!), "the routes file to go");
    expect((await launch()).status).toBe(200);
    const [tab] = await api.tabs();
    expect(await api.fetchFrom(tab!.id, SITE)).toMatchObject({ body: "site" });
  });
});

describe("an engine that cannot route rules", { timeout: TIMEOUT }, () => {
  it("refuses the launch of a profile with a rule before any engine starts", async () => {
    await start([NO_PROXY_ROUTES_SWITCH]);
    await createProfile();
    const proxy = await upstream("site");
    const saved = await api.call<SetDomainProxyResult>("POST", "/proxy/domain-rules", { domains: ["shop.example.com"], proxy: proxy.line });
    expect(saved.status).toBe(200);
    expect(await launch()).toMatchObject({ status: 422, body: { code: "engine_lacks_proxy_rules" } });
    expect(launches).toEqual([]);

    await api.call("DELETE", `/proxy/domain-rules/${saved.body.rule.id}`);
    expect((await launch()).status).toBe(200);
    const [tab] = await api.tabs();
    for (const refusal of [
      await api.call("PUT", `/tabs/${tab!.id}/proxy`, { proxy: proxy.line }),
      await api.call("POST", "/proxy/domain-rules", { domains: ["shop.example.com"], proxy: proxy.line }),
      await api.call("POST", "/tools/new_tab", { proxy: proxy.line }),
    ]) {
      expect(refusal).toMatchObject({ status: 422, body: { code: "engine_lacks_proxy_rules" } });
    }
    expect(await api.list()).toEqual({ profile: null, domainRules: [], tabRules: [] });
    expect(harness.db.prepare("SELECT COUNT(*) FROM proxies").pluck().get()).toBe(0);
  });
});

describe("the tab menu clicks", { timeout: TIMEOUT }, () => {
  it("reach an open read of the app with the profile and the tab", async () => {
    await start();
    await createProfile();
    await launch();
    const [tab] = await api.tabs();
    const read = (query: string) => requestJson<{ events: unknown[]; cursor: number }>(harness.base, "GET", `/api/tab-proxy-requests${query}`);
    const { cursor } = (await read("")).body;
    const waiting = read(`?since=${cursor}&waitMs=25000`);
    await fakeTabProxyMenu(await harness.socketOf(profileId), tab!.id, "token-1");
    expect((await waiting).body).toEqual({
      events: [{ seq: cursor + 1, at: expect.any(Number), profileId, tab: tab!.id, activationToken: "token-1" }],
      cursor: cursor + 1,
    });
    // No since gives no old event.
    expect((await read("")).body).toEqual({ events: [], cursor: cursor + 1 });
    expect(await read("?since=x")).toMatchObject({ status: 400, body: { code: "invalid_argument" } });
    expect((await read("?since=0&waitMs=25001")).status).toBe(400);

    // The stop of the core answers an open read at once.
    const open = read(`?since=${cursor + 1}&waitMs=25000`);
    const stopped = Date.now();
    await harness.service.stop();
    await open;
    expect(Date.now() - stopped).toBeLessThan(10_000);
    await start();
  });
});

describe("a stopped profile", { timeout: TIMEOUT }, () => {
  it("refuses a tab proxy with not_launched and takes the domain tools", async () => {
    await start();
    await createProfile();
    const proxy = await upstream("site");
    for (const reply of [
      await api.call<SetTabProxyToolResult>("PUT", "/tabs/tab-1/proxy", { proxy: proxy.line }),
      await api.call("DELETE", "/tabs/tab-1/proxy"),
      await api.tool("set_tab_proxy", { tab: "tab-1", proxy: proxy.line }),
    ]) {
      expect(reply).toMatchObject({ status: 409, body: { code: "not_launched" } });
    }
    const set = await api.tool<SetDomainProxyResult>("set_domain_proxy", { domains: ["shop.example.com"], proxy: proxy.line });
    expect(set).toMatchObject({ status: 200, body: { exitIp: null } });
    const check = await api.call("POST", `/proxy/rules/${set.body.rule.id}/check`);
    expect(check).toMatchObject({ status: 200, body: { state: "ok", exitIp: "203.0.113.50" } });
    expect((await api.tool<{ domainRules: unknown[] }>("list_proxies")).body.domainRules).toMatchObject([{ state: "ok" }]);
    expect(await requestJson(harness.base, "GET", "/api/profiles/absent/proxy/rules")).toMatchObject({ status: 404, body: { code: "not_found" } });
  });
});
