// PUT /api/profiles/:id/proxy/domain-rules (tab-and-domain-proxy spec 2.6, 2.9), with the real
// relays, HTTP proxies on 127.0.0.1 and the fake engine: one list in one step, or no change.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROXY_RULES_MAX, type ProxyRuleDto, type SetDomainProxyResult } from "@antidetect/contracts";
import { fakeProxyRoutes } from "@antidetect/fake-engine";
import { openFileKeychain, type JsonHttpClient } from "@antidetect/proxy";
import type { ProfileSummary } from "../../src/index.ts";
import { postJson, startCoreHarness, waitFor, type CoreHarness } from "../support/coreHarness.ts";
import { LOGIN, ruleApi, startSilentProxy, startUpstream, upstreamChecker, type RuleApi, type SilentProxy, type Upstream } from "../support/ruleHarness.ts";

const TIMEOUT = 60_000;
const ONE = "http://one.example.com/";
const TWO = "http://two.example.com/";

let dir: string;
let secretsFile: string;
let harness: CoreHarness;
let api: RuleApi;
let profileId: string;
let servers: Array<{ stop(): Promise<void> }>;
let webshare: number[];
// A Webshare renewal skips the host of the lease in use, so a test of one changes it.
let webshareHost: string;
let checker: ReturnType<typeof upstreamChecker>;

const webshareHttp: JsonHttpClient = {
  getJson: async () => ({
    status: 200,
    body: { next: null, results: webshare.map((port) => ({ proxy_address: webshareHost, port, ...LOGIN, country_code: "DE", valid: true })) },
  }),
};
const PROVIDER = { source: "provider", provider: "webshare", country: "DE" };

async function upstream(...args: Parameters<typeof startUpstream>): Promise<Upstream> {
  const started = await startUpstream(...args);
  servers.push(started);
  return started;
}

async function silentProxy(port = 0): Promise<SilentProxy> {
  const started = await startSilentProxy(port);
  servers.push(started);
  return started;
}

const put = <T = { results: SetDomainProxyResult[] }>(rules: unknown) => api.call<T>("PUT", "/proxy/domain-rules", { rules });

async function save(rules: unknown): Promise<SetDomainProxyResult[]> {
  const reply = await put(rules);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body.results;
}

const rows = (table: string) => harness.db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
const engineTables = async () => (await fakeProxyRoutes(await harness.socketOf(profileId))).tables;
const listeners = () => process.getActiveResourcesInfo().filter((name) => name === "TCPServerWrap").length;

// Every place where a refused save could leave something.
async function everything() {
  return {
    tables: await engineTables(),
    rules: rows("proxy_rules"),
    domains: rows("proxy_rule_domains"),
    proxies: rows("proxies"),
    leases: rows("proxy_leases"),
    events: rows("proxy_lease_events"),
    secrets: await readFile(secretsFile, "utf8"),
    listeners: listeners(),
  };
}

async function start(setLimitMs?: number): Promise<void> {
  harness = await startCoreHarness(dir, undefined, {
    keychain: await openFileKeychain(secretsFile),
    proxy: { checker, http: webshareHttp, ...(setLimitMs === undefined ? {} : { ruleTimes: { setLimitMs } }) },
  });
  profileId = (await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "List", deviceProfileId: "dev-desktop" })).id;
  api = ruleApi(harness, profileId);
  await harness.context.proxySecrets.set("webshare.apiKey", "api-key-SECRET-4471");
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-rule-list-"));
  secretsFile = join(dir, "secrets.json");
  servers = [];
  webshare = [];
  webshareHost = "127.0.0.1";
  checker = upstreamChecker();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await harness.service.stop();
  for (const server of servers) await server.stop();
  await rm(dir, { recursive: true, force: true });
}, TIMEOUT);

// A connection that stays open between two requests.
async function keepAlive(port: number): Promise<{ socket: Socket; get(url: string): Promise<string> }> {
  const socket = connect(port, "127.0.0.1");
  await new Promise((resolve) => socket.once("connect", resolve));
  const get = (url: string) =>
    new Promise<string>((resolve, reject) => {
      socket.once("error", reject).once("close", () => reject(new Error("the connection closed")));
      socket.once("data", (chunk: Buffer) => resolve(chunk.toString()));
      socket.write(`GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\n\r\n`);
    });
  return { socket, get };
}

