// setOneWindow and the window events of one-window-in-engine spec 2.2 to 2.6 on the fake
// engine: the class and the child process.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONE_WINDOW_APP_ID, OFF_DESKTOP_SWITCH, UNKNOWN_METHOD_CODE } from "@antidetect/contracts";
import {
  connectEngineClient,
  fakeBarInput,
  fakeExiting,
  fakeOneWindow,
  fakeShowMain,
  fakeTabClose,
  fakeWindowClose,
  type EngineClient,
} from "../src/client.ts";
import { EXIT_DELAY_MS, FakeEngine } from "../src/fakeEngine.ts";
import { NO_ONE_WINDOW_SWITCH } from "../src/oneWindow.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { launchedOn } from "./support/engine.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));
const BAR_URL = "http://127.0.0.1:4815/profile-bar?host=p1";
const ENABLE = { enabled: true, barUrl: BAR_URL, dock: "bottom", appId: ONE_WINDOW_APP_ID } as const;
const RESTORED = { x: 100, y: 50, width: 1000, height: 700 };

describe("setOneWindow in process", () => {
  it("records the bar view, a dock change and the end, and answers onDesktop from the desktop presence", () => {
    const engine = launchedOn("https://example.com/");
    expect(engine.oneWindowRecord()).toEqual({ enabled: false, barUrl: null, dock: null, appId: null, calls: [] });
    expect(engine.setOneWindow(ENABLE)).toEqual({ enabled: true, onDesktop: true });
    engine.setDesktopPresence({ onDesktop: false });
    expect(engine.setOneWindow({ ...ENABLE, dock: "left" })).toEqual({ enabled: true, onDesktop: false });
    expect(engine.oneWindowRecord()).toMatchObject({ enabled: true, barUrl: BAR_URL, dock: "left", appId: ONE_WINDOW_APP_ID });
    expect(engine.setOneWindow({ enabled: false })).toEqual({ enabled: false, onDesktop: false });
    expect(engine.oneWindowRecord()).toEqual({
      enabled: false,
      barUrl: null,
      dock: null,
      appId: null,
      calls: [ENABLE, { ...ENABLE, dock: "left" }, { enabled: false }],
    });
  });

  it("answers onDesktop false for an engine that started off the desktop, and a new session keeps the state", () => {
    const engine = launchedOn("", { offDesktop: true });
    expect(engine.setOneWindow(ENABLE)).toEqual({ enabled: true, onDesktop: false });
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    expect(engine.oneWindowRecord()).toMatchObject({ enabled: true, calls: [ENABLE] });
  });

  it("refuses enabled true without barUrl, dock or appId, and a call before launch", () => {
    const engine = launchedOn("");
    const bad = [
      { enabled: "yes" },
      { enabled: true },
      { ...ENABLE, barUrl: "" },
      { ...ENABLE, dock: "middle" },
      { ...ENABLE, appId: undefined },
    ];
    for (const params of bad) {
      expect(() => engine.setOneWindow(params as never), JSON.stringify(params)).toThrowError(expect.objectContaining({ code: "invalid_params" }));
    }
    expect(engine.oneWindowRecord().calls).toEqual([]);
    expect(() => new FakeEngine().setOneWindow(ENABLE)).toThrowError(expect.objectContaining({ code: "not_launched" }));
  });

  it("acts as an older engine with withoutOneWindow: unknown_method", () => {
    const engine = launchedOn("", { withoutOneWindow: true });
    expect(() => engine.setOneWindow(ENABLE)).toThrowError(expect.objectContaining({ code: UNKNOWN_METHOD_CODE }));
  });
});

