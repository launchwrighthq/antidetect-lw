// The proxy routes of tab-and-domain-proxy spec 2.2 to 2.8 on the FakeEngine
// class: the order, a missing rule, the live change, popups and restored tabs.

import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { UNKNOWN_METHOD_CODE, type ProxyRouteTable } from "@antidetect/contracts";
import type { FakeEngine } from "../src/fakeEngine.ts";
import { REGISTER_LATENCY_MS } from "../src/formFixture.ts";
import { writeProbeExtension } from "../src/probeExtension.ts";
import { launchedOn, sleep } from "./support/engine.ts";

const TABLE: ProxyRouteTable = {
  routes: [
    { rule: "r-tab", port: 4101 },
    { rule: "r-site", port: 4102 },
    { rule: "r-other", port: 4103 },
  ],
  domains: [{ domain: "site.example.com", rule: "r-site" }],
};

function routed(url: string, table: ProxyRouteTable = TABLE): FakeEngine {
  const engine = launchedOn("");
  engine.setProxyRoutes(table);
  if (url !== "") engine.navigate({ url });
  return engine;
}

function routesOf(engine: FakeEngine, tab: string): [string, string | null, number | null][] {
  return engine.proxyRoutesRecord().requests.filter((request) => request.tab === tab).map(({ url, rule, port }) => [url, rule, port]);
}

describe("the order of the routes (D1, D3)", () => {
  it("sends a request to the domain rule, then the tab rule, then the launch proxy", () => {
    const engine = routed("");
    const { tab } = engine.newTab({ proxyRule: "r-tab" });
    for (const id of [tab.id, "tab-1"]) {
      engine.navigate({ url: "https://www.site.example.com/", tab: id });
      engine.navigate({ url: "https://plain.example.com/", tab: id });
    }
    expect(routesOf(engine, tab.id)).toEqual([
      ["https://www.site.example.com/", "r-site", 4102],
      ["https://plain.example.com/", "r-tab", 4101],
    ]);
    expect(routesOf(engine, "tab-1")).toEqual([
      ["https://www.site.example.com/", "r-site", 4102],
      ["https://plain.example.com/", null, null],
    ]);
  });

  it("routes the frames and subresources of a page by their own host", () => {
    const engine = routed("", { ...TABLE, domains: [{ domain: "challenge.example.net", rule: "r-site" }] });
    engine.setTabProxy({ tab: "tab-1", rule: "r-tab" });
    engine.navigate({ url: "https://plain.example.com/frames" });
    expect(routesOf(engine, "tab-1")).toEqual([
      ["https://plain.example.com/frames", "r-tab", 4101],
      ["https://challenge.example.net/frame?sitekey=fake-sitekey-123", "r-site", 4102],
      ["https://challenge.example.net/challenge.js", "r-site", 4102],
      ["https://plain.example.com/frames/inner", "r-tab", 4101],
    ]);
  });

  it("gives a worker the tab rule only while every tab of its origin shares it", () => {
    const engine = routed("");
    const sync = "https://plain.example.com/sw/sync";
    const { tab } = engine.newTab({ url: "https://plain.example.com/form", proxyRule: "r-tab" });
    expect(routesOf(engine, tab.id)).toContainEqual([sync, "r-tab", 4101]);
    const { tab: second } = engine.newTab({ url: "https://plain.example.com/form" });
    expect(routesOf(engine, second.id)).toContainEqual([sync, null, null]);
    engine.setTabProxy({ tab: tab.id, rule: "r-other" });
    expect(routesOf(engine, tab.id)).toContainEqual([sync, null, null]);
  });

  it("agrees with the shared match cases", () => {
    const shared = JSON.parse(readFileSync(new URL("../../../contracts/conformance/proxy-domain-match.json", import.meta.url), "utf8")) as {
      domains: ProxyRouteTable["domains"];
      cases: { name: string; host: string; rule: string | null }[];
    };
    const engine = routed("", { routes: [], domains: shared.domains });
    for (const { name, host, rule } of shared.cases) {
      expect(engine.proxyRouteOf("tab-1", `https://${host}/`).rule, name).toBe(rule);
    }
  });
});