describe("the list of a running profile", { timeout: TIMEOUT }, () => {
  beforeEach(async () => {
    await start();
    await api.call("POST", "/launch");
  }, TIMEOUT);

  it("adds, changes and removes in one table, and leaves an unchanged proxy alone", async () => {
    const [kept, old, fresh, added] = [await upstream("kept", {}, LOGIN), await upstream("old"), await upstream("fresh"), await upstream("added")];
    webshare = [kept.port];
    const [lease, changed, removed] = await save([
      { domains: ["lease.example.com"], proxy: PROVIDER },
      { domains: ["one.example.com"], proxy: old.line },
      { domains: ["gone.example.com"], proxy: old.line },
    ]);
    const before = await engineTables();
    expect(before).toHaveLength(1);
    const portOf = (rule: string) => before[0]!.routes.find((route) => route.rule === rule)!.port;
    const leases = rows("proxy_leases");
    const open = await keepAlive(portOf(lease!.rule.id));
    expect(await open.get("http://lease.example.com/")).toContain("kept");
    checker.checked.length = 0;

    const results = await save([
      { domains: ["https://two.example.com/a"], proxy: added.line },
      { id: changed!.rule.id, domains: ["one.example.com"], proxy: fresh.line },
      { id: lease!.rule.id, domains: ["lease.example.com", "more.example.com"] },
    ]);
    expect(results.map(({ rule }) => rule.domains)).toEqual([["two.example.com"], ["one.example.com"], ["lease.example.com", "more.example.com"]]);
    expect(results.slice(1).map(({ rule }) => rule.id)).toEqual([changed!.rule.id, lease!.rule.id]);
    expect(results.every(({ exitIp, rule }) => exitIp === "203.0.113.50" && rule.state === "ok")).toBe(true);

    const tables = await engineTables();
    expect(tables).toHaveLength(2);
    expect(tables[1]!.routes.find((route) => route.rule === lease!.rule.id)!.port).toBe(portOf(lease!.rule.id));
    expect(tables[1]!.routes.map((route) => route.rule).sort()).toEqual(results.map(({ rule }) => rule.id).sort());
    expect(checker.checked.map((proxy) => proxy.port).sort()).toEqual([fresh.port, added.port].sort());
    expect(rows("proxy_leases")).toEqual(leases);
    expect(await open.get("http://more.example.com/")).toContain("kept");
    open.socket.destroy();

    const [tab] = await api.tabs();
    expect(await api.fetchFrom(tab!.id, ONE)).toMatchObject({ body: "fresh" });
    expect(await api.fetchFrom(tab!.id, TWO)).toMatchObject({ body: "added" });
    expect(await api.fetchFrom(tab!.id, "http://gone.example.com/")).toEqual({ rule: null, port: null });
    for (const rule of [changed!, removed!]) await expect(fetch(`http://127.0.0.1:${portOf(rule.rule.id)}/`)).rejects.toThrow();
    expect([rows("proxy_rules").length, rows("proxies").length]).toEqual([3, 3]);

    expect(await save([])).toEqual([]);
    expect((await engineTables()).at(-1)).toEqual({ routes: [], domains: [] });
    for (const table of ["proxy_rules", "proxy_rule_domains", "proxies", "proxy_leases", "proxy_lease_events"]) expect([table, rows(table)]).toEqual([table, []]);
    expect(Object.keys(JSON.parse(await readFile(secretsFile, "utf8")) as object)).toEqual(["proxy-secret/webshare.apiKey"]);
  });

  it("swaps the domains of two rules with no check and no gap", async () => {
    const [a, b] = [await upstream("a"), await upstream("b")];
    const [one, two] = await save([
      { domains: ["one.example.com"], proxy: a.line },
      { domains: ["two.example.com"], proxy: b.line },
    ]);
    checker.checked.length = 0;
    const results = await save([
      { id: one!.rule.id, domains: ["two.example.com"] },
      { id: two!.rule.id, domains: ["one.example.com"] },
    ]);
    expect(results.map(({ rule }) => [rule.id, rule.domains])).toEqual([[one!.rule.id, ["two.example.com"]], [two!.rule.id, ["one.example.com"]]]);
    expect(checker.checked).toEqual([]);
    const [before, after, ...more] = await engineTables();
    expect(more).toEqual([]);
    expect(after!.routes).toEqual(before!.routes);
    expect(after!.domains.map((entry) => entry.domain).sort()).toEqual(["one.example.com", "two.example.com"]);
    const [tab] = await api.tabs();
    expect(await api.fetchFrom(tab!.id, ONE)).toMatchObject({ body: "b" });
    expect(await api.fetchFrom(tab!.id, TWO)).toMatchObject({ body: "a" });
  });

  it("refuses a bad list whole, names the entry and its domains, and leaves nothing behind", async () => {
    const [good, dead] = [await upstream("good", {}, LOGIN), await upstream("dead", {}, LOGIN)];
    await dead.stop();
    webshare = [good.port];
    const [one, two] = await save([
      { domains: ["one.example.com"], proxy: PROVIDER },
      { domains: ["two.example.com"], proxy: good.line },
    ]);
    const kept = { id: one!.rule.id, domains: ["one.example.com"] };
    const change = { id: two!.rule.id, domains: ["two.example.com", "three.example.com"], proxy: good.line };
    const extra = { domains: ["four.example.com"], proxy: PROVIDER };
    const tab = (await api.newTab("https://tab.example.com/", good.line)).proxyRule!;
    const before = await everything();
    const secretLine = `gw.example.com:8080:${LOGIN.username}:${LOGIN.password}`;
    const many = Array.from({ length: PROXY_RULES_MAX + 1 }, (_, index) => ({ domains: [`n${index}.example.com`], proxy: good.line }));
    const cases: Array<[number, string, RegExp, unknown]> = [
      [422, "proxy_unreachable", /^rules\[2\] \(dead\.example\.com\): the proxy does not answer: .*ECONNREFUSED/, [kept, change, { domains: ["dead.example.com"], proxy: dead.line }, extra]],
      [422, "invalid_domain", /^rules\[1\]: domains\[1\] is not a domain/, [kept, { ...change, domains: ["two.example.com", secretLine] }]],
      [422, "domain_taken", /^rules\[2\] \(five\.example\.com, one\.example\.com\): domain one\.example\.com/, [kept, change, { ...extra, domains: ["five.example.com", "one.example.com"] }]],
      [422, "too_many_rules", /holds at most 50 domain proxy rules/, many],
      [404, "no_such_rule", /^rules\[1\] \(x\.example\.com\)/, [kept, { id: "rule-absent", domains: ["x.example.com"] }]],
      [404, "no_such_rule", /^rules\[1\] \(x\.example\.com\)/, [kept, { id: tab, domains: ["x.example.com"] }]],
      [422, "invalid_proxy", /^rules\[1\] \(x\.example\.com\) has no id and no proxy/, [kept, { domains: ["x.example.com"] }]],
      [422, "invalid_proxy", /^rules\[1\] \(x\.example\.com\): the proxy line does not parse/, [kept, { domains: ["x.example.com"], proxy: `${LOGIN.username}:${LOGIN.password}` }]],
      [400, "invalid_argument", /^rules\[1\] \(x\.example\.com\) has the id of rules\[0\]/, [kept, { id: kept.id, domains: ["x.example.com"] }]],
      [400, "invalid_argument", /^rules is not a list/, { 0: kept }],
      [400, "invalid_argument", /^rules\[0\] is not an object/, ["one.example.com"]],
    ];
    for (const [status, code, message, rules] of cases) {
      const reply = await put<{ code: string; message: string }>(rules);
      expect([code, reply.status, reply.body.code]).toEqual([code, status, code]);
      expect(reply.body.message).toMatch(message);
      expect(reply.body.message).not.toMatch(/SECRET|127\.0\.0\.1|gw\.example/);
      expect(reply.body.message).not.toContain(String(dead.port));
      expect(await everything(), code).toEqual(before);
    }
  });

  it("puts the old table back when the engine refuses the new one", async () => {
    const [a, b] = [await upstream("a"), await upstream("b")];
    const [one] = await save([{ domains: ["one.example.com"], proxy: a.line }]);
    const { tables: _tables, ...before } = await everything();
    const automation = harness.sessions.get(profileId)!.automation;
    vi.spyOn(automation, "setProxyRoutes").mockRejectedValueOnce(new Error("the engine is busy"));
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect((await put([{ id: one!.rule.id, domains: ["one.example.com"], proxy: b.line }, { domains: ["two.example.com"], proxy: b.line }])).status).toBe(500);
    const { tables, ...after } = await everything();
    expect(after).toEqual(before);
    expect(tables.at(-1)).toEqual(tables[0]);
    const [tab] = await api.tabs();
    expect(await api.fetchFrom(tab!.id, ONE)).toMatchObject({ body: "a" });
  });
});

