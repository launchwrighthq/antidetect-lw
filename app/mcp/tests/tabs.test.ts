// The MCP tab rules of agent-control spec 2.13 on a scripted controller: the
// lane per profile and tab, the tab in the params of tab-scoped methods only,
// and the codes of no_such_tab and last_tab in the isError text. A call with no
// tab resolves the default tab once from listTabs and runs on that tab's lane.

import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { TabInfo } from "@antidetect/contracts";
import { createToolDispatcher } from "../src/index.ts";
import { resolverFor } from "./fakeController.ts";
import {
  DEFAULT_TAB,
  RESOLVE_DEFAULT_TAB,
  scriptedController,
  tabInfo,
  type ScriptedController,
} from "./scriptedController.ts";

const STEP_MS = 40;

interface Span {
  label: string;
  start: number;
  end: number;
}

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function engineError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// navigate takes STEP_MS and records when it ran, labelled by its url.
function timedNavigator(spans: Span[]): ScriptedController {
  return scriptedController({
    navigate: async ({ url }) => {
      const start = performance.now();
      await delay(STEP_MS);
      spans.push({ label: url, start, end: performance.now() });
      return { url };
    },
  });
}

function spanOf(spans: Span[], label: string): Span {
  const span = spans.find((entry) => entry.label === label);
  if (!span) throw new Error(`no span ${label}`);
  return span;
}

