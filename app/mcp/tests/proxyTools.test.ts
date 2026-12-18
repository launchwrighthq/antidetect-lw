// The proxy tools and new_tab with a proxy in the dispatcher (tab-and-domain-proxy
// spec 2.9): what each hands the proxy rule port, the lanes, the guards, the
// argument errors and the codes it passes on.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  PROXY_RULE_DOMAINS_MAX,
  PROXY_RULE_ERROR_CODES,
  PROXY_TOOL_NAMES,
  type ProxyRuleDto,
  type ProxyRulesDto,
  type SetDomainProxyResult,
  type TabInfo,
} from "@antidetect/contracts";
import { createToolDispatcher, ToolError, type ProfileLifecyclePort, type ProxyRulePort, type ToolDispatcherOptions } from "../src/index.ts";
import { resolverFor } from "./fakeController.ts";
import { scriptedController, tabInfo } from "./scriptedController.ts";

const LINE = "http://proxyuser:proxypass@203.0.113.7:8080";
// The fields that the core adds to a tab with a proxy.
const PROXIED = { proxy: "HTTP 203.0.113.7:8080" };

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

const RULE: ProxyRuleDto = {
  id: "rule-1",
  kind: "domain",
  domains: ["example.com"],
  tabs: [],
  proxy: { source: "static", label: "HTTP 203.0.113.7:8080", type: "HTTP", host: "203.0.113.7", port: 8080, hasLogin: true },
  state: "ok",
  reason: null,
  exitIp: "198.51.100.4",
  exitCountry: "DE",
};
const SET: SetDomainProxyResult = { rule: RULE, exitIp: "198.51.100.4", exitCountry: "DE", warnings: ["timezone_mismatch"] };
const LIST: ProxyRulesDto = { profile: null, domainRules: [RULE], tabRules: [] };

interface RecordingPort extends ProxyRulePort {
  calls: unknown[][];
}

// before runs inside each call, so a test can refuse a call or hold it open.
function recordingPort(before: (method: string) => Promise<void> = async () => {}): RecordingPort {
  const calls: unknown[][] = [];
  async function record<T>(answer: T, ...call: [string, ...unknown[]]): Promise<T> {
    calls.push(call);
    await before(call[0]);
    return answer;
  }
  return {
    calls,
    setTabProxy: (id, tab, proxy) => record({ ...SET, tab: tabInfo(tab, PROXIED) }, "setTabProxy", id, tab, proxy),
    clearTabProxy: (id, tab) => record({ tab: tabInfo(tab) }, "clearTabProxy", id, tab),
    setDomainProxy: (id, domains, proxy) => record(SET, "setDomainProxy", id, domains, proxy),
    clearDomainProxy: (id, domains) => record({ removed: domains }, "clearDomainProxy", id, domains),
    list: (id) => record(LIST, "list", id),
    newTab: (id, params, proxy) => record({ tab: tabInfo("tab-9", PROXIED) }, "newTab", id, params, proxy),
  };
}

// r1 runs and has the focus. s1 is stopped, so only the profile port finds it.
const profiles: ProfileLifecyclePort = {
  find(profile) {
    if (profile === "s1" || profile === "Stopped") return { id: "s1", name: "Stopped" };
    if (profile === "r1" || profile === "Running") return { id: "r1", name: "Running" };
    throw new ToolError("invalid_argument", `no profile "${profile}"`);
  },
  launch: async () => ({ display: "visible", startPagesOpened: 0 }),
  stop: async () => {},
  focus: async (id) => ({ id, display: "visible" }),
  delete: async () => ({ trashed: true }),
  show: () => Promise.reject(new Error("not in this test")),
  hide: () => Promise.reject(new Error("not in this test")),
};

function setup(port: ProxyRulePort | undefined, options: ToolDispatcherOptions = {}) {
  const newTabs: unknown[] = [];
  const controller = scriptedController({
    newTab: (params) => {
      newTabs.push(params);
      return { tab: tabInfo("tab-2") };
    },
    listTabs: () => ({ tabs: [tabInfo("tab-1", PROXIED)] }),
  });
  const resolver = resolverFor([{ id: "r1", name: "Running", controller, focused: true }]);
  const dispatcher = createToolDispatcher(resolver, { profiles, ...(port ? { proxyRules: port } : {}), ...options });
  return { dispatcher, newTabs };
}

const VALID_ARGS = {
  set_tab_proxy: { tab: "tab-1", proxy: LINE },
  clear_tab_proxy: { tab: "tab-1" },
  set_domain_proxy: { domains: ["example.com"], proxy: LINE },
  clear_domain_proxy: { domains: ["example.com"] },
  list_proxies: {},
} as const;