describe("window events in process", () => {
  it("puts windowClose, barInput and showMain in the bar ring with the keys off", async () => {
    const engine = launchedOn("", { now: () => 7000 });
    engine.fakeWindowClose();
    engine.fakeBarEvent("barInput", "token-1");
    engine.fakeBarEvent("barInput", undefined);
    engine.fakeBarEvent("showMain", "token-2");
    expect(await engine.readProfileBarKeys({})).toEqual({
      events: [
        { seq: 1, at: 7000, action: "windowClose", lastWindow: true },
        { seq: 2, at: 7000, action: "barInput", activationToken: "token-1" },
        { seq: 3, at: 7000, action: "barInput" },
        { seq: 4, at: 7000, action: "showMain", activationToken: "token-2" },
      ],
      cursor: 4,
    });
  });

  it("wakes a pending read with a window event", async () => {
    const engine = launchedOn("", { now: () => 7000 });
    const pending = engine.readProfileBarKeys({ waitMs: 5000 });
    engine.fakeWindowClose();
    expect((await pending).events).toEqual([{ seq: 1, at: 7000, action: "windowClose", lastWindow: true }]);
  });

  it("puts exiting in the ring, then calls exitProcess after the delay", async () => {
    vi.useFakeTimers();
    try {
      const exitProcess = vi.fn();
      const engine = launchedOn("", { now: () => 7000, exitProcess });
      engine.fakeExiting({ restoredBounds: RESTORED, state: "maximized" });
      expect((await engine.readProfileBarKeys({})).events).toEqual([
        { seq: 1, at: 7000, action: "exiting", restoredBounds: RESTORED, state: "maximized" },
      ]);
      expect(exitProcess).not.toHaveBeenCalled();
      vi.advanceTimersByTime(EXIT_DELAY_MS);
      expect(exitProcess).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a bad token, bad exiting params and a call before launch", async () => {
    const exitProcess = vi.fn();
    const engine = launchedOn("", { exitProcess });
    expect(() => engine.fakeBarEvent("barInput", 7)).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
    expect(() => engine.fakeExiting({ restoredBounds: { x: 0, y: 0, width: 0, height: 1 }, state: "normal" })).toThrowError(
      expect.objectContaining({ code: "invalid_argument" }),
    );
    expect(() => engine.fakeExiting({ restoredBounds: RESTORED, state: "minimized" as never })).toThrowError(
      expect.objectContaining({ code: "invalid_argument" }),
    );
    expect((await engine.readProfileBarKeys({})).events).toEqual([]);
    expect(() => new FakeEngine().fakeWindowClose()).toThrowError(expect.objectContaining({ code: "not_launched" }));
    expect(exitProcess).not.toHaveBeenCalled();
  });
});

describe("a close by the person with one or more normal windows", () => {
  function windowsOf(engine: FakeEngine): string[] {
    return [...new Set(engine.listTabs().tabs.map((tab) => tab.windowId))];
  }

  async function ringActions(engine: FakeEngine): Promise<string[]> {
    return (await engine.readProfileBarKeys({})).events.map((event) => event.action);
  }

  it("closes the second of two windows by its close button and reports nothing", async () => {
    const engine = launchedOn("https://example.com/");
    const first = engine.listTabs().tabs[0]!;
    const second = engine.newTab({ url: "https://example.org/", window: true }).tab;
    expect(windowsOf(engine)).toEqual([first.windowId, second.windowId]);
    engine.fakeWindowClose({ window: second.windowId });
    expect(windowsOf(engine)).toEqual([first.windowId]);
    expect(engine.listTabs().tabs.map((tab) => tab.id)).toEqual([first.id]);
    expect(await ringActions(engine)).toEqual([]);
  });

  it("as an older engine keeps the second of two windows and reports windowClose without lastWindow", async () => {
    const engine = launchedOn("https://example.com/");
    const first = engine.listTabs().tabs[0]!;
    const second = engine.newTab({ url: "https://example.org/", window: true }).tab;
    engine.fakeWindowClose({ window: second.windowId, olderEngine: true });
    expect(windowsOf(engine)).toEqual([first.windowId, second.windowId]);
    expect((await engine.readProfileBarKeys({})).events).toEqual([expect.objectContaining({ action: "windowClose" })]);
    expect((await engine.readProfileBarKeys({})).events[0]).not.toHaveProperty("lastWindow");
  });

  it("closes the second of two windows with its last tab and reports nothing", async () => {
    const engine = launchedOn("https://example.com/");
    const first = engine.listTabs().tabs[0]!;
    const second = engine.newTab({ url: "https://example.org/", window: true }).tab;
    engine.fakeTabClose({ tab: second.id });
    expect(windowsOf(engine)).toEqual([first.windowId]);
    expect(engine.listTabs().tabs.map((tab) => tab.id)).toEqual([first.id]);
    expect(await ringActions(engine)).toEqual([]);
  });

  it("keeps the only window on its close button and reports windowClose", async () => {
    const engine = launchedOn("https://example.com/");
    const before = engine.listTabs().tabs;
    engine.fakeWindowClose();
    expect(engine.listTabs().tabs).toEqual(before);
    expect(await ringActions(engine)).toEqual(["windowClose"]);
  });

  it("leaves a new tab page in the only window after its last tab and reports windowClose", async () => {
    const engine = launchedOn("https://example.com/");
    const only = engine.listTabs().tabs[0]!;
    engine.fakeTabClose({ tab: only.id });
    const after = engine.listTabs().tabs;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ windowId: only.windowId, url: "about:blank", active: true });
    expect(after[0]!.id).not.toBe(only.id);
    expect(await ringActions(engine)).toEqual(["windowClose"]);
  });

  it("closes a tab that is not the last one of its window and reports nothing", async () => {
    const engine = launchedOn("https://example.com/");
    const only = engine.listTabs().tabs[0]!;
    const added = engine.newTab({ url: "https://example.org/", window: false }).tab;
    engine.fakeTabClose({ tab: added.id });
    expect(engine.listTabs().tabs.map((tab) => tab.id)).toEqual([only.id]);
    expect(await ringActions(engine)).toEqual([]);
  });

  it("keeps the last window after the other one closed", async () => {
    const engine = launchedOn("https://example.com/");
    const first = engine.listTabs().tabs[0]!;
    const second = engine.newTab({ window: true }).tab;
    engine.fakeWindowClose({ window: first.windowId });
    engine.fakeWindowClose({ window: second.windowId });
    expect(windowsOf(engine)).toEqual([second.windowId]);
    expect(await ringActions(engine)).toEqual(["windowClose"]);
  });

  it("refuses an unknown window, a bad tab and a call before launch", () => {
    const engine = launchedOn("");
    expect(() => engine.fakeWindowClose({ window: "window-99" })).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
    expect(() => engine.fakeTabClose({ tab: 7 as never })).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
    expect(() => engine.fakeTabClose({ tab: "tab-99" })).toThrowError(expect.objectContaining({ code: "no_such_tab" }));
    expect(() => new FakeEngine().fakeTabClose({ tab: "tab-1" })).toThrowError(expect.objectContaining({ code: "not_launched" }));
  });
});

