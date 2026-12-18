import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  connectEngineClient,
  fakeExtensionPermissionRequest,
  fakeLoadedExtensions,
  fakeOpenExtensionWindow,
} from "../src/client.ts";
import { FAKE_MENU_ITEM_ID } from "../src/extensionAutomation.ts";
import { FakeEngine, makeHandlers } from "../src/fakeEngine.ts";
import { NO_EXTENSION_AUTOMATION_SWITCH, readExtensionId } from "../src/loadedExtensions.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { createEngineServer } from "../src/server.ts";
import { launchedOn } from "./support/engine.ts";
import { asyncCodeOf, codeOf, probeFolder, withProbe } from "./support/extensions.ts";

const LAUNCH = { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p-ext-controls" };

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "fake-engine-ext-controls-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// An extension with a name and a version only.
function bareExtension(): string {
  const folder = join(scratch(), "bare");
  mkdirSync(folder);
  writeFileSync(join(folder, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Bare", version: "0.1.0" }));
  return folder;
}

async function background(engine: FakeEngine, extension: string, script: string, context: "worker" | "offscreen" = "worker"): Promise<unknown> {
  const result = await engine.extensionAutomation.evaluateBackground({ extension, script, context });
  if (!result.ok) throw new Error(`evaluateExtensionBackground failed: ${result.error}`);
  return result.json;
}

describe("scripts (D9, D10)", () => {
  it("starts a stopped worker, which reads and writes chrome.storage.local", async () => {
    const { engine, probe } = withProbe();
    expect(engine.extensionAutomation.workerStarts(probe.id)).toBe(0);
    await background(engine, probe.id, "chrome.storage.local.set({ seen: 1 })");
    expect(engine.extensionAutomation.workerStarts(probe.id)).toBe(1);
    engine.extensionAutomation.stopWorker(probe.id);
    expect(await background(engine, probe.id, "chrome.storage.local.get('seen')")).toEqual({ seen: 1 });
    expect(engine.extensionAutomation.workerStarts(probe.id)).toBe(2);
    expect(await background(engine, probe.id, "self === globalThis && chrome.runtime.id")).toBe(probe.id);
  });

  it("gives the exception text of a failed worker script", async () => {
    const { engine, probe } = withProbe();
    const result = await engine.extensionAutomation.evaluateBackground({ extension: probe.id, script: "throw new Error('boom')", context: "worker" });
    expect(result).toEqual({ kind: "script", world: "main", ok: false, error: "boom" });
  });

  it("runs in the offscreen document", async () => {
    const { engine, probe } = withProbe();
    expect(await background(engine, probe.id, "document.title", "offscreen")).toBe(`${probe.id}/offscreen.html`);
  });

  it("reaches chrome.* in the main world of a popup, and the DOM only in the isolated world", async () => {
    const { engine, probe } = withProbe();
    const result = engine.extensionAutomation.runAction({ extension: probe.id });
    if (result.outcome !== "popup") throw new Error("the probe action has a popup");
    expect((await engine.evaluate({ script: "chrome.runtime.id", world: "main", tab: result.tab })).json).toBe(probe.id);
    expect((await engine.evaluate({ script: "typeof chrome", world: "isolated", tab: result.tab })).json).toBe("undefined");
    expect((await engine.evaluate({ script: "typeof chrome", world: "main" })).json).toBe("undefined");
  });
});

describe("an extension with no surfaces", () => {
  it("answers the error code of each missing part", () => {
    const folder = bareExtension();
    const id = readExtensionId(folder);
    const engine = launchedOn("https://example.com/", { loadExtensions: [folder] });
    const automation = engine.extensionAutomation;
    automation.setEnabled({ enabled: true });
    expect(automation.list().extensions[0]).toMatchObject({ action: null, sidePanel: false, worker: false, optionsPage: false, commands: [], siteAccess: null });
    expect(codeOf(() => automation.runAction({ extension: id }))).toBe("no_action");
    expect(codeOf(() => automation.openPage({ extension: id }))).toBe("no_options_page");
    expect(codeOf(() => automation.openSidePanel({ extension: id }))).toBe("no_side_panel");
    expect(codeOf(() => automation.evaluateBackground({ extension: id, script: "1", context: "worker" }))).toBe("no_worker");
    expect(codeOf(() => automation.evaluateBackground({ extension: id, script: "1", context: "offscreen" }))).toBe("no_offscreen_document");
    expect(codeOf(() => automation.setSiteAccess({ extension: id, access: "on_click" }))).toBe("no_host_permissions");
    expect(codeOf(() => automation.runCommand({ extension: id, command: "anything" }))).toBe("unknown_command");
    expect(automation.listMenuItems({ x: 10, y: 10 }).items).toEqual([]);
  });
});

describe("permission prompts (D11)", () => {
  it("lists an open prompt, and an accepted answer grants its permissions", async () => {
    const { engine, probe } = withProbe();
    const automation = engine.extensionAutomation;
    const { id } = automation.requestPermissions(probe.id, { permissions: ["tabs"], origins: ["https://shop.example.org/*"] });
    expect(automation.readPrompts().prompts).toEqual([
      { id, extensionId: probe.id, kind: "permissions", permissions: ["tabs"], origins: ["https://shop.example.org/*"], since: expect.any(String) },
    ]);
    expect(await background(engine, probe.id, "chrome.permissions.contains({ permissions: ['tabs'] })")).toBe(false);
    expect(automation.answerPrompt({ id, accept: true })).toEqual({ accepted: true });
    expect(automation.readPrompts().prompts).toEqual([]);
    expect(await background(engine, probe.id, "chrome.permissions.contains({ permissions: ['tabs'], origins: ['https://shop.example.org/*'] })")).toBe(true);
    expect(codeOf(() => automation.answerPrompt({ id, accept: true }))).toBe("no_prompt");
  });

  it("a declined prompt grants nothing", async () => {
    const { engine, probe } = withProbe();
    const { id } = engine.extensionAutomation.requestPermissions(probe.id, { permissions: ["tabs"] });
    expect(engine.extensionAutomation.answerPrompt({ id, accept: false })).toEqual({ accepted: false });
    expect(await background(engine, probe.id, "chrome.permissions.contains({ permissions: ['tabs'] })")).toBe(false);
  });
});

describe("site access (D12)", () => {
  it("withdraws host access on click and grants one site on_site", async () => {
    const { engine, probe } = withProbe();
    const automation = engine.extensionAutomation;
    const origins = (): Promise<unknown> => background(engine, probe.id, "chrome.permissions.getAll().then((all) => all.origins)");
    expect(await origins()).toEqual(["https://*.example.com/*"]);
    expect(automation.setSiteAccess({ extension: probe.id, access: "on_click" })).toEqual({ access: "on_click" });
    expect(await origins()).toEqual([]);
    automation.setSiteAccess({ extension: probe.id, access: "on_site", url: "https://shop.example.com/cart" });
    expect(await origins()).toEqual(["https://shop.example.com/*"]);
    expect(automation.list().extensions[0]?.siteAccess).toBe("on_site");
  });

  it("refuses on_site without an http url, and an unknown access", () => {
    const { engine, probe } = withProbe();
    const automation = engine.extensionAutomation;
    expect(codeOf(() => automation.setSiteAccess({ extension: probe.id, access: "on_site" }))).toBe("invalid_url");
    expect(codeOf(() => automation.setSiteAccess({ extension: probe.id, access: "on_site", url: "ftp://x.example.com/" }))).toBe("invalid_url");
    expect(codeOf(() => automation.setSiteAccess({ extension: probe.id, access: "always" as "on_click" }))).toBe("invalid_params");
  });
});

describe("commands (D13)", () => {
  it("fires onCommand with the named tab, or with the default tab", () => {
    const { engine, probe } = withProbe();
    const { tab } = engine.newTab({ url: "https://example.com/two", window: false });
    engine.extensionAutomation.runCommand({ extension: probe.id, command: "probe-command" });
    engine.extensionAutomation.runCommand({ extension: probe.id, command: "probe-command", tab: tab.id });
    expect(engine.extensionAutomation.activity).toEqual([
      { event: "commands.onCommand", extensionId: probe.id, command: "probe-command", tab: "tab-1" },
      { event: "commands.onCommand", extensionId: probe.id, command: "probe-command", tab: tab.id },
    ]);
  });

  it("runs the toolbar action for _execute_action", () => {
    const { engine, probe } = withProbe();
    expect(engine.extensionAutomation.runCommand({ extension: probe.id, command: "_execute_action" })).toEqual({ ran: true });
    expect(engine.listTabs().tabs.map((tab) => tab.kind)).toEqual(["tab", "extension_popup"]);
  });

  it("refuses a command the manifest lacks", () => {
    const { engine, probe } = withProbe();
    expect(codeOf(() => engine.extensionAutomation.runCommand({ extension: probe.id, command: "nope" }))).toBe("unknown_command");
  });
});

describe("context menus (D13)", () => {
  it("lists the probe item at a point and runs it with the link of that point", () => {
    const probe = probeFolder();
    const engine = launchedOn("https://example.com/opener", { loadExtensions: [probe.folder] });
    const automation = engine.extensionAutomation;
    automation.setEnabled({ enabled: true });
    expect(automation.listMenuItems({ x: 20, y: 220 }).items).toEqual([
      { extensionId: probe.id, id: FAKE_MENU_ITEM_ID, parentId: null, title: "Antidetect probe", type: "normal", checked: false, enabled: true },
    ]);
    expect(automation.runMenuItem({ x: 20, y: 220, extension: probe.id, item: FAKE_MENU_ITEM_ID })).toEqual({ ran: true });
    expect(automation.activity).toEqual([
      {
        event: "contextMenus.onClicked",
        extensionId: probe.id,
        item: FAKE_MENU_ITEM_ID,
        tab: "tab-1",
        frameId: "f1",
        pageUrl: "https://example.com/opener",
        linkUrl: "https://example.com/popup",
      },
    ]);
  });

  it("opens no menu outside the viewport, and refuses an unknown or disabled item", () => {
    const { engine, probe } = withProbe();
    const automation = engine.extensionAutomation;
    expect(codeOf(() => automation.listMenuItems({ x: -1, y: 10 }))).toBe("no_menu");
    expect(codeOf(() => automation.runMenuItem({ x: 10, y: 10, extension: probe.id, item: "nope" }))).toBe("unknown_menu_item");
    automation.setMenuItems(probe.id, [{ id: "off", parentId: null, title: "Off", type: "normal", checked: false, enabled: false }]);
    expect(codeOf(() => automation.runMenuItem({ x: 10, y: 10, extension: probe.id, item: "off" }))).toBe("item_disabled");
    expect(automation.activity).toEqual([]);
  });
});

describe("unloadExtensions (D15)", () => {
  it("removes the extension and closes each of its surfaces", () => {
    const { engine, probe } = withProbe();
    const automation = engine.extensionAutomation;
    automation.runAction({ extension: probe.id });
    automation.openSidePanel({ extension: probe.id });
    automation.openPage({ extension: probe.id, window: false });
    engine.openExtensionWindow(`chrome-extension://${probe.id}/popup.html`);
    automation.requestPermissions(probe.id, { permissions: ["tabs"] });
    expect(automation.unload({ ids: [probe.id, "aaaabbbbccccddddeeeeffffgggghhhh"] })).toEqual({
      unloaded: [probe.id],
      failed: [{ id: "aaaabbbbccccddddeeeeffffgggghhhh", reason: "the engine holds no extension aaaabbbbccccddddeeeeffffgggghhhh" }],
    });
    expect(engine.listTabs().tabs.map((tab) => tab.id)).toEqual(["tab-1"]);
    expect(automation.list().extensions).toEqual([]);
    expect(automation.readPrompts().prompts).toEqual([]);
    expect(engine.loadedExtensions()).toEqual([]);
    expect(codeOf(() => automation.runAction({ extension: probe.id }))).toBe("extension_not_loaded");
  });

  it("leaves no disable reason: the next launch loads the launch set again", () => {
    const { engine, probe } = withProbe();
    engine.extensionAutomation.unload({ ids: [probe.id] });
    engine.launch(LAUNCH);
    expect(engine.loadedExtensions()).toEqual([{ id: probe.id, folder: probe.folder }]);
  });

  it("runs with the switch off, as the core unloads an extension that leaves the launch set", () => {
    const { engine, probe } = withProbe({ on: false });
    expect(engine.extensionAutomation.unload({ ids: [probe.id] })).toEqual({ unloaded: [probe.id], failed: [] });
    expect(engine.loadedExtensions()).toEqual([]);
  });

  it("refuses ids that are not a list of strings", () => {
    const { engine } = withProbe();
    expect(codeOf(() => engine.extensionAutomation.unload({ ids: "x" as unknown as string[] }))).toBe("invalid_params");
  });
});

describe("over the engine socket (R1)", () => {
  async function served(engine: FakeEngine): Promise<string> {
    const socketPath = join(scratch(), "engine.sock");
    const server: net.Server = await createEngineServer(makeHandlers(engine), socketPath);
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    return socketPath;
  }

  it("serves each method, and the test-only prompt and window requests", async () => {
    const probe = probeFolder();
    const socketPath = await served(new FakeEngine({ loadExtensions: [probe.folder] }));
    const client = await connectEngineClient(socketPath);
    cleanups.push(() => client.close());
    await client.call("launch", LAUNCH);
    expect(await asyncCodeOf(() => client.call("listExtensions", {}))).toBe("extension_automation_off");
    expect(await client.call("setExtensionAutomation", { enabled: true })).toEqual({ enabled: true });
    expect((await client.call("listExtensions", {})).extensions.map((extension) => extension.id)).toEqual([probe.id]);
    expect(await client.call("runExtensionAction", { extension: probe.id })).toEqual({ outcome: "popup", tab: "popup-1" });
    expect(await client.call("openExtensionSidePanel", { extension: probe.id })).toEqual({ tab: "panel-2" });
    const page = await client.call("openExtensionPage", { extension: probe.id });
    const windowTab = await fakeOpenExtensionWindow(socketPath, `chrome-extension://${probe.id}/popup.html`);
    const kinds = (await client.call("listTabs", {})).tabs.map((tab) => [tab.id, tab.kind]);
    expect(kinds).toEqual([[windowTab, "extension_window"], [page.tab, "extension_page"], ["tab-1", "tab"], ["popup-1", "extension_popup"], ["panel-2", "side_panel"]]);
    const evaluated = await client.call("evaluateExtensionBackground", { extension: probe.id, script: "chrome.runtime.id", context: "worker" });
    expect(evaluated.json).toBe(probe.id);
    const { id } = await fakeExtensionPermissionRequest(socketPath, probe.id, { permissions: ["tabs"] });
    expect((await client.call("readExtensionPrompts", {})).prompts.map((prompt) => prompt.id)).toEqual([id]);
    expect(await client.call("answerExtensionPrompt", { id, accept: true })).toEqual({ accepted: true });
    expect(await client.call("setExtensionSiteAccess", { extension: probe.id, access: "on_click" })).toEqual({ access: "on_click" });
    expect(await client.call("runExtensionCommand", { extension: probe.id, command: "probe-command" })).toEqual({ ran: true });
    expect((await client.call("listExtensionMenuItems", { x: 10, y: 10 })).items).toHaveLength(1);
    expect(await client.call("runExtensionMenuItem", { x: 10, y: 10, extension: probe.id, item: FAKE_MENU_ITEM_ID })).toEqual({ ran: true });
    expect(await client.call("unloadExtensions", { ids: [probe.id] })).toEqual({ unloaded: [probe.id], failed: [] });
    expect(await fakeLoadedExtensions(socketPath)).toEqual([]);
    expect((await client.call("listTabs", {})).tabs.map((tab) => tab.id)).toEqual(["tab-1"]);
  });
});

describe("the --fake-engine-no-extension-automation switch (R4)", () => {
  const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
  const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));

  it("makes setExtensionAutomation answer unknown_method", async () => {
    const socketPath = join(scratch(), "engine.sock");
    const child: ChildProcess = spawn(TSX, [MAIN, "--socket", socketPath, NO_EXTENSION_AUTOMATION_SWITCH], { stdio: ["ignore", "pipe", "pipe"] });
    cleanups.push(() => {
      child.kill("SIGTERM");
    });
    await new Promise<void>((resolve, reject) => {
      child.stdout?.on("data", (chunk: Buffer) => {
        if (chunk.toString().includes("listening")) resolve();
      });
      child.on("exit", (code) => reject(new Error(`fake engine exited with ${code}`)));
    });
    const client = await connectEngineClient(socketPath);
    cleanups.push(() => client.close());
    await client.call("launch", LAUNCH);
    expect(await asyncCodeOf(() => client.call("setExtensionAutomation", { enabled: true }))).toBe("unknown_method");
  }, 30_000);
});
