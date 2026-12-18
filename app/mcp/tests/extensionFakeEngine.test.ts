// The 15 extension tools of extension-automation spec 2.4 to 2.8 against the
// reference fake engine over its socket, with the probe extension loaded (R1).
// The lifecycle port is a test port over the same engine socket: the core port
// over the library has its own tests in app/core.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type net from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { EXTENSION_TOOL_NAMES, type ExtensionEntry, type TabInfo } from "@antidetect/contracts";
import {
  connectEngineClient,
  createEngineServer,
  FAKE_MENU_ITEM_ID,
  FakeEngine,
  fakeExtensionPermissionRequest,
  fakeOpenExtensionWindow,
  makeHandlers,
  PROBE_EXTENSION_ID,
  sampleDesktopConfig,
  writeProbeExtension,
  type EngineClient,
  type ProbeExtension,
} from "@antidetect/fake-engine";
import { createToolDispatcher, type EngineController, type ExtensionLifecyclePort, type ToolDispatcher } from "../src/index.ts";
import { singleResolver } from "./fakeController.ts";

let dir: string;
let socketPath: string;
let probe: ProbeExtension;
let engineServer: net.Server;
let engineClient: EngineClient;
let dispatcher: ToolDispatcher;

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

async function tool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  return (await dispatcher.run(name, args)).structuredContent;
}

async function tabs(): Promise<TabInfo[]> {
  return (await engineClient.call("listTabs", {})).tabs;
}

// The port of the core, reduced to the engine calls: the probe is the launch set.
function enginePort(client: EngineClient): ExtensionLifecyclePort {
  async function entryOf(id: string): Promise<ExtensionEntry> {
    const held = (await client.call("listExtensions", {})).extensions.find((extension) => extension.id === id);
    if (!held) throw new Error(`the engine holds no ${id}`);
    return { ...held, loaded: true, inLaunchSet: true, source: "profile" };
  }
  return {
    async list() {
      const { extensions } = await client.call("listExtensions", {});
      return extensions.map((extension) => ({ ...extension, loaded: true, inLaunchSet: true, source: "profile" }));
    },
    async install(_profileId, source) {
      const { loaded } = await client.call("loadExtensions", { folders: [source] });
      const manifest = JSON.parse(await readFile(join(source, "manifest.json"), "utf8")) as { permissions: string[] };
      return { entry: await entryOf(loaded[0]!.id), permissions: manifest.permissions };
    },
    // The core unloads whatever the switch is (D15), so "off" reads the entry first.
    async setEnabled(_profileId, extensionId, enabled) {
      if (enabled) {
        await client.call("loadExtensions", { folders: [probe.folder] });
        return entryOf(extensionId);
      }
      const entry = await entryOf(extensionId);
      const { unloaded } = await client.call("unloadExtensions", { ids: [extensionId] });
      return { ...entry, loaded: !unloaded.includes(extensionId) };
    },
    async removeData() {
      return { removesAt: "next_launch" };
    },
  };
}

async function setSwitch(enabled: boolean): Promise<void> {
  await engineClient.call("setExtensionAutomation", { enabled });
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-mcp-ext-"));
  socketPath = join(dir, "engine.sock");
  probe = writeProbeExtension(join(dir, "probe"));
  engineServer = await createEngineServer(makeHandlers(new FakeEngine({ loadExtensions: [probe.folder] })), socketPath);
  engineClient = await connectEngineClient(socketPath);
  const controller: EngineController = {
    call: engineClient.call.bind(engineClient),
    pointAt: () => Promise.reject(new Error("the engine socket alone plans no pointer path")),
    keyboard: () => Promise.reject(new Error("the engine socket alone plans no key timing")),
  };
  await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: join(dir, "profile") });
  await controller.call("navigate", { url: "https://example.com/page" });
  dispatcher = createToolDispatcher(singleResolver(controller), { extensionLifecycle: enginePort(engineClient) });
});

