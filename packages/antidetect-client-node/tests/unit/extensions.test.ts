// The extension members against the stub daemon and on FakeSession (extension-automation spec 2.3
// to 2.8, 2.12, 2.13).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as client from "../../src/index.ts";
import { ERROR_CLASSES } from "../../src/errors.ts";
import { FakeSession } from "../../src/testing.ts";
import type { ExtensionEntry, TabInfo } from "../../src/types/results.ts";
import { StubDaemon } from "./stub_daemon.ts";

const { Client, EvaluateError, ExtensionAutomationOff, ExtensionError, ExtensionNotInLibrary, InvalidExtensionPath, ItemDisabled, NoPrompt, TimeoutError, UnknownCommand } =
  client;

const EXT = "a".repeat(32);
const PAGE: TabInfo = { id: "t1", url: "about:blank", title: "", windowId: "w1", active: true, default: true, kind: "tab" };
const POPUP: TabInfo = {
  id: "popup-1",
  url: `chrome-extension://${EXT}/popup.html`,
  title: "Wallet",
  windowId: "w1",
  active: true,
  default: false,
  kind: "extension_popup",
  extensionId: EXT,
};
const PANEL: TabInfo = { ...POPUP, id: "panel-1", kind: "side_panel" };
const ENTRY: ExtensionEntry = {
  id: EXT,
  name: "Wallet",
  version: "1.0.0",
  manifestVersion: 3,
  action: { title: "Wallet", popup: true },
  sidePanel: true,
  worker: true,
  optionsPage: true,
  commands: [],
  siteAccess: "on_click",
  loaded: true,
  inLaunchSet: true,
  source: "profile",
};
// The 24 codes of EXTENSION_AUTOMATION_ERROR_CODES in contracts/src/extensionAutomation.ts.
const SPEC_CODES = [
  "extension_automation_off",
  "engine_without_extension_automation",
  "extension_not_loaded",
  "extension_not_in_library",
  "no_action",
  "action_disabled",
  "no_toolbar_window",
  "popup_failed",
  "no_options_page",
  "invalid_extension_path",
  "no_side_panel",
  "no_worker",
  "worker_start_timeout",
  "no_offscreen_document",
  "no_prompt",
  "no_host_permissions",
  "invalid_url",
  "unknown_command",
  "no_menu",
  "unknown_menu_item",
  "item_disabled",
  "live_load_failed",
  "unload_failed",
  "invalid_automation_extensions",
];
const ANSWERS: Record<string, unknown> = {
  list_extensions: { extensions: [ENTRY] },
  install_extension: { entry: ENTRY, permissions: ["storage"] },
  set_extension_enabled: ENTRY,
  remove_extension_data: { removesAt: "next_launch" },
  click_extension_action: { outcome: "popup", tab: "popup-1" },
  open_extension_page: { tab: "popup-1" },
  open_extension_side_panel: { tab: "panel-1" },
  wait_for_extension_surface: PANEL,
  evaluate_extension_background: { ok: true, json: EXT },
  read_extension_prompts: { prompts: [] },
  answer_extension_prompt: { accepted: true },
  set_extension_site_access: { access: "on_site" },
  run_extension_command: { ran: true },
  list_extension_menu_items: { items: [] },
  run_extension_menu_item: { ran: true },
};
const TAB_TOOLS = ["list_extension_menu_items", "run_extension_command", "run_extension_menu_item"];
const TOOL_PREFIX = "/api/profiles/p1/tools/";

let stub: StubDaemon;

beforeEach(async () => {
  stub = await StubDaemon.start();
});

afterEach(async () => {
  await stub.close();
});

async function openSession(): Promise<client.Session> {
  stub.running("p1");
  stub.tool("p1", "list_tabs", { body: { tabs: [PAGE, POPUP, PANEL] } });
  for (const [tool, body] of Object.entries(ANSWERS)) stub.tool("p1", tool, { body });
  const session = await new Client({ baseUrl: stub.url }).open("p1");
  stub.requests.length = 0;
  return session;
}

/** The tool calls since the session opened, without list_tabs. */
function toolCalls(): Array<[string, Record<string, unknown>]> {
  return stub.requests
    .filter((request) => request.method === "POST" && request.url.startsWith(TOOL_PREFIX) && !request.url.endsWith("/list_tabs"))
    .map((request) => [request.url.slice(TOOL_PREFIX.length), JSON.parse(request.body.toString()) as Record<string, unknown>]);
}

