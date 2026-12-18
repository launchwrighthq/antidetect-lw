// The engine-backed extension tools of extension-automation spec 2.4 to 2.7 on
// a scripted controller: the params each tool sends, the path rule of
// open_extension_page, the tab binding of the tab-scoped tools, the poll of
// wait_for_extension_surface and the codes an agent reads.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { TabInfo } from "@antidetect/contracts";
import { createToolDispatcher, ToolArgumentError } from "../src/index.ts";
import { resolverFor } from "./fakeController.ts";
import { actionCalls, DEFAULT_TAB, RESOLVE_DEFAULT_TAB, scriptedController, tabInfo, type ScriptedController } from "./scriptedController.ts";

const WALLET = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const OTHER = "aapbdbdomjkkjkaonfhkkikfgjllcleb";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function engineError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function dispatcherOn(controller: ScriptedController) {
  return createToolDispatcher(resolverFor([{ id: "a1", name: "Alpha", controller }]));
}

function surface(id: string, kind: TabInfo["kind"], extensionId: string): TabInfo {
  return tabInfo(id, { kind, extensionId, default: false, url: `chrome-extension://${extensionId}/page.html` });
}

describe("extension surface tools", () => {
  it("click_extension_action sends the extension and window, and returns the popup id", async () => {
    const controller = scriptedController({ runExtensionAction: () => ({ outcome: "popup", tab: "popup-1" }) });
    const result = await dispatcherOn(controller).run("click_extension_action", { extension: WALLET, window: "window-2" });
    expect(result.structuredContent).toEqual({ outcome: "popup", tab: "popup-1" });
    expect(controller.calls).toEqual([{ method: "runExtensionAction", params: { extension: WALLET, window: "window-2" } }]);
  });

  it("open_extension_page sends a relative path and the window flag", async () => {
    const controller = scriptedController({ openExtensionPage: () => ({ tab: "tab-4" }) });
    const dispatcher = dispatcherOn(controller);
    await dispatcher.run("open_extension_page", { extension: WALLET });
    const result = await dispatcher.run("open_extension_page", { extension: WALLET, path: "home.html#onboarding/welcome", window: false });
    expect(result.structuredContent).toEqual({ tab: "tab-4" });
    expect(controller.calls).toEqual([
      { method: "openExtensionPage", params: { extension: WALLET } },
      { method: "openExtensionPage", params: { extension: WALLET, path: "home.html#onboarding/welcome", window: false } },
    ]);
  });

  it("open_extension_page refuses an unsafe path with invalid_extension_path before any engine call", async () => {
    const controller = scriptedController({ openExtensionPage: () => ({ tab: "tab-4" }) });
    const dispatcher = dispatcherOn(controller);
    for (const path of ["/home.html", "a/../b.html", "..", "javascript:alert(1)", "https://a.test/", "a\\b.html"]) {
      const result = await dispatcher.call("open_extension_page", { extension: WALLET, path });
      expect(result.isError, path).toBe(true);
      expect(text(result), path).toMatch(/^invalid_extension_path: /);
    }
    expect(controller.calls).toEqual([]);
  });

  it("open_extension_side_panel returns the panel id", async () => {
    const controller = scriptedController({ openExtensionSidePanel: () => ({ tab: "panel-1" }) });
    const result = await dispatcherOn(controller).run("open_extension_side_panel", { extension: WALLET });
    expect(result.structuredContent).toEqual({ tab: "panel-1" });
    expect(controller.calls).toEqual([{ method: "openExtensionSidePanel", params: { extension: WALLET } }]);
  });

  it("an engine without the method gives engine_without_extension_automation", async () => {
    const controller = scriptedController({
      runExtensionAction: () => {
        throw engineError("unknown_method", "unknown method runExtensionAction");
      },
    });
    const result = await dispatcherOn(controller).call("click_extension_action", { extension: WALLET });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^engine_without_extension_automation: /);
  });

  it("passes the engine codes of the switch and the surface as they are", async () => {
    const controller = scriptedController({
      openExtensionSidePanel: () => {
        throw engineError("extension_automation_off", "turn on Let agents drive extensions in the Automation group");
      },
      runExtensionAction: () => {
        throw engineError("action_disabled", "the action is off for the active tab");
      },
    });
    const dispatcher = dispatcherOn(controller);
    expect(text(await dispatcher.call("open_extension_side_panel", { extension: WALLET }))).toBe(
      "extension_automation_off: turn on Let agents drive extensions in the Automation group",
    );
    await expect(dispatcher.run("click_extension_action", { extension: WALLET })).rejects.toMatchObject({ code: "action_disabled" });
  });
});