afterEach(async () => {
  await engineClient.close();
  await new Promise<void>((resolve) => engineServer.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});

describe("the extension tools on the fake engine", () => {
  it("covers each extension tool of the contract", () => {
    expect(EXTENSION_TOOL_NAMES).toHaveLength(15);
    for (const name of EXTENSION_TOOL_NAMES) expect(dispatcher.has(name), name).toBe(true);
  });

  it("refuses each engine tool with extension_automation_off while the switch is off", async () => {
    const calls: [string, Record<string, unknown>][] = [
      ["click_extension_action", { extension: probe.id }],
      ["open_extension_page", { extension: probe.id }],
      ["open_extension_side_panel", { extension: probe.id }],
      ["wait_for_extension_surface", { timeoutMs: 200 }],
      ["evaluate_extension_background", { extension: probe.id, script: "1" }],
      ["read_extension_prompts", {}],
      ["answer_extension_prompt", { id: "prompt-1", accept: true }],
      ["set_extension_site_access", { extension: probe.id, access: "on_click" }],
      ["run_extension_command", { extension: probe.id, command: "probe-command" }],
      ["list_extension_menu_items", { x: 10, y: 10 }],
      ["run_extension_menu_item", { x: 10, y: 10, extension: probe.id, item: FAKE_MENU_ITEM_ID }],
    ];
    for (const [name, args] of calls) expect([name, text(await dispatcher.call(name, args))]).toEqual([name, expect.stringMatching(/^extension_automation_off: /)]);
  });

  it("opens the popup, the options page and the side panel, and drives the popup with page tools", async () => {
    await setSwitch(true);
    expect(probe.id).toBe(PROBE_EXTENSION_ID);
    expect(await tool("click_extension_action", { extension: probe.id })).toEqual({ outcome: "popup", tab: "popup-1" });
    const page = (await tool("open_extension_page", { extension: probe.id, window: false })) as { tab: string };
    expect(await tool("open_extension_side_panel", { extension: probe.id })).toEqual({ tab: "panel-2" });
    const listed = (await tabs()).map((tab) => [tab.id, tab.kind, tab.extensionId ?? null]);
    expect(listed).toEqual([
      ["tab-1", "tab", null],
      [page.tab, "extension_page", probe.id],
      ["popup-1", "extension_popup", probe.id],
      ["panel-2", "side_panel", probe.id],
    ]);
    const snapshot = (await tool("snapshot", { tab: "popup-1" })) as { url: string };
    expect(snapshot.url).toBe(`chrome-extension://${probe.id}/popup.html`);
    const refused = await dispatcher.call("open_extension_page", { extension: probe.id, path: "../x.html" });
    expect(text(refused)).toMatch(/^invalid_extension_path: /);
    await tool("close_tab", { tab: "popup-1" });
    expect((await tabs()).some((tab) => tab.id === "popup-1")).toBe(false);
  });

  it("wait_for_extension_surface answers the window an extension opens, and timeout after the deadline (D19)", async () => {
    await setSwitch(true);
    const waiting = tool("wait_for_extension_surface", { extension: probe.id, kind: "extension_window", timeoutMs: 5_000 });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const opened = await fakeOpenExtensionWindow(socketPath, `chrome-extension://${probe.id}/popup.html`);
    expect(await waiting).toMatchObject({ id: opened, kind: "extension_window", extensionId: probe.id, default: false });
    const late = await dispatcher.call("wait_for_extension_surface", { kind: "side_panel", timeoutMs: 300 });
    expect(text(late)).toMatch(/^timeout: /);
  });

  it("runs script in the worker and the offscreen document", async () => {
    await setSwitch(true);
    const worker = await tool("evaluate_extension_background", { extension: probe.id, script: "chrome.runtime.id" });
    expect(worker).toMatchObject({ ok: true, json: probe.id });
    const offscreen = await tool("evaluate_extension_background", { extension: probe.id, script: "chrome.runtime.id", context: "offscreen" });
    expect(offscreen).toMatchObject({ ok: true, json: probe.id });
  });

  it("reads and answers a permission prompt, and sets the site access", async () => {
    await setSwitch(true);
    const { id } = await fakeExtensionPermissionRequest(socketPath, probe.id, { permissions: ["tabs"] });
    const read = (await tool("read_extension_prompts")) as { prompts: { id: string; extensionId: string; permissions: string[] }[] };
    expect(read.prompts).toMatchObject([{ id, extensionId: probe.id, permissions: ["tabs"] }]);
    expect(await tool("answer_extension_prompt", { id, accept: true })).toEqual({ accepted: true });
    expect(text(await dispatcher.call("answer_extension_prompt", { id, accept: true }))).toMatch(/^no_prompt: /);
    expect(await tool("set_extension_site_access", { extension: probe.id, access: "on_site", url: "https://shop.example.com/cart" })).toEqual({ access: "on_site" });
  });

  it("runs a command and a context menu item on the default tab and on a named tab", async () => {
    await setSwitch(true);
    expect(await tool("run_extension_command", { extension: probe.id, command: "probe-command" })).toEqual({ ran: true });
    expect(text(await dispatcher.call("run_extension_command", { extension: probe.id, command: "nope" }))).toMatch(/^unknown_command: /);
    const menu = (await tool("list_extension_menu_items", { x: 10, y: 10, tab: "tab-1" })) as { items: { id: string; extensionId: string }[] };
    expect(menu.items).toMatchObject([{ id: FAKE_MENU_ITEM_ID, extensionId: probe.id }]);
    expect(await tool("run_extension_menu_item", { x: 10, y: 10, extension: probe.id, item: FAKE_MENU_ITEM_ID })).toEqual({ ran: true });
  });

  it("lists, turns off, turns on, installs and clears the data of extensions through the lifecycle port (D14, D15)", async () => {
    await setSwitch(true);
    const listed = (await tool("list_extensions")) as { extensions: ExtensionEntry[] };
    expect(listed.extensions.map((entry) => entry.id)).toEqual([probe.id]);
    const off = (await tool("set_extension_enabled", { extension: probe.id, enabled: false })) as ExtensionEntry;
    expect(off).toMatchObject({ id: probe.id, loaded: false });
    expect(await tool("list_extensions")).toEqual({ extensions: [] });
    expect(await tool("set_extension_enabled", { extension: probe.id, enabled: true })).toMatchObject({ id: probe.id, loaded: true });
    await engineClient.call("unloadExtensions", { ids: [probe.id] });
    const installed = (await tool("install_extension", { source: probe.folder })) as { entry: ExtensionEntry; permissions: string[] };
    expect(installed.entry.id).toBe(probe.id);
    expect(installed.permissions).toContain("storage");
    expect(await tool("remove_extension_data", { extension: probe.id })).toEqual({ removesAt: "next_launch" });
  });

  it("answers engine_without_extension_automation on an engine without the methods (R4)", async () => {
    const oldSocket = join(dir, "old.sock");
    const oldServer = await createEngineServer(makeHandlers(new FakeEngine({ withoutExtensionAutomation: true })), oldSocket);
    const oldClient = await connectEngineClient(oldSocket);
    try {
      await oldClient.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: join(dir, "old") });
      const controller: EngineController = {
        call: oldClient.call.bind(oldClient),
        pointAt: () => Promise.reject(new Error("no pointer path in this test")),
        keyboard: () => Promise.reject(new Error("no key timing in this test")),
      };
      const old = createToolDispatcher(singleResolver(controller));
      const result = await old.call("click_extension_action", { extension: probe.id });
      expect(text(result)).toMatch(/^engine_without_extension_automation: /);
    } finally {
      await oldClient.close();
      await new Promise<void>((resolve) => oldServer.close(() => resolve()));
    }
  });
});