describe("a missing rule (D6)", () => {
  it("fails the document and takes no other route", () => {
    const engine = routed("");
    engine.setTabProxy({ tab: "tab-1", rule: "r-gone" });
    expect(() => engine.navigate({ url: "https://plain.example.com/form" })).toThrow(
      expect.objectContaining({ code: "navigation_failed", message: expect.stringContaining("ERR_PROXY_CONNECTION_FAILED") }),
    );
    expect(routesOf(engine, "tab-1")).toEqual([["https://plain.example.com/form", "r-gone", null]]);
    expect(engine.snapshot().elements).toEqual([]);
    expect(engine.navigate({ url: "https://site.example.com/" })).toMatchObject({ status: 200 });
  });

  it("fails a subresource and a frame of its domain, and the page loads", () => {
    const engine = routed("", { routes: [], domains: [{ domain: "challenge.example.net", rule: "r-gone" }] });
    engine.startNetworkCapture({});
    expect(engine.navigate({ url: "https://plain.example.com/frames" })).toMatchObject({ status: 200 });
    const failed = engine.readCapturedRequests({}).requests.filter((request) => request.state === "failed");
    expect(failed.map((request) => [request.url, request.netError])).toEqual([
      ["https://challenge.example.net/frame?sitekey=fake-sitekey-123", "ERR_PROXY_CONNECTION_FAILED"],
    ]);
  });
});

