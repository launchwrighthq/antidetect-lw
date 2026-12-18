import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FakePersonInputParams, KeyModifier } from "@antidetect/contracts";
import { FakeEngine, makeHandlers } from "../src/fakeEngine.ts";
import { PROFILE_BAR_KEY_RING_ENTRIES } from "../src/profileBarKeys.ts";
import { createEngineServer } from "../src/server.ts";
import { connectEngineClient, fakePersonInput, type EngineClient } from "../src/client.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { launchedOn, sleep } from "./support/engine.ts";

// activateWindow and the reserved keys of the profile bar (one-window spec D5 and D9).
type PersonInput = FakePersonInputParams["events"][number];

const CONTROL_ALT: KeyModifier[] = ["Control", "Alt"];

function key(name: string, type: "down" | "up", modifiers: KeyModifier[] = CONTROL_ALT, extra: object = {}): PersonInput {
  return { kind: "key", at: 1, tab: "tab-1", type, key: name, code: name, modifiers, text: "", ...extra };
}

function press(name: string, modifiers: KeyModifier[] = CONTROL_ALT): PersonInput[] {
  return [key(name, "down", modifiers), key(name, "up", modifiers)];
}

function barEngine(): FakeEngine {
  const engine = launchedOn("https://example.com/", { now: () => 5000 });
  engine.setProfileBarKeys({ enabled: true });
  return engine;
}

describe("activateWindow", () => {
  it("records the window of the default tab or the named window, and answers activated true", () => {
    const engine = launchedOn("https://example.com/");
    const { tab } = engine.newTab({ url: "https://example.com/two" });
    expect(engine.activeWindowId).toBeNull();
    expect(engine.activateWindow({ window: "window-1" })).toEqual({ activated: true });
    expect(engine.activeWindowId).toBe("window-1");
    expect(engine.activateWindow()).toEqual({ activated: true });
    expect(engine.activeWindowId).toBe(tab.windowId);
  });

  it("refuses an unknown window as invalid_argument, and a new session forgets the window", () => {
    const engine = launchedOn("https://example.com/");
    expect(() => engine.activateWindow({ window: "window-9" })).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
    engine.activateWindow();
    engine.launch({ deviceConfig: engine.readFingerprint(), proxy: null, userDataDir: "/tmp/p1" });
    expect(engine.activeWindowId).toBeNull();
  });

  it("records the activation token, refuses a token that is not a string, and a new session forgets it", () => {
    const engine = launchedOn("https://example.com/");
    expect(engine.lastActivationToken).toBeNull();
    expect(engine.activateWindow({ token: "gnome-token-1" })).toEqual({ activated: true });
    expect(engine.lastActivationToken).toBe("gnome-token-1");
    engine.activateWindow();
    expect(engine.lastActivationToken).toBe("gnome-token-1");
    expect(() => engine.activateWindow({ token: 7 as unknown as string })).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
    expect(engine.lastActivationToken).toBe("gnome-token-1");
    engine.launch({ deviceConfig: engine.readFingerprint(), proxy: null, userDataDir: "/tmp/p1" });
    expect(engine.lastActivationToken).toBeNull();
  });
});

