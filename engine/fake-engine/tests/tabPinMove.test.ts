import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Gesture, MoveTabParams, TabInfo } from "@antidetect/contracts";
import { connectEngineClient } from "../src/client.ts";
import { FakeEngine, makeHandlers } from "../src/fakeEngine.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { createEngineServer } from "../src/server.ts";
import { codeOf, withProbe } from "./support/extensions.ts";
import { launchedOn } from "./support/engine.ts";

// The pin, unpin and move cases of tab pin spec 3.2 on the fake engine.
const PAGE = "https://example.com/page";

// tab-1 to tab-<count> in window-1, with tab-1 active.
function oneWindow(count: number): FakeEngine {
  const engine = launchedOn(`${PAGE}/1`);
  for (let n = 2; n <= count; n += 1) engine.newTab({ url: `${PAGE}/${n}`, window: false });
  return engine;
}

function strip(engine: FakeEngine, windowId = "window-1"): string[] {
  return engine
    .listTabs()
    .tabs.filter((tab) => tab.windowId === windowId)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((tab) => tab.id);
}

function info(engine: FakeEngine, id: string): TabInfo {
  const found = engine.listTabs().tabs.find((tab) => tab.id === id);
  if (!found) throw new Error(`no listed tab ${id}`);
  return found;
}

function move(engine: FakeEngine, params: MoveTabParams): TabInfo {
  return engine.moveTab(params).tab;
}

function leftDown(): Gesture {
  return { type: "pointer", touch: false, pointer: { kind: "down", button: "left", path: [{ x: 5, y: 5, offsetMs: 0 }] } };
}

function shiftDown(): Gesture {
  return { type: "keys", keys: { strokes: [{ key: "Shift", type: "down", dwellMs: 0, flightMs: 0 }] } };
}

describe("pin and unpin (D3)", () => {
  it("pins to the end of the pinned tabs and lists pinned and index", () => {
    const engine = oneWindow(5);
    engine.pinTab({ tab: "tab-2", pinned: true });
    engine.pinTab({ tab: "tab-3", pinned: true });
    expect(strip(engine)).toEqual(["tab-2", "tab-3", "tab-1", "tab-4", "tab-5"]);
    expect(info(engine, "tab-5")).toMatchObject({ pinned: false, index: 4 });
    const { tab } = engine.pinTab({ tab: "tab-5", pinned: true });
    expect(tab).toMatchObject({ id: "tab-5", pinned: true, index: 2 });
    expect(engine.listTabs().tabs.map(({ id, pinned, index }) => ({ id, pinned, index }))).toEqual([
      { id: "tab-2", pinned: true, index: 0 },
      { id: "tab-3", pinned: true, index: 1 },
      { id: "tab-5", pinned: true, index: 2 },
      { id: "tab-1", pinned: false, index: 3 },
      { id: "tab-4", pinned: false, index: 4 },
    ]);
  });

  it("unpins to the first place after the pinned tabs", () => {
    const engine = oneWindow(4);
    engine.pinTab({ tab: "tab-1", pinned: true });
    engine.pinTab({ tab: "tab-2", pinned: true });
    expect(engine.pinTab({ tab: "tab-1", pinned: false }).tab).toMatchObject({ pinned: false, index: 1 });
    expect(strip(engine)).toEqual(["tab-2", "tab-1", "tab-3", "tab-4"]);
  });

  it("leaves a tab that is already in the asked state where it is", () => {
    const engine = oneWindow(4);
    engine.pinTab({ tab: "tab-2", pinned: true });
    expect(engine.pinTab({ tab: "tab-2", pinned: true }).tab).toMatchObject({ pinned: true, index: 0 });
    expect(engine.pinTab({ tab: "tab-4", pinned: false }).tab).toMatchObject({ pinned: false, index: 3 });
    expect(strip(engine)).toEqual(["tab-2", "tab-1", "tab-3", "tab-4"]);
  });

  it("keeps the active tab active and does not reload the page", () => {
    const engine = oneWindow(3);
    engine.navigate({ url: `${PAGE}/again`, tab: "tab-3" });
    engine.pinTab({ tab: "tab-3", pinned: true });
    expect(info(engine, "tab-1")).toMatchObject({ active: true, default: true });
    expect(info(engine, "tab-3")).toMatchObject({ url: `${PAGE}/again`, active: false });
    expect(engine.goHistory({ action: "back", tab: "tab-3" }).url).toBe(`${PAGE}/3`);
  });

  it("refuses a pinned value that is not a boolean, and an unknown tab", () => {
    const engine = oneWindow(1);
    expect(codeOf(() => engine.pinTab({ tab: "tab-1", pinned: "yes" as unknown as boolean }))).toBe("invalid_argument");
    expect(codeOf(() => engine.pinTab({ tab: "tab-404", pinned: true }))).toBe("no_such_tab");
  });
});

