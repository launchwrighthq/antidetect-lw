// The tab and domain proxies against the stub daemon and the fakes (tab-and-domain-proxy spec 2.9).

import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Client,
  DomainTaken,
  EngineLacksProxyRules,
  InvalidDomain,
  InvalidProxy,
  ProviderProxy,
  Proxy,
  ProxyRuleError,
  ProxyUnreachable,
  ScriptProxy,
  TooManyRules,
  type ProxyInput,
  type Session,
} from "../../src/index.ts";
import { FakeClient, FakeSession } from "../../src/testing.ts";
import { Transport } from "../../src/transport.ts";
import { rejection } from "../contract/backend.ts";
import { StubDaemon } from "./stub_daemon.ts";

const SECRET = "secret-value";
const LINE = `socks5://user:${SECRET}@198.51.100.7:1080`;
const LABEL = "SOCKS5 198.51.100.7:1080";
const TAB = { id: "t1", url: "about:blank", title: "", windowId: "w1", active: true, default: true };
const ROUTED_TAB = { ...TAB, proxyRule: "r1", proxy: LABEL };
const RULE = {
  id: "r1",
  kind: "tab",
  domains: [],
  tabs: ["t1"],
  proxy: { source: "static", label: LABEL, type: "SOCKS5", host: "198.51.100.7", port: 1080, hasLogin: true },
  state: "ok",
  reason: null,
  exitIp: "203.0.113.4",
  exitCountry: "DE",
};
const SET_RESULT = { rule: RULE, exitIp: "203.0.113.4", exitCountry: "DE", warnings: ["timezone_mismatch"] };
const NO_RULES = { profile: null, domainRules: [], tabRules: [] };