describe("extension script, prompt and site access tools", () => {
  it("evaluate_extension_background runs in the worker by default", async () => {
    const answer = { kind: "script" as const, world: "main" as const, ok: true, json: "1.2.3" };
    const controller = scriptedController({ evaluateExtensionBackground: () => answer });
    const dispatcher = dispatcherOn(controller);
    expect((await dispatcher.run("evaluate_extension_background", { extension: WALLET, script: "chrome.runtime.getManifest().version" })).structuredContent).toEqual(answer);
    await dispatcher.run("evaluate_extension_background", { extension: WALLET, script: "document.title", context: "offscreen" });
    expect(controller.calls).toEqual([
      { method: "evaluateExtensionBackground", params: { extension: WALLET, script: "chrome.runtime.getManifest().version", context: "worker" } },
      { method: "evaluateExtensionBackground", params: { extension: WALLET, script: "document.title", context: "offscreen" } },
    ]);
    await expect(dispatcher.run("evaluate_extension_background", { extension: WALLET, script: "1", context: "page" })).rejects.toBeInstanceOf(ToolArgumentError);
  });

  it("read_extension_prompts and answer_extension_prompt pass the prompt id and answer", async () => {
    const prompt = { id: "prompt-1", extensionId: WALLET, kind: "permissions" as const, permissions: ["tabs"], origins: [], since: "2026-12-14T10:00:00Z" };
    const controller = scriptedController({
      readExtensionPrompts: () => ({ prompts: [prompt] }),
      answerExtensionPrompt: ({ accept }) => ({ accepted: accept }),
    });
    const dispatcher = dispatcherOn(controller);
    expect((await dispatcher.run("read_extension_prompts", {})).structuredContent).toEqual({ prompts: [prompt] });
    expect((await dispatcher.run("answer_extension_prompt", { id: "prompt-1", accept: true })).structuredContent).toEqual({ accepted: true });
    await expect(dispatcher.run("answer_extension_prompt", { id: "prompt-1" })).rejects.toThrow("accept must be a boolean");
    expect(controller.calls.map((entry) => entry.method)).toEqual(["readExtensionPrompts", "answerExtensionPrompt"]);
  });

  it("set_extension_site_access needs the url with on_site", async () => {
    const controller = scriptedController({ setExtensionSiteAccess: ({ access }) => ({ access }) });
    const dispatcher = dispatcherOn(controller);
    await dispatcher.run("set_extension_site_access", { extension: WALLET, access: "on_click" });
    await dispatcher.run("set_extension_site_access", { extension: WALLET, access: "on_site", url: "https://a.test/" });
    expect(text(await dispatcher.call("set_extension_site_access", { extension: WALLET, access: "on_site" }))).toBe(
      "invalid_url: access on_site needs the url of the site",
    );
    expect(text(await dispatcher.call("set_extension_site_access", { extension: WALLET, access: "always" }))).toBe(
      "access must be one of on_click, on_site, on_all_sites",
    );
    expect(controller.calls).toEqual([
      { method: "setExtensionSiteAccess", params: { extension: WALLET, access: "on_click" } },
      { method: "setExtensionSiteAccess", params: { extension: WALLET, access: "on_site", url: "https://a.test/" } },
    ]);
  });
});

describe("tab-scoped extension tools", () => {
  it("run_extension_command with no tab acts on the default tab", async () => {
    const controller = scriptedController({ runExtensionCommand: () => ({ ran: true }) });
    await dispatcherOn(controller).run("run_extension_command", { extension: WALLET, command: "_execute_action" });
    expect(controller.calls).toEqual([
      RESOLVE_DEFAULT_TAB,
      { method: "runExtensionCommand", params: { extension: WALLET, command: "_execute_action", tab: DEFAULT_TAB } },
    ]);
  });

  it("the menu tools send the point, the frame and the named surface id", async () => {
    const item = { extensionId: WALLET, id: "save-link", parentId: null, title: "Save link", type: "normal" as const, checked: false, enabled: true };
    const controller = scriptedController({
      listExtensionMenuItems: () => ({ items: [item] }),
      runExtensionMenuItem: () => ({ ran: true }),
    });
    const dispatcher = dispatcherOn(controller);
    expect((await dispatcher.run("list_extension_menu_items", { x: 10, y: 20, tab: "panel-2" })).structuredContent).toEqual({ items: [item] });
    await dispatcher.run("run_extension_menu_item", { x: 10, y: 20, frameId: "f3", extension: WALLET, item: "save-link", tab: "popup-1" });
    expect(controller.calls).toEqual([
      { method: "listExtensionMenuItems", params: { x: 10, y: 20, tab: "panel-2" } },
      { method: "runExtensionMenuItem", params: { x: 10, y: 20, frameId: "f3", extension: WALLET, item: "save-link", tab: "popup-1" } },
    ]);
  });
});

