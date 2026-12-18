// Tab.pin, unpin and move against the stub daemon and the fake tab strip (tab pin spec D13).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AntidetectError, ButtonHeld, Client, type Tab } from "../../src/index.ts";
import { FakeSession } from "../../src/testing.ts";
import { StubDaemon } from "./stub_daemon.ts";

const TOOLS = "/api/profiles/p1/tools/";
const TAB = { id: "t1", url: "about:blank", title: "", windowId: "w1", active: true, default: true };
const EXTENSION = "a".repeat(32);

describe("Tab against the stub daemon", () => {
  let stub: StubDaemon;
  let client: Client;
  let tab: Tab;

  beforeEach(async () => {
    stub = await StubDaemon.start();
    client = new Client({ baseUrl: stub.url });
    stub.running("p1");
    tab = await (await client.open("p1")).tab("t1");
  });

  afterEach(async () => {
    await stub.close();
  });

  function stripCalls(): [string, unknown][] {
    return stub.requests.flatMap((request) => {
      const tool = request.url.slice(TOOLS.length);
      return request.url.startsWith(TOOLS) && ["pin_tab", "unpin_tab", "move_tab"].includes(tool) ? [[tool, JSON.parse(request.body.toString())] as [string, unknown]] : [];
    });
  }

  it("reads a tab without the fields as unpinned with no index", () => {
    expect([tab.pinned, tab.index]).toEqual([false, null]);
  });

  it("sends the tab id and returns the new state", async () => {
    stub.tool("p1", "pin_tab", { body: { tab: { ...TAB, pinned: true, index: 0 } } });
    stub.tool("p1", "unpin_tab", { body: { tab: { ...TAB, pinned: false, index: 2 } } });
    stub.tool("p1", "move_tab", { body: { tab: { ...TAB, windowId: "w2", index: 1 } } });
    const pinned = await tab.pin();
    const unpinned = await tab.unpin();
    const moved = await tab.move({ index: 1, window: "w2" });
    expect([pinned.pinned, pinned.index]).toEqual([true, 0]);
    expect([unpinned.pinned, unpinned.index]).toEqual([false, 2]);
    expect([moved.windowId, moved.index, moved.id]).toEqual(["w2", 1, "t1"]);
    expect([tab.pinned, tab.index]).toEqual([false, null]);
    expect(stripCalls()).toEqual([
      ["pin_tab", { tab: "t1" }],
      ["unpin_tab", { tab: "t1" }],
      ["move_tab", { tab: "t1", index: 1, window: "w2" }],
    ]);
  });

  it("sends only the given move arguments", async () => {
    stub.tool("p1", "move_tab", { body: { tab: { ...TAB, index: 0 } } });
    await tab.move({ index: 0 });
    await tab.move({ window: "new" });
    expect(stripCalls().map(([, body]) => body)).toEqual([{ tab: "t1", index: 0 }, { tab: "t1", window: "new" }]);
  });

  it("throws TypeError for a move with neither index nor window before any call", async () => {
    await expect(tab.move({})).rejects.toThrow(new TypeError("move needs index, window or both"));
    const [fakeTab] = await new FakeSession().tabs();
    await expect(fakeTab!.move({})).rejects.toBeInstanceOf(TypeError);
    expect(stripCalls()).toEqual([]);
  });

  it("maps an engine error to its code", async () => {
    stub.tool("p1", "move_tab", { status: 422, body: { code: "no_such_window", message: "no window w9" } });
    await expect(tab.move({ window: "w9" })).rejects.toMatchObject({ code: "no_such_window" });
  });
});

async function places(fake: FakeSession): Promise<unknown[]> {
  return (await fake.tabs()).map((tab) => [tab.id, tab.windowId, tab.index, tab.pinned, tab.active]);
}

/** window-1 with tab-1 to tab-4, tab-1 and tab-2 pinned, tab-1 active. */
async function stripOfFour(): Promise<FakeSession> {
  const fake = new FakeSession();
  for (let opened = 0; opened < 3; opened += 1) await fake.newTab({ window: false });
  const [first, second] = await fake.tabs();
  await first!.pin();
  await second!.pin();
  return fake;
}