describe("one window in the fake engine process", () => {
  let dir: string;
  let socketPath: string;
  const children: ChildProcess[] = [];
  const clients: EngineClient[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "fake-engine-one-window-"));
    socketPath = join(dir, "engine.sock");
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) await client.close();
    for (const child of children.splice(0)) child.kill("SIGTERM");
    await rm(dir, { recursive: true, force: true });
  });

  async function start(switches: string[]): Promise<{ child: ChildProcess; client: EngineClient }> {
    const child = spawn(TSX, [MAIN, "--socket", socketPath, ...switches], { stdio: ["ignore", "pipe", "inherit"] });
    children.push(child);
    await new Promise<void>((resolve, reject) => {
      child.stdout?.on("data", (chunk: Buffer) => {
        if (chunk.toString().includes("listening")) resolve();
      });
      child.on("exit", (code) => reject(new Error(`fake engine exited with ${code}`)));
    });
    const client = await connectEngineClient(socketPath);
    clients.push(client);
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: join(dir, "profile") });
    return { child, client };
  }

  it("answers setOneWindow over the socket, and the helpers read the record and fill the ring", async () => {
    const { client } = await start([OFF_DESKTOP_SWITCH]);
    expect(await client.call("setOneWindow", ENABLE)).toEqual({ enabled: true, onDesktop: false });
    expect(await fakeOneWindow(socketPath)).toMatchObject({ enabled: true, barUrl: BAR_URL, dock: "bottom", calls: [ENABLE] });
    await fakeWindowClose(socketPath);
    await fakeBarInput(socketPath, "token-1");
    await fakeShowMain(socketPath);
    const { events } = await client.call("readProfileBarKeys", {});
    expect(events.map((event) => event.action)).toEqual(["windowClose", "barInput", "showMain"]);
    expect(events[1]).toMatchObject({ activationToken: "token-1" });
    expect(events[2]).not.toHaveProperty("activationToken");
  }, 30_000);

  it("closes a second window over the socket and keeps the only one", async () => {
    const { client } = await start([]);
    const second = (await client.call("newTab", { window: true })).tab;
    await fakeWindowClose(socketPath, second.windowId);
    const third = (await client.call("newTab", { window: true })).tab;
    await fakeTabClose(socketPath, third.id);
    const { tabs } = await client.call("listTabs", {});
    expect(new Set(tabs.map((tab) => tab.windowId)).size).toBe(1);
    expect((await client.call("readProfileBarKeys", {})).events).toEqual([]);
    await fakeTabClose(socketPath, tabs[0]!.id);
    await fakeWindowClose(socketPath);
    const { events } = await client.call("readProfileBarKeys", {});
    expect(events.map((event) => event.action)).toEqual(["windowClose", "windowClose"]);
  }, 30_000);

  it("answers unknown_method with the older-engine switch", async () => {
    const { client } = await start([NO_ONE_WINDOW_SWITCH]);
    await expect(client.call("setOneWindow", ENABLE)).rejects.toMatchObject({ code: UNKNOWN_METHOD_CODE });
  }, 30_000);

  it("gives the exiting event to a pending read, then ends the process with code 0", async () => {
    const { child, client } = await start([]);
    const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
    const pending = client.call("readProfileBarKeys", { waitMs: 10_000 });
    await fakeExiting(socketPath, RESTORED, "normal");
    expect((await pending).events).toEqual([expect.objectContaining({ action: "exiting", restoredBounds: RESTORED, state: "normal" })]);
    expect(await exited).toBe(0);
  }, 30_000);
});