describe("proxies against the stub daemon", () => {
  let stub: StubDaemon;
  let session: Session;

  beforeEach(async () => {
    stub = await StubDaemon.start();
    stub.running("p1");
    session = await new Client({ baseUrl: stub.url }).open("p1");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await stub.close();
  });

  function bodies(tool: string): unknown[] {
    return stub.sent("POST", `/api/profiles/p1/tools/${tool}`).map((request) => JSON.parse(request.body.toString()));
  }

  it("sets and clears the proxy of a tab", async () => {
    stub.tool("p1", "set_tab_proxy", { body: { tab: ROUTED_TAB, ...SET_RESULT } });
    stub.tool("p1", "clear_tab_proxy", { body: { tab: TAB } });
    const tab = await session.tab("t1");
    const { tab: routed, ...rest } = await tab.setProxy(LINE);
    expect([tab.proxy, routed.proxy]).toEqual([null, LABEL]);
    expect(rest).toEqual(SET_RESULT);
    expect((await routed.clearProxy()).proxy).toBeNull();
    expect(bodies("set_tab_proxy")).toEqual([{ tab: "t1", proxy: LINE }]);
    expect(bodies("clear_tab_proxy")).toEqual([{ tab: "t1" }]);
  });

  it.each<[string, ProxyInput, unknown]>([
    ["a line", LINE, LINE],
    [
      "a Proxy",
      new Proxy({ type: "HTTP", host: "198.51.100.7", port: 8080, username: "user", password: SECRET }),
      { type: "HTTP", host: "198.51.100.7", port: 8080, username: "user", password: SECRET },
    ],
    ["a short ProviderProxy", new ProviderProxy({ provider: "iproyal", country: "DE" }), { source: "provider", provider: "iproyal", country: "DE" }],
    [
      "a full ProviderProxy",
      new ProviderProxy({ provider: "webshare", country: "US", account: "second", lifetimeMinutes: 30 }),
      { source: "provider", provider: "webshare", country: "US", account: "second", lifetimeMinutes: 30 },
    ],
    ["a short ScriptProxy", new ScriptProxy({ scriptId: "s1" }), { source: "script", scriptId: "s1" }],
    [
      "a full ScriptProxy",
      new ScriptProxy({ scriptId: "s1", country: "US", params: { key: SECRET } }),
      { source: "script", scriptId: "s1", country: "US", params: { key: SECRET } },
    ],
  ])("sends %s to the three tools that take a proxy", async (_name, proxy, sent) => {
    stub.tool("p1", "set_tab_proxy", { body: { tab: ROUTED_TAB, ...SET_RESULT } });
    stub.tool("p1", "set_domain_proxy", { body: SET_RESULT });
    stub.tool("p1", "new_tab", { body: { tab: ROUTED_TAB } });
    await (await session.tab("t1")).setProxy(proxy);
    await session.setDomainProxy(["example.com"], proxy);
    expect((await session.newTab({ window: false, proxy })).proxy).toBe(LABEL);
    expect(bodies("set_tab_proxy")).toEqual([{ tab: "t1", proxy: sent }]);
    expect(bodies("set_domain_proxy")).toEqual([{ domains: ["example.com"], proxy: sent }]);
    expect(bodies("new_tab")).toEqual([{ window: false, proxy: sent }]);
    if (typeof proxy !== "string") expect(`${proxy} ${inspect(proxy)}`).not.toContain(SECRET);
  });

  it("sends no proxy for a new tab without one", async () => {
    stub.tool("p1", "new_tab", { body: { tab: TAB } });
    expect((await session.newTab()).proxy).toBeNull();
    expect(bodies("new_tab")).toEqual([{ window: true }]);
  });

  it("sets, clears and lists the domain proxies", async () => {
    const rules = { ...NO_RULES, domainRules: [{ ...RULE, kind: "domain", tabs: [], domains: ["example.com"] }] };
    stub.tool("p1", "set_domain_proxy", { body: SET_RESULT });
    stub.tool("p1", "clear_domain_proxy", { body: { removed: ["example.com"] } });
    stub.tool("p1", "list_proxies", { body: rules });
    expect((await session.setDomainProxy(["example.com"], LINE)).warnings).toEqual(["timezone_mismatch"]);
    expect(await session.clearDomainProxy(["example.com", "example.org"])).toEqual(["example.com"]);
    expect(await session.listProxies()).toEqual(rules);
    expect(bodies("clear_domain_proxy")).toEqual([{ domains: ["example.com", "example.org"] }]);
    expect(bodies("list_proxies")).toEqual([{}]);
  });

  it("throws on a bad argument before any call and shows no value", async () => {
    const tab = await session.tab("t1");
    const caught = await rejection(tab.setProxy({ host: "h", password: SECRET } as never));
    expect(caught).toBeInstanceOf(TypeError);
    expect(caught.message).not.toContain(SECRET);
    expect(await rejection(session.setDomainProxy("example.com" as never, LINE))).toBeInstanceOf(TypeError);
    expect(await rejection(session.clearDomainProxy([]))).toBeInstanceOf(TypeError);
    expect([...bodies("set_tab_proxy"), ...bodies("set_domain_proxy"), ...bodies("clear_domain_proxy")]).toEqual([]);
  });

  it.each([
    ["proxy_unreachable", ProxyUnreachable],
    ["invalid_proxy", InvalidProxy],
    ["invalid_domain", InvalidDomain],
    ["domain_taken", DomainTaken],
    ["too_many_rules", TooManyRules],
    ["engine_lacks_proxy_rules", EngineLacksProxyRules],
  ])("maps %s to its class", async (code, errorClass) => {
    stub.tool("p1", "set_domain_proxy", { status: 422, body: { code, message: "refused" } });
    const caught = await rejection(session.setDomainProxy(["example.com"], LINE));
    expect(caught).toBeInstanceOf(errorClass);
    expect(caught).toBeInstanceOf(ProxyRuleError);
    expect([caught.code, caught.status]).toEqual([code, 422]);
    expect(String(caught)).not.toContain(SECRET);
  });

  it("gives a set more time than the client timeout", async () => {
    const tab = await session.tab("t1");
    const request = vi.spyOn(Transport.prototype, "request").mockResolvedValue({ tab: ROUTED_TAB, ...SET_RESULT });
    await tab.setProxy(LINE);
    await session.setDomainProxy(["example.com"], LINE);
    await session.newTab({ proxy: LINE });
    expect(request.mock.calls.map((call) => call[3])).toEqual([130000, 130000, 130000]);
  });
});