describe("FakeSession tab strip", () => {
  it("pins to the end of the pinned tabs and unpins after them", async () => {
    const fake = await stripOfFour();
    expect((await (await fake.tab("tab-4")).pin()).index).toBe(2);
    expect((await (await fake.tab("tab-1")).unpin()).index).toBe(2);
    expect((await fake.tabs()).map((tab) => [tab.id, tab.index, tab.pinned])).toEqual([
      ["tab-2", 0, true],
      ["tab-4", 1, true],
      ["tab-1", 2, false],
      ["tab-3", 3, false],
    ]);
  });

  it("leaves a tab already in the asked state in place", async () => {
    const fake = await stripOfFour();
    expect((await (await fake.tab("tab-1")).pin()).index).toBe(0);
    expect((await (await fake.tab("tab-4")).unpin()).index).toBe(3);
  });

  it("clamps a move to the zone of the pinned state", async () => {
    const fake = await stripOfFour();
    expect((await (await fake.tab("tab-4")).move({ index: 0 })).index).toBe(2);
    expect((await (await fake.tab("tab-3")).move({ index: 99 })).index).toBe(3);
    expect((await (await fake.tab("tab-1")).move({ index: 99 })).index).toBe(1);
    expect((await (await fake.tab("tab-1")).move({ window: "window-1" })).index).toBe(1);
  });

  it("moves a tab into another window in the background and closes the empty window", async () => {
    const fake = new FakeSession();
    const other = await fake.newTab();
    const moved = await (await fake.tab("tab-1")).move({ index: 0, window: other.windowId });
    expect([moved.id, moved.windowId, moved.index, moved.active]).toEqual(["tab-1", "window-2", 0, false]);
    expect(await places(fake)).toEqual([
      ["tab-1", "window-2", 0, false, false],
      ["tab-2", "window-2", 1, false, true],
    ]);
  });

  it("keeps the pinned state in another window", async () => {
    const fake = new FakeSession();
    await fake.newTab({ window: false });
    const other = await fake.newTab();
    const moved = await (await (await fake.tab("tab-2")).pin()).move({ window: other.windowId });
    expect([moved.windowId, moved.index, moved.pinned]).toEqual(["window-2", 0, true]);
    expect((await fake.tab("tab-1")).active).toBe(true);
  });

  it("opens a new window for a tab and keeps an only tab in place", async () => {
    const fake = new FakeSession();
    await fake.newTab({ window: false });
    const moved = await (await fake.tab("tab-2")).move({ window: "new" });
    expect([moved.windowId, moved.index, moved.active]).toEqual(["window-2", 0, true]);
    const again = await (await fake.tab("tab-2")).move({ window: "new" });
    expect(again.windowId).toBe("window-2");
    expect(await places(fake)).toEqual([
      ["tab-1", "window-1", 0, false, true],
      ["tab-2", "window-2", 0, false, true],
    ]);
  });

  it("refuses a surface, an unknown window and a bad index", async () => {
    const fake = new FakeSession();
    fake.extensionAutomation = true;
    fake.addExtension(EXTENSION);
    const popup = (await fake.clickExtensionAction(EXTENSION))!;
    expect([popup.pinned, popup.index]).toEqual([false, null]);
    const tab = await fake.tab("tab-1");
    for (const [call, code] of [
      [() => popup.pin(), "not_normal_window"],
      [() => tab.move({ window: "window-9" }), "no_such_window"],
      [() => tab.move({ index: -1 }), "invalid_argument"],
    ] as const) {
      const caught = await call().catch((error: unknown) => error);
      expect(caught).toBeInstanceOf(AntidetectError);
      expect((caught as AntidetectError).code).toBe(code);
    }
  });

  it("refuses a move out of the window while a button is held", async () => {
    const fake = new FakeSession();
    await fake.newTab();
    const tab = await fake.tab("tab-1");
    await tab.mouse.down({ x: 1, y: 1 });
    const before = await places(fake);
    await expect(tab.move({ window: "window-2" })).rejects.toBeInstanceOf(ButtonHeld);
    expect(await places(fake)).toEqual(before);
    expect((await tab.move({ index: 0 })).index).toBe(0);
  });
});