describe("extension members against the stub daemon", () => {
  it("send each tool with the spec arguments", async () => {
    const session = await openSession();
    expect(await session.extensions()).toEqual([ENTRY]);
    expect((await session.installExtension("/srv/wallet")).permissions).toEqual(["storage"]);
    expect((await session.setExtensionEnabled(EXT, false)).id).toBe(EXT);
    expect(await session.removeExtensionData(EXT)).toBe("next_launch");
    await session.clickExtensionAction(EXT, { window: "w1" });
    await session.openExtensionPage(EXT, { path: "home.html", window: false });
    await session.openExtensionSidePanel(EXT);
    await session.waitForExtensionSurface({ extension: EXT, kind: "side_panel", timeoutMs: 500 });
    expect(await session.evaluateExtensionBackground(EXT, "chrome.runtime.id")).toBe(EXT);
    expect(await session.readExtensionPrompts()).toEqual([]);
    expect(await session.answerExtensionPrompt("prompt-1", true)).toBe(true);
    expect(await session.setExtensionSiteAccess(EXT, "on_site", { url: "https://x.test/" })).toBe("on_site");
    await session.runExtensionCommand(EXT, "_execute_action");
    expect(await session.extensionMenuItems(10, 20, { frame: "f2" })).toEqual([]);
    await session.runExtensionMenuItem(10, 20, EXT, "save");
    expect(toolCalls()).toEqual([
      ["list_extensions", {}],
      ["install_extension", { source: "/srv/wallet" }],
      ["set_extension_enabled", { extension: EXT, enabled: false }],
      ["remove_extension_data", { extension: EXT }],
      ["click_extension_action", { extension: EXT, window: "w1" }],
      ["open_extension_page", { extension: EXT, path: "home.html", window: false }],
      ["open_extension_side_panel", { extension: EXT }],
      ["wait_for_extension_surface", { extension: EXT, kind: "side_panel", timeoutMs: 500 }],
      ["evaluate_extension_background", { extension: EXT, script: "chrome.runtime.id", context: "worker" }],
      ["read_extension_prompts", {}],
      ["answer_extension_prompt", { id: "prompt-1", accept: true }],
      ["set_extension_site_access", { extension: EXT, access: "on_site", url: "https://x.test/" }],
      ["run_extension_command", { extension: EXT, command: "_execute_action", tab: "t1" }],
      ["list_extension_menu_items", { x: 10, y: 20, frameId: "f2", tab: "t1" }],
      ["run_extension_menu_item", { x: 10, y: 20, extension: EXT, item: "save", tab: "t1" }],
    ]);
    expect(toolCalls().flatMap(([tool, body]) => ("tab" in body ? [tool] : [])).sort()).toEqual(TAB_TOOLS);
  });

  it("send the id of a Tab on the tab-scoped tools", async () => {
    const session = await openSession();
    const panel = await session.tab("panel-1");
    await panel.runExtensionCommand(EXT, "open");
    await panel.extensionMenuItems(1, 2);
    await panel.runExtensionMenuItem(1, 2, EXT, "save");
    expect(toolCalls().map(([, body]) => body.tab)).toEqual(["panel-1", "panel-1", "panel-1"]);
  });

  it("give surfaces as tabs with their kind and extension", async () => {
    const session = await openSession();
    const popup = await session.clickExtensionAction(EXT);
    expect([popup?.id, popup?.kind, popup?.extensionId, popup?.default]).toEqual(["popup-1", "extension_popup", EXT, false]);
    const panel = await session.waitForExtensionSurface();
    expect([panel.id, panel.kind, panel.extensionId]).toEqual(["panel-1", "side_panel", EXT]);
    const page = await session.tab("t1");
    expect([page.kind, page.extensionId]).toEqual(["tab", null]);
  });

  it("return null for a click without a popup", async () => {
    const session = await openSession();
    stub.tool("p1", "click_extension_action", { body: { outcome: "clicked" } });
    stub.tool("p1", "click_extension_action", { body: { outcome: "clicked" } });
    await session.clickExtensionAction(EXT);
    expect(await session.clickExtensionAction(EXT)).toBeNull();
  });

  it("read a tab info without kind as a tab", () => {
    const { kind: _kind, ...old } = PAGE;
    expect(new client.Tab({ profileId: "p1" } as never, old).kind).toBe("tab");
  });

  it("throw EvaluateError for a background script that threw", async () => {
    const session = await openSession();
    stub.tool("p1", "evaluate_extension_background", { body: { ok: false, error: "boom" } });
    await session.evaluateExtensionBackground(EXT, "1");
    await expect(session.evaluateExtensionBackground(EXT, "throw 1", { context: "offscreen" })).rejects.toBeInstanceOf(EvaluateError);
  });

  it.each(SPEC_CODES)("throw the extension error of %s", async (code) => {
    const session = await openSession();
    stub.tool("p1", "list_extensions", { status: 422, body: { code, message: "refused" } });
    await session.extensions();
    const error = (await session.extensions().catch((reason: unknown) => reason)) as client.AntidetectError;
    expect(error).toBeInstanceOf(ExtensionError);
    expect(error.constructor).toBe(ERROR_CLASSES[code]);
    expect(error.code).toBe(code);
    expect((client as Record<string, unknown>)[error.constructor.name]).toBe(error.constructor);
  });
});

function fakeWithWallet(script: Parameters<FakeSession["addExtension"]>[2] = {}): FakeSession {
  const fake = new FakeSession();
  fake.extensionAutomation = true;
  fake.addExtension(EXT, "Wallet", { sidePanel: true, optionsPage: true, ...script });
  return fake;
}