describe("popup and panel ids on the tab tools", () => {
  it("close_tab, snapshot and click take popup-<n> and panel-<n> ids as they are", async () => {
    const controller = scriptedController({
      closeTab: () => ({ ok: true }),
      snapshot: () => ({ url: "chrome-extension://x/popup.html", title: "Wallet", tree: { ref: "e0", role: "document", name: "", children: [] }, elements: [] }),
      click: () => ({ ok: true }),
    });
    const dispatcher = dispatcherOn(controller);
    await dispatcher.run("snapshot", { tab: "popup-3" });
    await dispatcher.run("click", { ref: "e1", tab: "panel-2" });
    await dispatcher.run("close_tab", { tab: "popup-3" });
    expect(controller.calls).toEqual([
      { method: "snapshot", params: { tab: "popup-3" } },
      { method: "click", params: { ref: "e1", humanInput: true, tab: "panel-2" } },
      { method: "closeTab", params: { tab: "popup-3" } },
    ]);
  });

  it("an extension surface id passes the engine code extension_automation_off", async () => {
    const controller = scriptedController({
      closeTab: () => {
        throw engineError("extension_automation_off", "the extension switch of this profile is off");
      },
    });
    expect(text(await dispatcherOn(controller).call("close_tab", { tab: "panel-1" }))).toBe(
      "extension_automation_off: the extension switch of this profile is off",
    );
  });
});

describe("wait_for_extension_surface", () => {
  // Each listTabs read answers the next list; the last list repeats.
  function tabSequence(lists: TabInfo[][]): ScriptedController {
    let read = 0;
    return scriptedController({
      listExtensions: () => ({ extensions: [] }),
      listTabs: () => ({ tabs: lists[Math.min(read++, lists.length - 1)]! }),
    });
  }

  const web = tabInfo(DEFAULT_TAB);

  it("answers the first new surface that matches the filters", async () => {
    const old = surface("popup-1", "extension_popup", WALLET);
    const window = surface("tab-5", "extension_window", WALLET);
    const controller = tabSequence([
      [web, old],
      [web, old, tabInfo("tab-2", { default: false })],
      [web, old, surface("panel-1", "side_panel", OTHER), surface("tab-4", "extension_page", WALLET)],
      [web, old, window],
    ]);
    const result = await dispatcherOn(controller).run("wait_for_extension_surface", { extension: WALLET, kind: "extension_window", timeoutMs: 5000 });
    expect(result.structuredContent).toEqual(window);
    expect(controller.calls[0]).toEqual({ method: "listExtensions", params: {} });
  });

  it("answers any new extension surface with no filter", async () => {
    const panel = surface("panel-1", "side_panel", OTHER);
    const controller = tabSequence([[web], [web, panel]]);
    expect((await dispatcherOn(controller).run("wait_for_extension_surface", {})).structuredContent).toEqual(panel);
  });

  it("fails with timeout after its deadline", async () => {
    const controller = tabSequence([[web]]);
    const started = performance.now();
    const result = await dispatcherOn(controller).call("wait_for_extension_surface", { timeoutMs: 250 });
    expect(text(result)).toBe("timeout: wait_for_extension_surface: timed out after 250ms");
    expect(performance.now() - started).toBeGreaterThanOrEqual(240);
    const reads = controller.calls.filter((entry) => entry.method === "listTabs").length;
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(reads).toBeLessThanOrEqual(5);
  });

  it("refuses with extension_automation_off before it reads a tab", async () => {
    const controller = scriptedController({
      listExtensions: () => {
        throw engineError("extension_automation_off", "the extension switch of this profile is off");
      },
    });
    const result = await dispatcherOn(controller).call("wait_for_extension_surface", {});
    expect(text(result)).toMatch(/^extension_automation_off: /);
    expect(actionCalls(controller)).toEqual([{ method: "listExtensions", params: {} }]);
    expect(controller.calls).toHaveLength(1);
  });

  it("refuses a timeoutMs over 120000", async () => {
    const controller = tabSequence([[web]]);
    expect(text(await dispatcherOn(controller).call("wait_for_extension_surface", { timeoutMs: 120_001 }))).toBe(
      "timeoutMs must be at most 120000; got 120001",
    );
    expect(controller.calls).toEqual([]);
  });

  it("holds no lane, so list_tabs answers while it waits", async () => {
    const controller = tabSequence([[web]]);
    const dispatcher = dispatcherOn(controller);
    const waiting = dispatcher.call("wait_for_extension_surface", { timeoutMs: 400 });
    const started = performance.now();
    await dispatcher.run("list_tabs", {});
    expect(performance.now() - started).toBeLessThan(200);
    expect(text(await waiting)).toMatch(/^timeout: /);
  });
});

describe("extension tools during a sync", () => {
  it("refuses the extension input tools with sync_active", async () => {
    const controller = scriptedController({});
    const dispatcher = createToolDispatcher(resolverFor([{ id: "a1", name: "Alpha", controller }]), {
      inputGuard: () => ({ leaderName: "Leader" }),
    });
    for (const [name, args] of [
      ["click_extension_action", { extension: WALLET }],
      ["run_extension_menu_item", { x: 1, y: 2, extension: WALLET, item: "i" }],
    ] as const) {
      expect(text(await dispatcher.call(name, args)), name).toMatch(/^sync_active: /);
    }
    expect(actionCalls(controller)).toEqual([]);
  });
});