describe("the list of a stopped profile", { timeout: TIMEOUT }, () => {
  it("is saved with no check, and an absent proxy keeps the login", async () => {
    await start();
    const proxy = await upstream("site", {}, LOGIN);
    const [one, two] = await save([
      { domains: ["one.example.com"], proxy: proxy.line },
      { domains: ["two.example.com"], proxy: { type: "HTTP", host: "127.0.0.1", port: 9 } },
    ]);
    expect(one).toMatchObject({ exitIp: null, exitCountry: null, warnings: [], rule: { state: "unchecked" } });
    const results = await save([{ domains: ["one.example.com"], proxy: proxy.line }, { id: one!.rule.id, domains: ["two.example.com"] }]);
    expect(results[1]!.rule).toMatchObject({ id: one!.rule.id, proxy: { hasLogin: true } });
    expect(rows("proxy_rules").map((row) => row.id)).not.toContain(two!.rule.id);
    expect(rows("proxies")).toHaveLength(2);
    expect(checker.checked).toEqual([]);

    await api.call("POST", "/launch");
    const [tab] = await api.tabs();
    expect(await api.fetchFrom(tab!.id, TWO)).toMatchObject({ status: 200, body: "site" });
  });
});

describe("a proxy that takes the connection and never answers", { timeout: TIMEOUT }, () => {
  const LIMIT_MS = 1_500;

  beforeEach(async () => {
    await start(LIMIT_MS);
    await api.call("POST", "/launch");
  }, TIMEOUT);

  it("ends each set at its time limit, with a list as one set, and frees the profile", async () => {
    const [good, silent] = [await upstream("good"), await silentProxy()];
    await api.call("POST", "/proxy/domain-rules", { domains: ["one.example.com"], proxy: good.line });
    const [tab] = await api.tabs();
    const line = `http://127.0.0.1:${silent.port}`;
    const withLogin = `http://${LOGIN.username}:${LOGIN.password}@127.0.0.1:${silent.port}`;
    webshare = [silent.port];
    const before = await everything();
    const entry = (name: string, proxy: unknown) => ({ domains: [`${name}.example.com`], proxy });
    const sets: Array<[string, () => Promise<{ status: number; body: unknown }>]> = [
      ["domain", () => api.call("POST", "/proxy/domain-rules", entry("a", line))],
      ["domain with a lease", () => api.call("POST", "/proxy/domain-rules", entry("a", PROVIDER))],
      ["tab", () => api.call("PUT", `/tabs/${tab!.id}/proxy`, { proxy: line })],
      ["list", () => put([entry("a", line), entry("b", good.line), entry("c", withLogin), entry("d", PROVIDER)])],
    ];
    for (const [name, set] of sets) {
      const started = Date.now();
      const reply = await set();
      expect(reply, name).toMatchObject({ status: 422, body: { code: "proxy_unreachable", message: expect.stringContaining("no answer in 1.5 s") } });
      expect(Date.now() - started, name).toBeLessThan(2 * LIMIT_MS);
      await waitFor(() => silent.sockets.size === 0, `the reads of ${name} to end`);
      expect(await everything(), name).toEqual(before);
    }
    const next = await api.call("POST", "/proxy/domain-rules", { domains: ["two.example.com"], proxy: good.line });
    expect(next.status).toBe(200);
  });

  const NO_ANSWER = { status: 422, body: { code: "proxy_unreachable", message: expect.stringContaining("no answer in 1.5 s") } };
  const domainRule = async (name: string, proxy: unknown) => {
    const reply = await api.call<SetDomainProxyResult>("POST", "/proxy/domain-rules", { domains: [`${name}.example.com`], proxy });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    return reply.body.rule.id;
  };
  const renew = (rule: string) => api.call<ProxyRuleDto>("POST", `/proxy/rules/${rule}/renew`);
  const check = (rule: string) => api.call<ProxyRuleDto>("POST", `/proxy/rules/${rule}/check`);

  it("ends a renew at the limit and leaves the lease of before in force", async () => {
    const [good, next, silent] = [await upstream("good", {}, LOGIN), await upstream("next", {}, LOGIN), await silentProxy()];
    webshare = [good.port];
    const rule = await domainRule("one", PROVIDER);
    const [tab] = await api.tabs();
    const before = await everything();
    [webshare, webshareHost] = [[silent.port], "localhost"];
    const renewal = renew(rule);
    await waitFor(() => silent.sockets.size > 0, "the renew to reach the silent proxy");
    // This change waits for the renew, and for no longer than the limit.
    const queued = api.call("POST", "/proxy/domain-rules", { domains: ["two.example.com"], proxy: good.line });
    expect(await renewal).toMatchObject(NO_ANSWER);
    await queued;
    await waitFor(() => silent.sockets.size === 0, "the reads of the renew to end");
    expect(rows("proxy_leases")).toEqual(before.leases);
    expect(rows("proxy_lease_events")).toEqual(before.events);
    expect((await api.list()).domainRules[0]).toMatchObject({ id: rule, state: "ok", reason: null });
    expect(await api.fetchFrom(tab!.id, ONE)).toMatchObject({ status: 200, body: "good" });

    webshare = [next.port];
    expect(await renew(rule)).toMatchObject({ status: 200, body: { state: "ok" } });
    expect(await api.fetchFrom(tab!.id, ONE)).toMatchObject({ body: "next" });

    await api.call("POST", "/stop");
    const stored = rows("proxy_leases");
    [webshare, webshareHost] = [[silent.port], "127.0.0.1"];
    expect(await renew(rule)).toMatchObject(NO_ANSWER);
    expect(rows("proxy_leases")).toEqual(stored);
  });

  it("ends the renew of a rule whose launch failed, and a later renew starts it", async () => {
    const [good, silent] = [await upstream("good", {}, LOGIN), await silentProxy()];
    await api.call("POST", "/stop");
    const rule = await domainRule("one", PROVIDER);
    await api.call("POST", "/launch");
    await waitFor(async () => (await api.list()).domainRules[0]!.state === "failed", "the launch of the rule to fail", 20_000);
    webshare = [silent.port];
    expect(await renew(rule)).toMatchObject(NO_ANSWER);
    const [tab] = await api.tabs();
    expect(await api.fetchFrom(tab!.id, ONE)).toMatchObject({ status: 502 });
    webshare = [good.port];
    expect(await renew(rule)).toMatchObject({ status: 200, body: { state: "ok" } });
    expect(await api.fetchFrom(tab!.id, ONE)).toMatchObject({ body: "good" });
  });

  it("answers a check at the limit with the rule as failed, on a running and on a stopped profile", async () => {
    const good = await upstream("good");
    const rule = await domainRule("one", good.line);
    await good.stop();
    const silent = await silentProxy(good.port);
    for (const phase of ["running", "stopped"]) {
      if (phase === "stopped") await api.call("POST", "/stop");
      expect(await check(rule), phase).toMatchObject({ status: 200, body: { id: rule, state: "failed", reason: "no answer in 1.5 s" } });
      await waitFor(() => silent.sockets.size === 0, `the read of the ${phase} check to end`);
    }
  });

  it("counts the limit from the arrival of a call", async () => {
    const silent = await silentProxy();
    const line = `http://127.0.0.1:${silent.port}`;
    const started = Date.now();
    const replies = await Promise.all(["a", "b", "c"].map((name) => api.call("POST", "/proxy/domain-rules", { domains: [`${name}.example.com`], proxy: line })));
    expect(Date.now() - started).toBeLessThan(2 * LIMIT_MS);
    for (const reply of replies) expect(reply).toMatchObject({ status: 422, body: { code: "proxy_unreachable" } });
    expect(rows("proxies")).toEqual([]);
  });

  it("refuses a call whose time runs out in the queue, and never runs it", async () => {
    const good = await upstream("good", {}, LOGIN);
    webshare = [good.port];
    const rule = await domainRule("one", PROVIDER);
    const [tab] = await api.tabs();
    const before = await everything();
    checker.checked.length = 0;
    let release = (): void => {};
    const holder = harness.context.proxyRuleLifecycle.inOrder(profileId, () => new Promise<void>((resolve) => (release = resolve)));
    const replies = await Promise.all([
      put([{ domains: ["two.example.com"], proxy: good.line }]),
      api.call("POST", "/proxy/domain-rules", { domains: ["two.example.com"], proxy: good.line }),
      api.call("PATCH", `/proxy/domain-rules/${rule}`, { domains: ["two.example.com"] }),
      api.call("PUT", `/tabs/${tab!.id}/proxy`, { proxy: good.line }),
      api.tool("new_tab", { url: TWO, proxy: good.line }),
      renew(rule),
    ]);
    for (const reply of replies) {
      expect(reply).toMatchObject({ status: 422, body: { code: "proxy_unreachable", message: "other proxy changes of this profile still run" } });
    }
    release();
    await holder;
    await harness.context.proxyRuleLifecycle.inOrder(profileId, async () => {});
    expect(await everything()).toEqual(before);
    expect(checker.checked).toEqual([]);
    expect(await api.tabs()).toHaveLength(1);
    await domainRule("two", good.line);
  });
});