describe("setTabProxy (D7)", () => {
  it("reloads the tab on the new route, adds no history entry and clears again", () => {
    const engine = routed("https://plain.example.com/a");
    const before = engine.readLoadState().navigationCount;
    expect(engine.setTabProxy({ tab: "tab-1", rule: "r-tab" }).tab).toMatchObject({ id: "tab-1", proxyRule: "r-tab" });
    expect(engine.readLoadState().navigationCount).toBe(before + 1);
    expect(() => engine.goHistory({ action: "back" })).toThrow(expect.objectContaining({ code: "no_history" }));
    expect(engine.setTabProxy({ tab: "tab-1", rule: null }).tab).not.toHaveProperty("proxyRule");
    expect(routesOf(engine, "tab-1").map(([, rule]) => rule)).toEqual([null, "r-tab", null]);
  });

  it("does not reload with reload false, or a tab that has the rule", () => {
    const engine = routed("https://plain.example.com/a");
    const before = engine.readLoadState().navigationCount;
    engine.setTabProxy({ tab: "tab-1", rule: "r-tab", reload: false });
    engine.setTabProxy({ tab: "tab-1", rule: "r-tab" });
    expect(engine.readLoadState().navigationCount).toBe(before);
    expect(engine.proxyRoutesRecord().tabRules).toEqual({ "tab-1": "r-tab" });
  });

  it("keeps the rule through a navigation, a pin and a move to another window", () => {
    const engine = routed("");
    const { tab } = engine.newTab({ proxyRule: "r-tab", window: false });
    engine.navigate({ url: "https://plain.example.com/b", tab: tab.id });
    engine.pinTab({ tab: tab.id, pinned: true });
    expect(engine.moveTab({ tab: tab.id, window: "new" }).tab.proxyRule).toBe("r-tab");
  });

  it("refuses an unknown tab, an extension surface and a bad rule", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fake-engine-routes-"));
    try {
      const probe = writeProbeExtension(dir);
      const engine = launchedOn("https://plain.example.com/", { loadExtensions: [probe.folder] });
      engine.extensionAutomation.setEnabled({ enabled: true });
      const popup = engine.openExtensionWindow(`chrome-extension://${probe.id}/popup.html`);
      expect(() => engine.setTabProxy({ tab: "tab-9", rule: "r-tab" })).toThrow(expect.objectContaining({ code: "no_such_tab" }));
      expect(() => engine.setTabProxy({ tab: popup, rule: "r-tab" })).toThrow(expect.objectContaining({ code: "not_normal_window" }));
      expect(() => engine.setTabProxy({ tab: "tab-1", rule: "" })).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("setProxyRoutes (D7)", () => {
  // Nothing waits here, so no register request ends before the assertion.
  function withOpenRequests(): FakeEngine {
    const engine = routed("");
    for (const url of ["https://site.example.com/form", "https://plain.example.com/form"]) {
      const { tab } = engine.newTab({ url });
      engine.startNetworkCapture({ tab: tab.id });
      engine.click({ ref: `${tab.id}:e11`, humanInput: true, tab: tab.id });
    }
    return engine;
  }
  const states = (engine: FakeEngine): (string | undefined)[][] =>
    ["tab-2", "tab-3"].map((tab) => engine.readCapturedRequests({ tab }).requests.map((request) => request.netError ?? request.state));

  it("ends only the open requests whose route changed and reloads no page", async () => {
    const engine = withOpenRequests();
    expect(states(engine)).toEqual([["pending"], ["pending"]]);
    const before = engine.proxyRoutesRecord().requests.length;
    engine.setProxyRoutes({ ...TABLE, domains: [] });
    expect(states(engine)).toEqual([["ERR_NETWORK_CHANGED"], ["pending"]]);
    expect(engine.proxyRoutesRecord().requests).toHaveLength(before);
    await sleep(REGISTER_LATENCY_MS * 5);
    expect(states(engine)[1]).toEqual(["complete"]);
  });

  it("records each table and refuses a bad one with no change", () => {
    const engine = routed("");
    const next = { routes: [{ rule: "r-tab", port: 4200 }], domains: [] };
    engine.setProxyRoutes(next);
    for (const bad of [{ routes: [{ rule: "x", port: 0 }], domains: [] }, { routes: [] }, { routes: [], domains: [{ domain: "a.example" }] }]) {
      expect(() => engine.setProxyRoutes(bad as unknown as ProxyRouteTable)).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    }
    expect(engine.proxyRoutesRecord()).toMatchObject({ switchPath: null, tables: [TABLE, next], table: next });
  });
});

describe("a tab that opens (D8)", () => {
  it.each([
    ["a target=_blank link", (engine: FakeEngine) => engine.click({ ref: "e5", humanInput: true, tab: "tab-1" })],
    ["window.open", (engine: FakeEngine) => engine.evaluate({ script: "window.open('/popup')", tab: "tab-1" })],
  ])("%s takes the rule of its opener from the first request", async (_name, open) => {
    const engine = routed("https://plain.example.com/opener");
    engine.setTabProxy({ tab: "tab-1", rule: "r-tab" });
    await open(engine);
    expect(routesOf(engine, "tab-2")).toEqual([["https://plain.example.com/popup", "r-tab", 4101]]);
    engine.setTabProxy({ tab: "tab-2", rule: "r-other" });
    expect(engine.proxyRoutesRecord().tabRules).toEqual({ "tab-1": "r-tab", "tab-2": "r-other" });
  });

  it("newTab has no rule, or its own one before the first request (D9)", () => {
    const engine = routed("https://plain.example.com/");
    engine.setTabProxy({ tab: "tab-1", rule: "r-tab" });
    expect(engine.newTab({ url: "https://plain.example.com/n" }).tab).not.toHaveProperty("proxyRule");
    const { tab } = engine.newTab({ url: "https://plain.example.com/o", proxyRule: "r-other" });
    expect(tab.proxyRule).toBe("r-other");
    expect(routesOf(engine, tab.id)).toEqual([["https://plain.example.com/o", "r-other", 4103]]);
  });
});

describe("restored tabs (D9)", () => {
  it("open with their rules before the first request", () => {
    const engine = launchedOn("", {
      restoreTabs: [{ url: "https://plain.example.com/" }, { url: "https://plain.example.com/two", proxyRule: "r-gone" }],
    });
    expect(engine.listTabs().tabs.map(({ url, proxyRule, active }) => ({ url, proxyRule, active }))).toEqual([
      { url: "https://plain.example.com/", proxyRule: undefined, active: true },
      { url: "https://plain.example.com/two", proxyRule: "r-gone", active: false },
    ]);
    expect(routesOf(engine, "tab-2")).toEqual([["https://plain.example.com/two", "r-gone", null]]);
  });
});

describe("the tab menu item (D12)", () => {
  it("gives each click with its tab and token, and wakes a waiting read", async () => {
    const engine = routed("");
    const waiting = engine.readTabProxyRequests({ waitMs: 20_000 });
    engine.clickTabProxyMenu("tab-1", "token-1");
    expect(await waiting).toEqual({ events: [{ seq: 1, at: expect.any(Number), tab: "tab-1", activationToken: "token-1" }], cursor: 1 });
    engine.clickTabProxyMenu("tab-1");
    expect((await engine.readTabProxyRequests({ since: 1 })).events).toEqual([{ seq: 2, at: expect.any(Number), tab: "tab-1" }]);
  });
});

describe("an engine before the spec (D14)", () => {
  it("ignores the switch and the rules and answers unknown_method", () => {
    const engine = launchedOn("", {
      withoutProxyRoutes: true,
      proxyRoutesPath: "/nonexistent/routes.json",
      restoreTabs: [{ url: "https://plain.example.com/", proxyRule: "r-tab" }],
    });
    const unknown = expect.objectContaining({ code: UNKNOWN_METHOD_CODE });
    expect(() => engine.setProxyRoutes(TABLE)).toThrow(unknown);
    expect(() => engine.setTabProxy({ tab: "tab-1", rule: "r-tab" })).toThrow(unknown);
    expect(() => engine.readTabProxyRequests()).toThrow(unknown);
    expect(engine.newTab({ proxyRule: "r-tab" }).tab).not.toHaveProperty("proxyRule");
    expect(routesOf(engine, "tab-1")).toEqual([["https://plain.example.com/", null, null]]);
  });
});