describe("FakeSession extensions", () => {
  it("start with the switch off and hide every surface while it is off", async () => {
    const fake = fakeWithWallet();
    const popup = await fake.clickExtensionAction(EXT);
    fake.extensionAutomation = false;
    expect((await fake.tabs()).map((tab) => tab.id)).toEqual([fake.tabId]);
    await expect(fake.extensions()).rejects.toMatchObject({ code: "extension_automation_off" });
    await expect(fake.extensions()).rejects.toBeInstanceOf(ExtensionAutomationOff);
    expect(new FakeSession().extensionAutomation).toBe(false);
    fake.extensionAutomation = true;
    expect((await fake.tabs()).map((tab) => tab.id)).toContain(popup!.id);
  });

  it("open, drive and close surfaces", async () => {
    const fake = fakeWithWallet();
    const popup = (await fake.clickExtensionAction(EXT))!;
    const panel = await fake.openExtensionSidePanel(EXT);
    const options = await fake.openExtensionPage(EXT);
    expect([popup, panel, options].map((tab) => [tab.id, tab.kind])).toEqual([
      ["popup-1", "extension_popup"],
      ["panel-1", "side_panel"],
      ["tab-2", "extension_page"],
    ]);
    expect(await options.url()).toBe(`chrome-extension://${EXT}/options.html`);
    expect((await fake.tabs()).filter((tab) => tab.default).map((tab) => tab.id)).toEqual([fake.tabId]);
    await popup.clickAt(5, 5);
    expect(fake.calls.at(-1)).toEqual(["click_at", { x: 5, y: 5, button: "left", tab: "popup-1" }]);
    await popup.close();
    expect((await fake.tabs()).map((tab) => tab.id)).not.toContain("popup-1");
  });

  it("refuse an unsafe path and an extension outside the library", async () => {
    const fake = fakeWithWallet();
    for (const path of ["/abs.html", "../up.html", "javascript:x", "a\\b.html"]) {
      await expect(fake.openExtensionPage(EXT, { path })).rejects.toBeInstanceOf(InvalidExtensionPath);
    }
    await expect(fake.setExtensionEnabled("b".repeat(32), true)).rejects.toBeInstanceOf(ExtensionNotInLibrary);
  });

  it("close the surfaces of an extension that turns off", async () => {
    const fake = fakeWithWallet();
    await fake.clickExtensionAction(EXT);
    await fake.openExtensionPage(EXT, { path: "home.html" });
    const entry = await fake.setExtensionEnabled(EXT, false);
    expect([entry.loaded, entry.inLaunchSet]).toEqual([false, false]);
    expect((await fake.tabs()).map((tab) => tab.kind)).toEqual(["tab"]);
  });

  it("install a scripted extension", async () => {
    const fake = new FakeSession();
    fake.extensionAutomation = true;
    fake.addExtension(EXT, "Wallet", { loaded: false, permissions: ["storage"] });
    const result = await fake.installExtension(EXT);
    expect([result.entry.loaded, result.permissions]).toEqual([true, ["storage"]]);
  });

  it("open the queued surface on a wait, or time out", async () => {
    const fake = fakeWithWallet();
    fake.queueExtensionSurface(EXT, "extension_window", `chrome-extension://${EXT}/confirm.html`);
    await expect(fake.waitForExtensionSurface({ kind: "side_panel" })).rejects.toBeInstanceOf(TimeoutError);
    const window = await fake.waitForExtensionSurface({ extension: EXT });
    expect([window.kind, window.extensionId, window.default]).toEqual(["extension_window", EXT, false]);
    expect(window.windowId).not.toBe((await fake.tab(fake.tabId)).windowId);
  });

  it("answer prompts and run commands and menu items", async () => {
    const fake = fakeWithWallet({ commands: [{ name: "open", description: "", shortcut: "" }] });
    const prompt = fake.addExtensionPrompt(EXT, ["clipboardRead"]);
    expect((await fake.readExtensionPrompts()).map((found) => found.id)).toEqual([prompt]);
    expect(await fake.answerExtensionPrompt(prompt, false)).toBe(false);
    await expect(fake.answerExtensionPrompt(prompt, true)).rejects.toBeInstanceOf(NoPrompt);
    await fake.runExtensionCommand(EXT, "open");
    await expect(fake.runExtensionCommand(EXT, "missing")).rejects.toBeInstanceOf(UnknownCommand);
    fake.addExtensionMenuItem(EXT, "save", "Save link", { enabled: false });
    expect((await fake.extensionMenuItems(1, 2)).map((item) => item.id)).toEqual(["save"]);
    await expect(fake.runExtensionMenuItem(1, 2, EXT, "save")).rejects.toBeInstanceOf(ItemDisabled);
  });

  it("need an answer for a background script", async () => {
    const fake = fakeWithWallet();
    await expect(fake.evaluateExtensionBackground(EXT, "1")).rejects.toThrow("evaluate_extension_background");
    fake.answer("evaluate_extension_background", { ok: true, json: 7 });
    expect(await fake.evaluateExtensionBackground(EXT, "1")).toBe(7);
  });
});