describe("move inside a window (D4)", () => {
  it("moves to the index, and past the end to the end", () => {
    const engine = oneWindow(4);
    expect(move(engine, { tab: "tab-4", index: 1 })).toMatchObject({ windowId: "window-1", index: 1 });
    expect(strip(engine)).toEqual(["tab-1", "tab-4", "tab-2", "tab-3"]);
    expect(move(engine, { tab: "tab-1", index: 99 })).toMatchObject({ index: 3 });
    expect(strip(engine)).toEqual(["tab-4", "tab-2", "tab-3", "tab-1"]);
  });

  it("clamps an unpinned tab to after the pinned tabs and a pinned tab to among them", () => {
    const engine = oneWindow(5);
    engine.pinTab({ tab: "tab-1", pinned: true });
    engine.pinTab({ tab: "tab-2", pinned: true });
    expect(move(engine, { tab: "tab-5", index: 0 })).toMatchObject({ pinned: false, index: 2 });
    expect(move(engine, { tab: "tab-1", index: 99 })).toMatchObject({ pinned: true, index: 1 });
    expect(strip(engine)).toEqual(["tab-2", "tab-1", "tab-5", "tab-3", "tab-4"]);
  });

  it("with its own window and no index moves the tab to the end of its zone", () => {
    const engine = oneWindow(4);
    engine.pinTab({ tab: "tab-3", pinned: true });
    engine.pinTab({ tab: "tab-4", pinned: true });
    expect(move(engine, { tab: "tab-3", window: "window-1" })).toMatchObject({ index: 1 });
    expect(move(engine, { tab: "tab-1", window: "window-1" })).toMatchObject({ index: 3 });
    expect(strip(engine)).toEqual(["tab-4", "tab-3", "tab-2", "tab-1"]);
  });

  it("keeps the active tab of the window active", () => {
    const engine = oneWindow(3);
    move(engine, { tab: "tab-1", index: 2 });
    expect(info(engine, "tab-1")).toMatchObject({ active: true, default: true, index: 2 });
  });
});

describe("move to another window (D5, D6, D8)", () => {
  it("puts the tab in the background of that window at the index, with the same id and page", () => {
    const engine = oneWindow(2);
    const { tab: other } = engine.newTab({ url: `${PAGE}/other` });
    engine.newTab({ url: `${PAGE}/other2`, window: false });
    const moved = move(engine, { tab: "tab-2", window: other.windowId, index: 1 });
    expect(moved).toMatchObject({ id: "tab-2", url: `${PAGE}/2`, windowId: other.windowId, active: false, index: 1 });
    expect(info(engine, other.id)).toMatchObject({ active: true, default: true });
    expect(strip(engine, other.windowId)).toEqual([other.id, "tab-2", "tab-4"]);
    expect(engine.snapshot({ tab: "tab-2" }).url).toBe(`${PAGE}/2`);
  });

  it("puts the tab at the end with no index, and a pinned tab among the pinned tabs", () => {
    const engine = oneWindow(3);
    const { tab: other } = engine.newTab({});
    engine.newTab({ window: false });
    expect(move(engine, { tab: "tab-2", window: other.windowId })).toMatchObject({ pinned: false, index: 2 });
    engine.pinTab({ tab: "tab-3", pinned: true });
    expect(move(engine, { tab: "tab-3", window: other.windowId, index: 99 })).toMatchObject({ pinned: true, index: 0 });
  });

  it("activates the next tab of the old window when the moved tab was active there", () => {
    const engine = oneWindow(3);
    const { tab: other } = engine.newTab({});
    move(engine, { tab: "tab-1", window: other.windowId });
    expect(info(engine, "tab-2")).toMatchObject({ windowId: "window-1", active: true });
  });

  it("closes the old window when it held only that tab", () => {
    const engine = oneWindow(1);
    const { tab: other } = engine.newTab({});
    move(engine, { tab: "tab-1", window: other.windowId });
    expect(engine.listTabs().tabs.map((tab) => tab.windowId)).toEqual([other.windowId, other.windowId]);
    expect(codeOf(() => engine.moveTab({ tab: other.id, window: "window-1" }))).toBe("no_such_window");
  });

  it("with new puts the tab alone and active in a new window, and ignores index", () => {
    const engine = oneWindow(3);
    const moved = move(engine, { tab: "tab-2", window: "new", index: 5 });
    expect(moved).toMatchObject({ id: "tab-2", url: `${PAGE}/2`, active: true, index: 0, pinned: false });
    expect(moved.windowId).not.toBe("window-1");
    expect(strip(engine, moved.windowId)).toEqual(["tab-2"]);
    expect(strip(engine)).toEqual(["tab-1", "tab-3"]);
    expect(info(engine, "tab-1")).toMatchObject({ active: true });
  });

  it("with new changes nothing for the only tab of a window", () => {
    const engine = oneWindow(1);
    const before = engine.listTabs().tabs;
    expect(move(engine, { tab: "tab-1", window: "new" })).toEqual(before[0]);
    expect(engine.listTabs().tabs).toEqual(before);
  });
});