describe("profile bar keys in process", () => {
  it("turns the reserved keys into bar events with no input capture, and the page gets none", async () => {
    const engine = barEngine();
    const before = engine.inputEvents.length;
    expect(engine.appendPersonInput([...press("1"), ...press("9"), ...press("PageDown"), ...press("PageUp")])).toEqual({ cursor: 0 });
    const read = await engine.readProfileBarKeys({});
    expect(read).toEqual({
      events: [
        { seq: 1, at: 5000, action: "index", index: 1 },
        { seq: 2, at: 5000, action: "index", index: 9 },
        { seq: 3, at: 5000, action: "next" },
        { seq: 4, at: 5000, action: "previous" },
      ],
      cursor: 4,
    });
    expect(engine.inputEvents).toHaveLength(before);
    expect((await engine.readProfileBarKeys({ since: 2 })).events.map((event) => event.seq)).toEqual([3, 4]);
  });

  it("sends every other key to the input ring, and a reserved key to the bar ring only", async () => {
    const engine = barEngine();
    engine.startInputCapture();
    const others = [
      key("a", "down", []),
      key("3", "down", ["Control", "Alt", "Shift"]),
      key("4", "down", ["Control", "Alt", "Meta"]),
      key("5", "down", ["Control"]),
      key("0", "down"),
      key("Home", "down"),
    ];
    engine.appendPersonInput([others[0]!, ...press("2"), ...others.slice(1)]);
    const input = await engine.readInputEvents({});
    expect(input.events.map((event) => (event.kind === "key" ? event.key : event.kind))).toEqual(["a", "3", "4", "5", "0", "Home"]);
    expect((await engine.readProfileBarKeys({})).events).toEqual([{ seq: 1, at: 5000, action: "index", index: 2 }]);
  });

  it("gives no event for a held key that repeats, or for a down that carries repeat", async () => {
    const engine = barEngine();
    engine.appendPersonInput([key("1", "down"), key("1", "down"), key("1", "down"), key("1", "up")]);
    engine.appendPersonInput([key("PageDown", "down", CONTROL_ALT, { repeat: true })]);
    engine.appendPersonInput(press("1"));
    expect((await engine.readProfileBarKeys({})).events.map((event) => [event.seq, event.action])).toEqual([
      [1, "index"],
      [2, "index"],
    ]);
  });

  it("with the flag off, passes the keys on as before and needs a running capture", async () => {
    const engine = launchedOn("https://example.com/");
    expect(() => engine.appendPersonInput(press("1"))).toThrowError(expect.objectContaining({ code: "capture_not_started" }));
    engine.startInputCapture();
    expect(engine.appendPersonInput(press("1"))).toEqual({ cursor: 2 });
    expect((await engine.readProfileBarKeys({})).events).toEqual([]);
    engine.setProfileBarKeys({ enabled: true });
    expect(engine.setProfileBarKeys({ enabled: false })).toEqual({ enabled: false });
    engine.appendPersonInput(press("PageUp"));
    expect((await engine.readInputEvents({})).cursor).toBe(4);
    expect((await engine.readProfileBarKeys({})).events).toEqual([]);
  });

  it("refuses a mixed batch with no capture before any event lands", async () => {
    const engine = barEngine();
    expect(() => engine.appendPersonInput([...press("1"), key("a", "down", [])])).toThrowError(
      expect.objectContaining({ code: "capture_not_started" }),
    );
    expect((await engine.readProfileBarKeys({})).events).toEqual([]);
  });

  it("keeps the last 64 events", async () => {
    const engine = barEngine();
    const extra = 6;
    for (let index = 0; index < PROFILE_BAR_KEY_RING_ENTRIES + extra; index += 1) engine.appendPersonInput(press("PageDown"));
    const read = await engine.readProfileBarKeys({});
    expect(read.events).toHaveLength(PROFILE_BAR_KEY_RING_ENTRIES);
    expect(read.events[0]?.seq).toBe(extra + 1);
    expect(read.cursor).toBe(PROFILE_BAR_KEY_RING_ENTRIES + extra);
  });

  it("refuses a bad flag and waitMs out of 0 to 30000 as invalid_argument", async () => {
    const engine = barEngine();
    expect(() => engine.setProfileBarKeys({ enabled: "yes" as unknown as boolean })).toThrowError(
      expect.objectContaining({ code: "invalid_argument" }),
    );
    await expect(engine.readProfileBarKeys({ waitMs: 30001 })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(engine.readProfileBarKeys({ waitMs: -1 })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("a new session turns the flag off, empties the ring, restarts seq and ends a waiting read", async () => {
    const engine = barEngine();
    engine.appendPersonInput(press("1"));
    const started = Date.now();
    const waiting = engine.readProfileBarKeys({ since: 1, waitMs: 20000 });
    engine.launch({ deviceConfig: engine.readFingerprint(), proxy: null, userDataDir: "/tmp/p1" });
    expect(await waiting).toEqual({ events: [], cursor: 1 });
    expect(Date.now() - started).toBeLessThan(1000);
    engine.startInputCapture();
    engine.appendPersonInput(press("1"));
    expect((await engine.readProfileBarKeys({})).events).toEqual([]);
    engine.setProfileBarKeys({ enabled: true });
    engine.appendPersonInput(press("2"));
    expect((await engine.readProfileBarKeys({})).events.map((event) => event.seq)).toEqual([1]);
  });
});

describe("profile bar over the socket", () => {
  let dir: string;
  let socketPath: string;
  let server: net.Server;
  let client: EngineClient;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-fake-bar-"));
    socketPath = join(dir, "engine.sock");
    server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
    client = await connectEngineClient(socketPath);
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/socket-bar" });
    await client.call("navigate", { url: "https://example.com/" });
  });

  afterEach(async () => {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it("answers activateWindow with a token and setProfileBarKeys, and refuses an unknown window or a bad token", async () => {
    expect(await client.call("activateWindow", {})).toEqual({ activated: true });
    await expect(client.call("activateWindow", { window: "window-9" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await client.call("activateWindow", { token: "gnome-token-2" })).toEqual({ activated: true });
    await expect(client.call("activateWindow", { token: 1 as unknown as string })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await client.call("setProfileBarKeys", { enabled: true })).toEqual({ enabled: true });
  });

  it("answers a waiting read when a reserved key lands, while listTabs answers meanwhile", async () => {
    await client.call("setProfileBarKeys", { enabled: true });
    const waiting = client.call("readProfileBarKeys", { waitMs: 20000 });
    expect((await client.call("listTabs", {})).tabs).toHaveLength(1);
    await sleep(50);
    await fakePersonInput(socketPath, press("3"));
    const read = await waiting;
    expect(read.events).toEqual([{ seq: 1, at: expect.any(Number), action: "index", index: 3 }]);
    expect(read.cursor).toBe(1);
  });

  it("a read with waitMs 1,000 and no event answers after about 1 s with the cursor of since", async () => {
    const started = Date.now();
    const read = await client.call("readProfileBarKeys", { since: 0, waitMs: 1000 });
    expect(read).toEqual({ events: [], cursor: 0 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(950);
  });
});
