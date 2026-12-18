import { describe, expect, it } from "vitest";
import type { TabInfo } from "@antidetect/contracts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { codeOf, withProbe } from "./support/extensions.ts";

const LAUNCH = { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p-ext-auto" };

function info(engine: FakeEngine, id: string): TabInfo | undefined {
  return engine.listTabs().tabs.find((tab) => tab.id === id);
}

function typedValue(engine: FakeEngine, tab: string): string | undefined {
  return engine.snapshot({ tab }).tree.children.find((node) => node.ref === `${tab}:e2`)?.value;
}

describe("the extension automation switch (D2)", () => {
  it("starts off at each launch, and every method but unloadExtensions fails with extension_automation_off", () => {
    const { engine, probe } = withProbe({ on: false });
    const automation = engine.extensionAutomation;
    const calls: Record<string, () => unknown> = {
      listExtensions: () => automation.list(),
      runExtensionAction: () => automation.runAction({ extension: probe.id }),
      openExtensionPage: () => automation.openPage({ extension: probe.id }),
      openExtensionSidePanel: () => automation.openSidePanel({ extension: probe.id }),
      evaluateExtensionBackground: () => automation.evaluateBackground({ extension: probe.id, script: "1", context: "worker" }),
      readExtensionPrompts: () => automation.readPrompts(),
      answerExtensionPrompt: () => automation.answerPrompt({ id: "prompt-1", accept: true }),
      setExtensionSiteAccess: () => automation.setSiteAccess({ extension: probe.id, access: "on_click" }),
      runExtensionCommand: () => automation.runCommand({ extension: probe.id, command: "probe-command" }),
      listExtensionMenuItems: () => automation.listMenuItems({ x: 10, y: 10 }),
      runExtensionMenuItem: () => automation.runMenuItem({ x: 10, y: 10, extension: probe.id, item: "fake-menu-item" }),
    };
    for (const [method, call] of Object.entries(calls)) expect([method, codeOf(call)]).toEqual([method, "extension_automation_off"]);
    expect(engine.loadedExtensions().map((extension) => extension.id)).toEqual([probe.id]);
  });

  it("answers the value it set, and a relaunch turns it off again", () => {
    const { engine, probe } = withProbe({ on: false });
    expect(engine.extensionAutomation.setEnabled({ enabled: true })).toEqual({ enabled: true });
    expect(engine.extensionAutomation.list().extensions.map((extension) => extension.id)).toEqual([probe.id]);
    engine.launch(LAUNCH);
    expect(codeOf(() => engine.extensionAutomation.list())).toBe("extension_automation_off");
  });

  it("refuses a value that is not a boolean, and a call before launch", () => {
    const engine = new FakeEngine();
    expect(codeOf(() => engine.extensionAutomation.setEnabled({ enabled: true }))).toBe("not_launched");
    engine.launch(LAUNCH);
    expect(codeOf(() => engine.extensionAutomation.setEnabled({ enabled: "yes" as unknown as boolean }))).toBe("invalid_params");
  });

  it("answers unknown_method for every method on an engine without extension automation (R4)", () => {
    const engine = new FakeEngine({ withoutExtensionAutomation: true });
    engine.launch(LAUNCH);
    expect(codeOf(() => engine.extensionAutomation.setEnabled({ enabled: true }))).toBe("unknown_method");
    expect(codeOf(() => engine.extensionAutomation.list())).toBe("unknown_method");
  });

  it("hides a shown popup at once when it turns off and lists it again when it turns on", () => {
    const { engine, probe } = withProbe();
    const result = engine.extensionAutomation.runAction({ extension: probe.id });
    if (result.outcome !== "popup") throw new Error("the probe action has a popup");
    engine.extensionAutomation.setEnabled({ enabled: false });
    expect(engine.listTabs().tabs.map((tab) => tab.kind)).toEqual(["tab"]);
    expect(codeOf(() => engine.snapshot({ tab: result.tab }))).toBe("extension_automation_off");
    engine.extensionAutomation.setEnabled({ enabled: true });
    expect(info(engine, result.tab)?.kind).toBe("extension_popup");
  });
});

describe("listExtensions (D14)", () => {
  it("answers the manifest fields of the probe", () => {
    const { engine, probe } = withProbe();
    expect(engine.extensionAutomation.list().extensions).toEqual([
      {
        id: probe.id,
        name: "Antidetect probe",
        version: "1.0.0",
        manifestVersion: 3,
        action: { title: "Probe", popup: true },
        sidePanel: true,
        worker: true,
        optionsPage: true,
        commands: [
          { name: "_execute_action", description: "", shortcut: "Ctrl+Shift+Y" },
          { name: "probe-command", description: "Probe command", shortcut: "Ctrl+Shift+U" },
        ],
        siteAccess: "on_all_sites",
      },
    ]);
  });
});

describe("the target model (D3, D4)", () => {
  it("lists each web tab with kind tab and no extensionId", () => {
    const { engine } = withProbe();
    expect(engine.listTabs().tabs).toEqual([
      { id: "tab-1", url: "https://example.com/page", title: "example.com/page", windowId: "window-1", active: true, default: true, kind: "tab", pinned: false, index: 0 },
    ]);
  });

  it("lists the last active window first, then per window the strip tabs, the popup and the panel", () => {
    const { engine, probe } = withProbe();
    const automation = engine.extensionAutomation;
    automation.openSidePanel({ extension: probe.id });
    automation.runAction({ extension: probe.id });
    automation.openPage({ extension: probe.id, path: "options.html", window: false });
    const page = automation.openPage({ extension: probe.id });
    const windowTab = engine.openExtensionWindow(`chrome-extension://${probe.id}/popup.html`);
    expect(engine.listTabs().tabs.map((tab) => [tab.id, tab.windowId])).toEqual([
      [windowTab, "window-3"],
      [page.tab, "window-2"],
      ["tab-1", "window-1"],
      ["tab-2", "window-1"],
      ["popup-2", "window-1"],
      ["panel-1", "window-1"],
    ]);
    automation.setEnabled({ enabled: false });
    expect(engine.listTabs().tabs.map((tab) => tab.id)).toEqual(["tab-1"]);
  });

  it("a call with no tab stays on the web tab while extension surfaces show", () => {
    const { engine, probe } = withProbe();
    engine.extensionAutomation.runAction({ extension: probe.id });
    engine.extensionAutomation.openSidePanel({ extension: probe.id });
    engine.openExtensionWindow(`chrome-extension://${probe.id}/popup.html`);
    engine.type({ ref: "e2", text: "web", humanInput: true });
    expect(engine.snapshot().url).toBe("https://example.com/page");
    expect(engine.inputEvents.map((event) => event.tab)).toEqual(["tab-1"]);
    expect(engine.listTabs().tabs.filter((tab) => tab.default).map((tab) => tab.id)).toEqual(["tab-1"]);
  });
});

describe("toolbar popup (D5, D6)", () => {
  it("opens a popup-<n> surface in the toolbar window and records the activeTab grant", () => {
    const { engine, probe } = withProbe();
    const result = engine.extensionAutomation.runAction({ extension: probe.id });
    expect(result).toEqual({ outcome: "popup", tab: "popup-1" });
    expect(info(engine, "popup-1")).toEqual({
      id: "popup-1",
      url: `chrome-extension://${probe.id}/popup.html`,
      title: `${probe.id}/popup.html`,
      windowId: "window-1",
      active: true,
      default: false,
      kind: "extension_popup",
      extensionId: probe.id,
      pinned: false,
    });
    expect(engine.extensionAutomation.activity).toEqual([{ event: "action.popup", extensionId: probe.id, tab: "tab-1" }]);
  });

  it("takes typed input, stays open while another window opens, and closes on closeTab", () => {
    const { engine, probe } = withProbe();
    engine.extensionAutomation.runAction({ extension: probe.id });
    engine.type({ ref: "popup-1:e2", text: "in popup", humanInput: true, tab: "popup-1" });
    expect(typedValue(engine, "popup-1")).toBe("in popup");
    engine.newTab({ url: "https://example.com/other", window: true });
    expect(info(engine, "popup-1")?.kind).toBe("extension_popup");
    engine.closeTab({ tab: "popup-1" });
    expect(info(engine, "popup-1")).toBeUndefined();
    expect(codeOf(() => engine.snapshot({ tab: "popup-1" }))).toBe("no_such_tab");
  });

  it("shows one popup per window, and never reuses a popup number", () => {
    const { engine, probe } = withProbe();
    engine.extensionAutomation.runAction({ extension: probe.id });
    const second = engine.extensionAutomation.runAction({ extension: probe.id });
    expect(second).toEqual({ outcome: "popup", tab: "popup-2" });
    expect(engine.listTabs().tabs.filter((tab) => tab.kind === "extension_popup").map((tab) => tab.id)).toEqual(["popup-2"]);
  });

  it("closes the popup with its window", () => {
    const { engine, probe } = withProbe();
    const { tab } = engine.newTab({ url: "https://example.com/two", window: true });
    engine.extensionAutomation.runAction({ extension: probe.id, window: tab.windowId });
    expect(info(engine, "popup-1")?.windowId).toBe(tab.windowId);
    engine.closeTab({ tab: tab.id });
    expect(info(engine, "popup-1")).toBeUndefined();
  });

  it("fires action.onClicked with the active tab for an action with no popup", () => {
    const { engine, probe } = withProbe({ popup: false });
    expect(engine.extensionAutomation.runAction({ extension: probe.id })).toEqual({ outcome: "clicked" });
    expect(engine.extensionAutomation.activity).toEqual([{ event: "action.onClicked", extensionId: probe.id, tab: "tab-1" }]);
    expect(engine.listTabs().tabs).toHaveLength(1);
  });

  it("refuses an unknown extension, a disabled action and a window with no toolbar", () => {
    const { engine, probe } = withProbe();
    const automation = engine.extensionAutomation;
    expect(codeOf(() => automation.runAction({ extension: "aaaabbbbccccddddeeeeffffgggghhhh" }))).toBe("extension_not_loaded");
    expect(codeOf(() => automation.runAction({ extension: probe.id, window: "window-404" }))).toBe("no_toolbar_window");
    const appWindow = engine.openExtensionWindow(`chrome-extension://${probe.id}/popup.html`);
    expect(codeOf(() => automation.runAction({ extension: probe.id, window: info(engine, appWindow)?.windowId ?? "" }))).toBe("no_toolbar_window");
    automation.setActionEnabled(probe.id, false);
    expect(codeOf(() => automation.runAction({ extension: probe.id }))).toBe("action_disabled");
    expect(engine.listTabs().tabs.some((tab) => tab.kind === "extension_popup")).toBe(false);
  });
});

describe("extension pages and windows (D3, D7)", () => {
  it("opens the options page in a new window as extension_page, and a click there changes its DOM", () => {
    const { engine, probe } = withProbe();
    const { tab } = engine.extensionAutomation.openPage({ extension: probe.id });
    expect(info(engine, tab)).toMatchObject({ kind: "extension_page", extensionId: probe.id, url: `chrome-extension://${probe.id}/options.html`, default: false });
    expect(info(engine, tab)?.windowId).not.toBe("window-1");
    engine.type({ ref: `${tab}:e2`, text: "option", humanInput: true, tab });
    expect(typedValue(engine, tab)).toBe("option");
  });

  it("opens a named page as a background tab of the last normal window", () => {
    const { engine, probe } = withProbe();
    const { tab } = engine.extensionAutomation.openPage({ extension: probe.id, path: "pages/onboarding.html", window: false });
    expect(info(engine, tab)).toMatchObject({ windowId: "window-1", active: false, url: `chrome-extension://${probe.id}/pages/onboarding.html` });
  });

  it("refuses an unsafe path", () => {
    const { engine, probe } = withProbe();
    for (const path of ["/abs.html", "../up.html", "a:b.html", "a\\b.html"]) {
      expect([path, codeOf(() => engine.extensionAutomation.openPage({ extension: probe.id, path }))]).toEqual([path, "invalid_extension_path"]);
    }
  });

  it("lists a window that the extension opened as extension_window, and closeTab closes the window", () => {
    const { engine, probe } = withProbe();
    const id = engine.openExtensionWindow(`chrome-extension://${probe.id}/popup.html`);
    const windowId = info(engine, id)?.windowId ?? "";
    expect(info(engine, id)).toMatchObject({ kind: "extension_window", extensionId: probe.id, default: false });
    engine.closeTab({ tab: id });
    expect(engine.listTabs().tabs.some((tab) => tab.windowId === windowId)).toBe(false);
    expect(codeOf(() => engine.getWindowBounds({ window: windowId }))).toBe("invalid_argument");
  });

  it("never counts an extension surface as the last tab", () => {
    const { engine, probe } = withProbe();
    const { tab } = engine.extensionAutomation.openPage({ extension: probe.id, window: false });
    expect(codeOf(() => engine.closeTab({ tab: "tab-1" }))).toBe("last_tab");
    engine.closeTab({ tab });
    expect(engine.listTabs().tabs.map((candidate) => candidate.id)).toEqual(["tab-1"]);
  });
});

describe("side panel (D8)", () => {
  it("opens a panel-<n> surface that takes typed input, and a second call answers the same id", () => {
    const { engine, probe } = withProbe();
    const { tab } = engine.extensionAutomation.openSidePanel({ extension: probe.id });
    expect(tab).toBe("panel-1");
    expect(info(engine, tab)).toMatchObject({ kind: "side_panel", extensionId: probe.id, windowId: "window-1", active: true, default: false });
    engine.type({ ref: `${tab}:e2`, text: "panel", humanInput: true, tab });
    expect(typedValue(engine, tab)).toBe("panel");
    expect(engine.extensionAutomation.openSidePanel({ extension: probe.id })).toEqual({ tab: "panel-1" });
    engine.closeTab({ tab });
    expect(info(engine, tab)).toBeUndefined();
  });
});