describe("proxies of the fakes", () => {
  it("sets a tab proxy, reloads the tab and clears it", async () => {
    const fake = new FakeSession();
    const tab = await fake.tab(fake.tabId);
    await tab.navigate("https://example.com/");
    const result = await tab.setProxy(LINE);
    expect([result.tab.proxy, result.rule.tabs, result.rule.state]).toEqual([LABEL, ["tab-1"], "ok"]);
    expect([await tab.url(), (await tab.loadState()).navigationCount]).toEqual(["https://example.com/", 2]);
    const rules = await fake.listProxies();
    expect(rules.tabRules).toEqual([result.rule]);
    expect(JSON.stringify(rules)).not.toContain(SECRET);
    expect((await tab.clearProxy()).proxy).toBeNull();
    expect((await tab.clearProxy()).proxy).toBeNull();
    expect((await tab.loadState()).navigationCount).toBe(3);
    expect((await fake.listProxies()).tabRules).toEqual([]);
  });

  it("shares the rule with a popup until one of the tabs changes", async () => {
    const fake = new FakeSession();
    const opener = await fake.newTab({ proxy: LINE });
    const popup = opener.openPopup("https://example.com/popup");
    expect(popup.proxy).toBe(opener.proxy);
    expect((await fake.listProxies()).tabRules.map((rule) => rule.tabs)).toEqual([[opener.id, popup.id]]);
    await popup.setProxy("198.51.100.8:3128:user:pass");
    expect((await fake.listProxies()).tabRules.map((rule) => [rule.tabs, rule.proxy?.label])).toEqual([
      [[opener.id], LABEL],
      [[popup.id], "HTTP 198.51.100.8:3128"],
    ]);
    await popup.close();
    expect((await fake.listProxies()).tabRules).toHaveLength(1);
  });

  it("keeps one rule per set of domains", async () => {
    const fake = new FakeSession();
    const first = await fake.setDomainProxy(["*.Example.com", "https://www.bücher.example/a"], new ProviderProxy({ provider: "iproyal", country: "de" }));
    expect(first.rule.domains).toEqual(["example.com", "www.xn--bcher-kva.example"]);
    expect([first.rule.proxy?.label, first.exitCountry]).toEqual(["iproyal DE", "DE"]);
    const again = await fake.setDomainProxy([...first.rule.domains].reverse(), new ScriptProxy({ scriptId: "s1" }));
    expect(again.rule.id).toBe(first.rule.id);
    expect((await fake.listProxies()).domainRules.map((rule) => rule.proxy?.label)).toEqual(["s1"]);
    expect(await rejection(fake.setDomainProxy(["example.com"], LINE))).toBeInstanceOf(DomainTaken);
    expect(await fake.clearDomainProxy(["example.com", "example.org"])).toEqual(["example.com"]);
    expect(await fake.clearDomainProxy(["www.bücher.example"])).toEqual(["www.xn--bcher-kva.example"]);
    expect(await fake.listProxies()).toEqual(NO_RULES);
  });

  it("refuses what the core refuses", async () => {
    const fake = new FakeSession();
    for (const name of ["example.com:8080", "a b.example", "example.com/a", "-", ""]) {
      expect(await rejection(fake.setDomainProxy([name], LINE)), name).toBeInstanceOf(InvalidDomain);
    }
    for (const line of ["198.51.100.7", `user:${SECRET}@198.51.100.7`, "ftp://198.51.100.7:21", "198.51.100.7:70000"]) {
      const caught = await rejection(fake.newTab({ proxy: line }));
      expect(caught, line).toBeInstanceOf(InvalidProxy);
      expect(caught.message).not.toContain(SECRET);
    }
    expect(await fake.tabs()).toHaveLength(1);
    for (let number = 0; number < 50; number += 1) await fake.setDomainProxy([`a${number}.example`], LINE);
    expect(await rejection(fake.setDomainProxy(["example.com"], LINE))).toBeInstanceOf(TooManyRules);
  });

  it("changes nothing on a scripted refusal", async () => {
    const fake = new FakeSession();
    fake.answer("set_tab_proxy", new ProxyUnreachable("proxy_unreachable", "no answer", 422));
    const tab = await fake.tab(fake.tabId);
    expect(await rejection(tab.setProxy(LINE))).toBeInstanceOf(ProxyUnreachable);
    expect((await fake.tab(fake.tabId)).proxy).toBeNull();
  });

  it("lists the profile proxy of a FakeClient profile", async () => {
    const client = new FakeClient();
    const proxy = new Proxy({ type: "HTTP", host: "198.51.100.9", port: 8080, username: "user", password: SECRET });
    const expected = { label: "HTTP 198.51.100.9:8080", exitIp: null, exitCountry: null };
    const ephemeral = await client.openEphemeral({ deviceId: "dev-1", proxy });
    const saved = await client.open(await client.createProfile("dev-1", { proxy }));
    expect((await ephemeral.listProxies()).profile).toEqual(expected);
    expect((await saved.listProxies()).profile).toEqual(expected);
    expect((await (await client.open("other")).listProxies()).profile).toBeNull();
  });
});