describe("refusals (D7, D9, 2.5)", () => {
  it("refuses a toolbar popup, a side panel and an extension window with not_normal_window", () => {
    const { engine, probe } = withProbe();
    const automation = engine.extensionAutomation;
    const popup = automation.runAction({ extension: probe.id });
    if (popup.outcome !== "popup") throw new Error("the probe action has a popup");
    const panel = automation.openSidePanel({ extension: probe.id }).tab;
    const appTab = engine.openExtensionWindow(`chrome-extension://${probe.id}/popup.html`);
    for (const tab of [popup.tab, panel, appTab]) {
      expect(codeOf(() => engine.pinTab({ tab, pinned: true })), tab).toBe("not_normal_window");
      expect(codeOf(() => engine.moveTab({ tab, index: 0 })), tab).toBe("not_normal_window");
    }
    expect(codeOf(() => engine.moveTab({ tab: "tab-1", window: info(engine, appTab).windowId }))).toBe("not_normal_window");
    expect(info(engine, popup.tab)).toMatchObject({ kind: "extension_popup", pinned: false });
    expect(info(engine, popup.tab)).not.toHaveProperty("index");
    expect(info(engine, panel)).toMatchObject({ kind: "side_panel", pinned: false });
    expect(info(engine, panel)).not.toHaveProperty("index");
    expect(info(engine, "tab-1")).toMatchObject({ windowId: "window-1", pinned: false });
  });

  it("refuses a window id that names no open window with no_such_window", () => {
    const engine = oneWindow(2);
    expect(codeOf(() => engine.moveTab({ tab: "tab-2", window: "window-99" }))).toBe("no_such_window");
    expect(strip(engine)).toEqual(["tab-1", "tab-2"]);
  });

  it("refuses a move into another window while the tab holds a button or a key, and changes nothing", () => {
    const engine = oneWindow(2);
    const { tab: other } = engine.newTab({});
    engine.dispatchGesture({ gesture: leftDown(), tab: "tab-1" });
    expect(codeOf(() => engine.moveTab({ tab: "tab-1", window: other.windowId }))).toBe("button_held");
    expect(codeOf(() => engine.moveTab({ tab: "tab-1", window: "new" }))).toBe("button_held");
    expect(move(engine, { tab: "tab-1", index: 1 })).toMatchObject({ windowId: "window-1", index: 1 });
    engine.dispatchGesture({ gesture: shiftDown(), tab: other.id });
    expect(codeOf(() => engine.moveTab({ tab: other.id, window: "window-1" }))).toBe("key_held");
    expect(strip(engine)).toEqual(["tab-2", "tab-1"]);
    expect(strip(engine, other.windowId)).toEqual([other.id]);
  });

  it("refuses neither index nor window, and a negative or fractional index, with invalid_argument", () => {
    const engine = oneWindow(2);
    expect(codeOf(() => engine.moveTab({ tab: "tab-2" }))).toBe("invalid_argument");
    expect(codeOf(() => engine.moveTab({ tab: "tab-2", index: -1 }))).toBe("invalid_argument");
    expect(codeOf(() => engine.moveTab({ tab: "tab-2", index: 1.5 }))).toBe("invalid_argument");
    expect(codeOf(() => engine.moveTab({ tab: "tab-404", index: 0 }))).toBe("no_such_tab");
  });
});

describe("pin and move over the socket", () => {
  it("carries pinTab and moveTab with their answers", async () => {
    const socketDir = mkdtempSync(join(tmpdir(), "antidetect-fake-pin-"));
    const socketPath = join(socketDir, "engine.sock");
    const server: net.Server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
    const client = await connectEngineClient(socketPath);
    try {
      await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/socket-pin" });
      const { tab } = await client.call("newTab", { window: false });
      expect((await client.call("pinTab", { tab: tab.id, pinned: true })).tab).toMatchObject({ id: tab.id, pinned: true, index: 0 });
      const moved = (await client.call("moveTab", { tab: tab.id, window: "new" })).tab;
      expect(moved).toMatchObject({ id: tab.id, pinned: true, index: 0, active: true });
      await expect(client.call("moveTab", { tab: tab.id, window: "window-99" })).rejects.toThrowError(/no open window window-99/);
    } finally {
      await client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(socketDir, { recursive: true, force: true });
    }
  });
});
