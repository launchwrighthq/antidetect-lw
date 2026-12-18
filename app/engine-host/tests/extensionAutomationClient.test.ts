// The extension automation methods of the automation client (extension-automation
// spec 2.2 to 2.8). Each one sends its IPC method with the params as they are,
// the tab only when the caller names one, and unwraps the field of the answer.
// A stub engine client records each call; no input reaches the injector.

import { describe, expect, it } from "vitest";
import { AutomationClient } from "../src/automationClient.ts";
import type { EngineClient } from "../src/ipcClient.ts";
import { RecordingInjector } from "../src/input/recordingInjector.ts";

const ID = "abcdefghijklmnopabcdefghijklmnop";

function stubClient(answers: Record<string, unknown>) {
  const calls: Array<{ method: string; params: unknown }> = [];
  const client = {
    call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      return answers[method];
    },
    close: async () => {},
  } as unknown as EngineClient;
  return { client, calls };
}

describe("AutomationClient extension methods", () => {
  it("sends each method with its params and unwraps the answer", async () => {
    const info = { id: ID, name: "Wallet", version: "1.0.0", manifestVersion: 3, action: null, sidePanel: false, worker: true, optionsPage: false, commands: [], siteAccess: null };
    const prompt = { id: "prompt-1", extensionId: ID, kind: "permissions", permissions: ["tabs"], origins: [], since: "2026-12-14T00:00:00.000Z" };
    const item = { extensionId: ID, id: "copy", parentId: null, title: "Copy", type: "normal", checked: false, enabled: true };
    const { client, calls } = stubClient({
      setExtensionAutomation: { enabled: true },
      listExtensions: { extensions: [info] },
      runExtensionAction: { outcome: "popup", tab: "popup-1" },
      openExtensionPage: { tab: "tab-7" },
      openExtensionSidePanel: { tab: "panel-2" },
      evaluateExtensionBackground: { ok: true, json: 3 },
      readExtensionPrompts: { prompts: [prompt] },
      answerExtensionPrompt: { accepted: false },
      setExtensionSiteAccess: { access: "on_site" },
      runExtensionCommand: { ran: true },
      listExtensionMenuItems: { items: [item] },
      runExtensionMenuItem: { ran: true },
      unloadExtensions: { unloaded: [ID], failed: [] },
    });
    const injector = new RecordingInjector();
    const automation = new AutomationClient(client, injector);

    expect(await automation.setExtensionAutomation(true)).toBe(true);
    expect(await automation.listExtensions()).toEqual([info]);
    expect(await automation.runExtensionAction({ extension: ID, window: "window-2" })).toEqual({ outcome: "popup", tab: "popup-1" });
    expect(await automation.openExtensionPage({ extension: ID, path: "welcome.html", window: false })).toBe("tab-7");
    expect(await automation.openExtensionSidePanel({ extension: ID })).toBe("panel-2");
    expect(await automation.evaluateExtensionBackground({ extension: ID, script: "1 + 2", context: "worker" })).toEqual({ ok: true, json: 3 });
    expect(await automation.readExtensionPrompts()).toEqual([prompt]);
    expect(await automation.answerExtensionPrompt("prompt-1", false)).toBe(false);
    expect(await automation.setExtensionSiteAccess({ extension: ID, access: "on_site", url: "https://example.com/" })).toBe("on_site");
    expect(await automation.runExtensionCommand({ extension: ID, command: "unlock" })).toEqual({ ran: true });
    expect(await automation.listExtensionMenuItems({ x: 4, y: 5 }, { tab: "tab-1" })).toEqual([item]);
    expect(await automation.runExtensionMenuItem({ x: 4, y: 5, frameId: "f2", extension: ID, item: "copy" }, { tab: "popup-1" })).toEqual({ ran: true });
    expect(await automation.unloadExtensions([ID])).toEqual({ unloaded: [ID], failed: [] });

    expect(calls).toEqual([
      { method: "setExtensionAutomation", params: { enabled: true } },
      { method: "listExtensions", params: {} },
      { method: "runExtensionAction", params: { extension: ID, window: "window-2" } },
      { method: "openExtensionPage", params: { extension: ID, path: "welcome.html", window: false } },
      { method: "openExtensionSidePanel", params: { extension: ID } },
      { method: "evaluateExtensionBackground", params: { extension: ID, script: "1 + 2", context: "worker" } },
      { method: "readExtensionPrompts", params: {} },
      { method: "answerExtensionPrompt", params: { id: "prompt-1", accept: false } },
      { method: "setExtensionSiteAccess", params: { extension: ID, access: "on_site", url: "https://example.com/" } },
      { method: "runExtensionCommand", params: { extension: ID, command: "unlock" } },
      { method: "listExtensionMenuItems", params: { x: 4, y: 5, tab: "tab-1" } },
      { method: "runExtensionMenuItem", params: { x: 4, y: 5, frameId: "f2", extension: ID, item: "copy", tab: "popup-1" } },
      { method: "unloadExtensions", params: { ids: [ID] } },
    ]);
    expect([injector.pointerGestures, injector.keyGestures, injector.scrollGestures, injector.touchGestures]).toEqual([[], [], [], []]);
  });
});