describe("tab proxy tools", () => {
  it("set_tab_proxy and clear_tab_proxy hand the tab and the raw proxy to the port", async () => {
    const port = recordingPort();
    const { dispatcher } = setup(port);
    const proxy = { type: "SOCKS5", host: "203.0.113.8", port: 1080 };
    const set = await dispatcher.call("set_tab_proxy", { tab: "tab-1", proxy: LINE });
    expect(set.structuredContent).toEqual({ ...SET, tab: tabInfo("tab-1", PROXIED) });
    await dispatcher.call("set_tab_proxy", { tab: "tab-2", proxy, profile: "Running" });
    expect((await dispatcher.call("clear_tab_proxy", { tab: "tab-1" })).structuredContent).toEqual({ tab: tabInfo("tab-1") });
    expect(port.calls).toEqual([
      ["setTabProxy", "r1", "tab-1", LINE],
      ["setTabProxy", "r1", "tab-2", proxy],
      ["clearTabProxy", "r1", "tab-1"],
    ]);
  });

  it("queues on the lane of its tab and leaves other tabs and the profile free", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const port = recordingPort((method) => (method === "setTabProxy" ? held : Promise.resolve()));
    const { dispatcher } = setup(port);
    const order: string[] = [];
    const set = dispatcher.call("set_tab_proxy", { tab: "tab-1", proxy: LINE }).then(() => order.push("set"));
    const gesture = dispatcher.runOnTab("r1", "tab-1", async () => order.push("gesture"));
    await dispatcher.runOnTab("r1", "tab-2", async () => order.push("other tab"));
    await dispatcher.call("list_proxies", {});
    order.push("list");
    release();
    await Promise.all([set, gesture]);
    expect(order.slice(0, 2)).toEqual(["other tab", "list"]);
    expect(order.slice(2).sort()).toEqual(["gesture", "set"]);
  });

  it("needs a launched profile", async () => {
    const port = recordingPort();
    const { dispatcher } = setup(port);
    for (const name of ["set_tab_proxy", "clear_tab_proxy"] as const) {
      expect(text(await dispatcher.call(name, { ...VALID_ARGS[name], profile: "s1" })), name).toMatch(/^no_such_profile: /);
    }
    expect(port.calls).toEqual([]);
  });

  it("list_tabs shows the proxy label that the controller adds", async () => {
    const { dispatcher } = setup(recordingPort());
    const { tabs } = (await dispatcher.call("list_tabs", {})).structuredContent as { tabs: TabInfo[] };
    expect(tabs[0]?.proxy).toBe("HTTP 203.0.113.7:8080");
  });
});

describe("domain proxy tools and list_proxies", () => {
  it("take a stopped profile by name, and the focused profile without one", async () => {
    const port = recordingPort();
    const { dispatcher } = setup(port);
    const domains = ["example.com", "*.example.org"];
    expect((await dispatcher.call("set_domain_proxy", { domains, proxy: LINE, profile: "Stopped" })).structuredContent).toEqual(SET);
    expect((await dispatcher.call("clear_domain_proxy", { domains, profile: "s1" })).structuredContent).toEqual({ removed: domains });
    expect((await dispatcher.call("list_proxies", { profile: "s1" })).structuredContent).toEqual(LIST);
    await dispatcher.call("list_proxies", {});
    expect(port.calls).toEqual([
      ["setDomainProxy", "s1", domains, LINE],
      ["clearDomainProxy", "s1", domains],
      ["list", "s1"],
      ["list", "r1"],
    ]);
  });
});

describe("new_tab with a proxy", () => {
  it("opens the tab through the port, with only the params that the call gave", async () => {
    const port = recordingPort();
    const { dispatcher, newTabs } = setup(port);
    const opened = await dispatcher.call("new_tab", { url: "https://example.com/", window: false, proxy: LINE });
    expect(opened.structuredContent).toEqual({ tab: tabInfo("tab-9", PROXIED) });
    await dispatcher.call("new_tab", { proxy: LINE });
    expect(port.calls).toEqual([
      ["newTab", "r1", { url: "https://example.com/", window: false }, LINE],
      ["newTab", "r1", {}, LINE],
    ]);
    expect(newTabs).toEqual([]);
  });

  it("goes to the engine as before without one, also on a server with no port", async () => {
    const port = recordingPort();
    const withPort = setup(port);
    const without = setup(undefined);
    for (const { dispatcher, newTabs } of [withPort, without]) {
      expect((await dispatcher.call("new_tab", { url: "https://example.com/" })).structuredContent).toEqual({ tab: tabInfo("tab-2") });
      expect(newTabs).toEqual([{ url: "https://example.com/" }]);
    }
    expect(port.calls).toEqual([]);
  });
});