function overlap(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

function dispatcherOn(controller: ScriptedController) {
  return createToolDispatcher(resolverFor([{ id: "a1", name: "Alpha", controller }]));
}

describe("MCP tab lanes", () => {
  it("runs calls to two tabs of one profile at the same time", async () => {
    const spans: Span[] = [];
    const dispatcher = dispatcherOn(timedNavigator(spans));
    await Promise.all([
      dispatcher.call("navigate", { url: "https://a.test/", tab: "t1" }),
      dispatcher.call("navigate", { url: "https://b.test/", tab: "t2" }),
    ]);
    expect(overlap(spanOf(spans, "https://a.test/"), spanOf(spans, "https://b.test/"))).toBe(true);
  });

  it("runs calls to one tab in order", async () => {
    const spans: Span[] = [];
    const dispatcher = dispatcherOn(timedNavigator(spans));
    await Promise.all(
      ["1", "2", "3"].map((n) => dispatcher.call("navigate", { url: `https://${n}.test/`, tab: "t1" })),
    );
    expect(spans.map((span) => span.label)).toEqual(["https://1.test/", "https://2.test/", "https://3.test/"]);
    expect(spans[1]!.start).toBeGreaterThanOrEqual(spans[0]!.end);
    expect(spans[2]!.start).toBeGreaterThanOrEqual(spans[1]!.end);
  });

  it("runs calls with no tab in order on the default tab's lane", async () => {
    const spans: Span[] = [];
    const dispatcher = dispatcherOn(timedNavigator(spans));
    await Promise.all([
      dispatcher.call("navigate", { url: "https://1.test/" }),
      dispatcher.call("navigate", { url: "https://2.test/" }),
    ]);
    expect(overlap(spanOf(spans, "https://1.test/"), spanOf(spans, "https://2.test/"))).toBe(false);
  });

  it("runs a call with no tab and a call that names the default tab in order", async () => {
    const spans: Span[] = [];
    const dispatcher = dispatcherOn(timedNavigator(spans));
    await Promise.all([
      dispatcher.call("navigate", { url: "https://none.test/" }),
      dispatcher.call("navigate", { url: "https://named.test/", tab: DEFAULT_TAB }),
    ]);
    expect(overlap(spanOf(spans, "https://none.test/"), spanOf(spans, "https://named.test/"))).toBe(false);
  });

  it("runs a call with no tab and a call that names another tab at the same time", async () => {
    const spans: Span[] = [];
    const dispatcher = dispatcherOn(timedNavigator(spans));
    await Promise.all([
      dispatcher.call("navigate", { url: "https://none.test/" }),
      dispatcher.call("navigate", { url: "https://other.test/", tab: "t2" }),
    ]);
    expect(overlap(spanOf(spans, "https://none.test/"), spanOf(spans, "https://other.test/"))).toBe(true);
  });

  it("keeps one tab id of two profiles on two lanes", async () => {
    const spans: Span[] = [];
    const dispatcher = createToolDispatcher(
      resolverFor([
        { id: "a1", name: "Alpha", controller: timedNavigator(spans) },
        { id: "b2", name: "Beta", controller: timedNavigator(spans) },
      ]),
    );
    await Promise.all([
      dispatcher.call("navigate", { url: "https://a.test/", profile: "a1", tab: "t1" }),
      dispatcher.call("navigate", { url: "https://b.test/", profile: "b2", tab: "t1" }),
    ]);
    expect(overlap(spanOf(spans, "https://a.test/"), spanOf(spans, "https://b.test/"))).toBe(true);
  });

  it("runs list_tabs while a tab is busy", async () => {
    const log: string[] = [];
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const controller = scriptedController({
      navigate: async ({ url }) => {
        await held;
        log.push("navigate");
        return { url };
      },
      listTabs: () => {
        log.push("listTabs");
        return { tabs: [] };
      },
    });
    const dispatcher = dispatcherOn(controller);
    const busy = dispatcher.call("navigate", { url: "https://slow.test/", tab: "t1" });
    await dispatcher.call("list_tabs", {});
    expect(log).toEqual(["listTabs"]);
    release();
    await busy;
  });
});

describe("MCP tab routing", () => {
  it("puts the tab into every engine call of a tab-scoped tool", async () => {
    const controller = scriptedController({
      snapshot: () => ({ url: "u", title: "t", tree: { role: "root", name: "", children: [] }, elements: [] }) as never,
      click: () => ({ ok: true }),
      readNetwork: () => ({ requests: [] }),
      pointAt: () => ({ ok: true }),
    });
    const dispatcher = dispatcherOn(controller);
    await dispatcher.run("click", { ref: "e3", tab: "t7" });
    await dispatcher.run("wait_for", { networkIdle: true, tab: "t7" });
    await dispatcher.run("click_at", { x: 10, y: 20, tab: "t7" });
    expect(controller.calls).toEqual([
      { method: "click", params: { ref: "e3", humanInput: true, tab: "t7" } },
      { method: "snapshot", params: { tab: "t7" } },
      { method: "readNetwork", params: { tab: "t7" } },
      { method: "pointAt", params: { kind: "click", x: 10, y: 20, button: "left", tab: "t7" } },
    ]);
  });

  it("resolves the default tab once for a call with no tab and sends every engine call to it", async () => {
    const controller = scriptedController({
      listTabs: () => ({ tabs: [tabInfo("t1", { default: false }), tabInfo("t2", { windowId: "window-2" })] }),
      click: () => ({ ok: true }),
    });
    await dispatcherOn(controller).run("double_click", { ref: "e3" });
    expect(controller.calls).toEqual([
      RESOLVE_DEFAULT_TAB,
      { method: "click", params: { ref: "e3", humanInput: true, tab: "t2" } },
      { method: "click", params: { ref: "e3", humanInput: true, tab: "t2" } },
    ]);
  });

  it("returns the listTabs error of a call with no tab and sends nothing else", async () => {
    const controller = scriptedController({
      listTabs: () => {
        throw engineError("not_launched", "launch first");
      },
    });
    const result = await dispatcherOn(controller).call("snapshot", {});
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("not_launched: launch first");
    expect(controller.calls).toEqual([RESOLVE_DEFAULT_TAB]);
  });

  it("fails a call with no tab when listTabs names no default tab", async () => {
    const controller = scriptedController({ listTabs: () => ({ tabs: [tabInfo("t1", { default: false })] }) });
    const result = await dispatcherOn(controller).call("snapshot", {});
    expect(text(result)).toBe(
      "no_such_tab: no tab is the default among 1 tabs: the active tab of each window shows an extension page. " +
        "Name a tab from list_tabs, or close the extension page with close_tab.",
    );
    expect(controller.calls).toEqual([RESOLVE_DEFAULT_TAB]);
  });

  it("keeps every step of set_input_files on the tab it resolved while new_tab moves the default", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "antidetect-tabs-")));
    const photo = join(dir, "photo.png");
    await writeFile(photo, "png");
    const tabs: TabInfo[] = [tabInfo("t1")];
    let armStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => (armStarted = resolve));
    let releaseArm: () => void = () => {};
    const armHeld = new Promise<void>((resolve) => (releaseArm = resolve));
    const controller = scriptedController({
      listTabs: () => ({ tabs: tabs.map((tab) => ({ ...tab })) }),
      newTab: () => {
        for (const tab of tabs) tab.default = false;
        const tab = tabInfo("t2", { windowId: "window-2" });
        tabs.push(tab);
        return { tab };
      },
      armFileChooser: async () => {
        armStarted();
        await armHeld;
        return { ok: true };
      },
      click: () => ({ ok: true }),
      fileChooserOutcome: () => ({ state: "consumed", files: [{ name: "photo.png", size: 3 }] }),
      snapshot: () => ({ url: "u", title: "t", tree: { role: "root", name: "", children: [] }, elements: [] }) as never,
    });
    const dispatcher = dispatcherOn(controller);
    try {
      const upload = dispatcher.call("set_input_files", { ref: "e5", paths: [photo] });
      await started;
      await dispatcher.call("new_tab", {});
      releaseArm();
      expect((await upload).isError).toBeFalsy();
      await dispatcher.run("snapshot", {});
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const tabOf = (method: string): (string | undefined)[] =>
      controller.calls.filter((entry) => entry.method === method).map((entry) => (entry.params as { tab?: string }).tab);
    expect(controller.calls.map((entry) => entry.method)).toEqual([
      "listTabs",
      "armFileChooser",
      "newTab",
      "click",
      "fileChooserOutcome",
      "listTabs",
      "snapshot",
    ]);
    expect([...tabOf("armFileChooser"), ...tabOf("click"), ...tabOf("fileChooserOutcome")]).toEqual(["t1", "t1", "t1"]);
    expect(tabOf("snapshot")).toEqual(["t2"]);
  });

  it("calls listTabs, newTab and closeTab with their own params", async () => {
    const tab = tabInfo("t2", { url: "https://n.test/", title: "", windowId: "w2" });
    const controller = scriptedController({
      listTabs: () => ({ tabs: [tab] }),
      newTab: () => ({ tab }),
      closeTab: () => ({ ok: true }),
    });
    const dispatcher = dispatcherOn(controller);
    expect((await dispatcher.run("list_tabs", {})).structuredContent).toEqual({ tabs: [tab] });
    expect((await dispatcher.run("new_tab", { url: "https://n.test/", window: false })).structuredContent).toEqual({ tab });
    await dispatcher.run("new_tab", {});
    expect((await dispatcher.run("close_tab", { tab: "t2" })).structuredContent).toEqual({ ok: true });
    expect(controller.calls).toEqual([
      { method: "listTabs", params: {} },
      { method: "newTab", params: { url: "https://n.test/", window: false } },
      { method: "newTab", params: {} },
      { method: "closeTab", params: { tab: "t2" } },
    ]);
  });

  it("calls pinTab for pin_tab and unpin_tab and moveTab for move_tab, and answers { tab }", async () => {
    const tab = tabInfo("t2", { windowId: "w2", pinned: true, index: 0 });
    const controller = scriptedController({ pinTab: () => ({ tab }), moveTab: () => ({ tab }) });
    const dispatcher = dispatcherOn(controller);
    expect((await dispatcher.run("pin_tab", { tab: "t2" })).structuredContent).toEqual({ tab });
    expect((await dispatcher.run("unpin_tab", { tab: "t2" })).structuredContent).toEqual({ tab });
    expect((await dispatcher.run("move_tab", { tab: "t2", index: 3 })).structuredContent).toEqual({ tab });
    await dispatcher.run("move_tab", { tab: "t2", window: "w1" });
    await dispatcher.run("move_tab", { tab: "t2", index: 0, window: "new" });
    expect(controller.calls).toEqual([
      { method: "pinTab", params: { tab: "t2", pinned: true } },
      { method: "pinTab", params: { tab: "t2", pinned: false } },
      { method: "moveTab", params: { tab: "t2", index: 3 } },
      { method: "moveTab", params: { tab: "t2", window: "w1" } },
      { method: "moveTab", params: { tab: "t2", index: 0, window: "new" } },
    ]);
  });

  it("refuses move_tab with neither index nor window, or a bad index, with invalid_argument before the engine", async () => {
    const controller = scriptedController({});
    const dispatcher = dispatcherOn(controller);
    expect(text(await dispatcher.call("move_tab", { tab: "t2" }))).toBe("invalid_argument: move_tab needs index, window or both");
    expect(text(await dispatcher.call("move_tab", { tab: "t2", index: -1 }))).toBe("invalid_argument: index must be an integer of 0 or more");
    expect(text(await dispatcher.call("move_tab", { tab: "t2", index: 1.5 }))).toBe("invalid_argument: index must be an integer of 0 or more");
    expect(text(await dispatcher.call("move_tab", { tab: "t2", window: 2 }))).toBe("invalid_argument: window must be a string");
    expect(text(await dispatcher.call("pin_tab", {}))).toBe("tab must be a string");
    expect(controller.calls).toEqual([]);
  });

  it("keeps the codes of not_normal_window and no_such_window in the isError text", async () => {
    const controller = scriptedController({
      pinTab: () => {
        throw engineError("not_normal_window", "popup-1 is not a tab of a normal browser window");
      },
      moveTab: () => {
        throw engineError("no_such_window", "no open window w9");
      },
    });
    const dispatcher = dispatcherOn(controller);
    expect(text(await dispatcher.call("pin_tab", { tab: "popup-1" }))).toBe("not_normal_window: popup-1 is not a tab of a normal browser window");
    expect(text(await dispatcher.call("move_tab", { tab: "t1", window: "w9" }))).toBe("no_such_window: no open window w9");
  });

  it("runs move_tab on the lane of its tab, after a slow call on that tab (D11)", async () => {
    const log: string[] = [];
    const controller = scriptedController({
      navigate: async ({ url }) => {
        log.push(`navigate start ${url}`);
        await delay(STEP_MS);
        log.push(`navigate end ${url}`);
        return { url };
      },
      moveTab: ({ tab }) => {
        log.push(`move ${tab}`);
        return { tab: tabInfo(tab) };
      },
    });
    const dispatcher = dispatcherOn(controller);
    await Promise.all([
      dispatcher.call("navigate", { url: "https://slow.test/", tab: "t1" }),
      dispatcher.call("move_tab", { tab: "t1", index: 0 }),
      dispatcher.call("move_tab", { tab: "t2", index: 0 }),
    ]);
    expect(log).toEqual(["navigate start https://slow.test/", "move t2", "navigate end https://slow.test/", "move t1"]);
  });

  it("refuses a tab that is not a string before the engine", async () => {
    const controller = scriptedController({});
    const dispatcher = dispatcherOn(controller);
    expect(text(await dispatcher.call("snapshot", { tab: 3 }))).toBe("tab must be a string");
    expect(text(await dispatcher.call("close_tab", {}))).toBe("tab must be a string");
    expect(text(await dispatcher.call("new_tab", { window: "yes" }))).toBe("window must be a boolean");
    expect(controller.calls).toEqual([]);
  });

  it("keeps the codes of no_such_tab and last_tab in the isError text", async () => {
    const controller = scriptedController({
      snapshot: () => {
        throw engineError("no_such_tab", "no open tab t9");
      },
      closeTab: () => {
        throw engineError("last_tab", "t1 is the only open tab");
      },
    });
    const dispatcher = dispatcherOn(controller);
    const missing = await dispatcher.call("snapshot", { tab: "t9" });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toBe("no_such_tab: no open tab t9");
    const last = await dispatcher.call("close_tab", { tab: "t1" });
    expect(last.isError).toBe(true);
    expect(text(last)).toBe("last_tab: t1 is the only open tab");
  });
});