describe("refusals of the proxy tools", () => {
  it("answer invalid_argument with no proxy value for a wrong argument", async () => {
    const port = recordingPort();
    const { dispatcher } = setup(port);
    const tooMany = Array.from({ length: PROXY_RULE_DOMAINS_MAX + 1 }, (_, index) => `d${index}.example.com`);
    const cases: [string, Record<string, unknown>][] = [
      ["set_tab_proxy", { tab: "tab-1" }],
      ["set_tab_proxy", { tab: "tab-1", proxy: [LINE] }],
      ["set_domain_proxy", { domains: ["example.com"], proxy: null }],
      ["set_domain_proxy", { domains: [], proxy: LINE }],
      ["set_domain_proxy", { domains: tooMany, proxy: LINE }],
      ["set_domain_proxy", { domains: "example.com", proxy: LINE }],
      ["clear_domain_proxy", { domains: ["example.com", 5] }],
      ["clear_domain_proxy", {}],
      ["new_tab", { proxy: [LINE] }],
      ["new_tab", { proxy: null }],
    ];
    for (const [name, args] of cases) {
      const answer = await dispatcher.call(name, args);
      expect(answer.isError, name).toBe(true);
      expect(text(answer), name).toMatch(/^invalid_argument: (proxy|domains) must be /);
      expect(text(answer), name).not.toMatch(/proxyuser|proxypass|203\.0\.113/);
    }
    expect(text(await dispatcher.call("set_tab_proxy", { proxy: LINE }))).toBe("tab must be a string");
    expect(port.calls).toEqual([]);
  });

  it("pass on each error code of the core", async () => {
    let code = "";
    const port = recordingPort(async () => {
      throw Object.assign(new Error("refused"), { code });
    });
    const { dispatcher } = setup(port);
    for (code of [...PROXY_RULE_ERROR_CODES, "no_such_tab", "not_normal_window"]) {
      for (const [name, args] of [...Object.entries(VALID_ARGS), ["new_tab", { proxy: LINE }] as const]) {
        expect(text(await dispatcher.call(name, args)), name).toBe(`${code}: refused`);
        await expect(dispatcher.run(name, args), name).rejects.toMatchObject({ code });
      }
    }
  });

  it("refuse a profile whose Allow agents switch is off, stopped or running", async () => {
    const port = recordingPort();
    const { dispatcher } = setup(port, { agentGuard: (id) => ({ profileName: id }) });
    for (const [name, args] of [...Object.entries(VALID_ARGS), ["new_tab", { proxy: LINE }] as const]) {
      expect(text(await dispatcher.call(name, args)), name).toMatch(/^agents_not_allowed: /);
    }
    for (const name of ["set_domain_proxy", "clear_domain_proxy", "list_proxies"] as const) {
      expect(text(await dispatcher.call(name, { ...VALID_ARGS[name], profile: "s1" })), name).toMatch(/^agents_not_allowed: /);
    }
    expect(port.calls).toEqual([]);
  });

  it("refuse a tab change during a sync and leave the list readable", async () => {
    const port = recordingPort();
    const { dispatcher } = setup(port, { inputGuard: () => ({ leaderName: "Leader One" }) });
    for (const [name, args] of [["set_tab_proxy", VALID_ARGS.set_tab_proxy], ["clear_tab_proxy", VALID_ARGS.clear_tab_proxy], ["new_tab", { proxy: LINE }]] as const) {
      expect(text(await dispatcher.call(name, args)), name).toMatch(/^sync_active: /);
    }
    expect((await dispatcher.call("list_proxies", {})).structuredContent).toEqual(LIST);
    expect(port.calls).toEqual([["list", "r1"]]);
  });

  it("answer proxies_unavailable on a server with no proxy service", async () => {
    const { dispatcher, newTabs } = setup(undefined);
    for (const name of PROXY_TOOL_NAMES) {
      expect(dispatcher.has(name), name).toBe(true);
      expect(text(await dispatcher.call(name, VALID_ARGS[name])), name).toMatch(/^proxies_unavailable: /);
    }
    expect(text(await dispatcher.call("new_tab", { proxy: LINE }))).toMatch(/^proxies_unavailable: /);
    expect(newTabs).toEqual([]);
  });
});
