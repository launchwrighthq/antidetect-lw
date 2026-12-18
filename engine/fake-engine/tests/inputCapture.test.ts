import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INPUT_EVENT_RING_ENTRIES, type FakePersonInputParams } from "@antidetect/contracts";
import { FakeEngine, makeHandlers } from "../src/fakeEngine.ts";
import { createEngineServer } from "../src/server.ts";
import { connectEngineClient, fakePersonInput, type EngineClient } from "../src/client.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { launchedOn, sleep } from "./support/engine.ts";

// The leader capture of window-synchronizer spec 2.3 on the fake engine: the
// test-only fakePersonInput request fills the ring that readInputEvents reads.
type PersonInput = FakePersonInputParams["events"][number];

function keyDown(key: string, at: number): PersonInput {
  return { kind: "key", at, tab: "tab-1", type: "down", key, code: `Key${key.toUpperCase()}`, modifiers: [], text: key };
}

function click(at: number): PersonInput[] {
  const base = { at, tab: "tab-1", x: 76, y: 140, button: "left" as const, buttons: 1, clickCount: 1, modifiers: [], pointerType: "mouse" as const, frameId: "f1" };
  return [
    { kind: "pointer", type: "down", ...base, target: null },
    { kind: "pointer", type: "up", ...base, buttons: 0, at: at + 80 },
  ];
}

describe("input capture in process", () => {
  it("returns appended events in order with seq from 1, and a cursor read takes the rest", async () => {
    const engine = launchedOn("https://example.com/");
    expect(engine.startInputCapture()).toEqual({ startedAt: expect.any(Number) });
    expect(engine.appendPersonInput([...click(1000), keyDown("h", 1200), keyDown("i", 1300)])).toEqual({ cursor: 4 });
    const first = await engine.readInputEvents({ limit: 3 });
    expect(first.events.map((event) => [event.seq, event.kind])).toEqual([[1, "pointer"], [2, "pointer"], [3, "key"]]);
    expect(first).toMatchObject({ cursor: 3, truncated: false, capturing: true });
    const rest = await engine.readInputEvents({ since: first.cursor });
    expect(rest.events).toEqual([{ ...keyDown("i", 1300), seq: 4 }]);
  });

  it("fails a read before any start with capture_not_started, and waitMs out of range with invalid_argument", async () => {
    const engine = launchedOn("https://example.com/");
    await expect(engine.readInputEvents({})).rejects.toMatchObject({ code: "capture_not_started" });
    expect(() => engine.appendPersonInput([keyDown("a", 1)])).toThrowError(expect.objectContaining({ code: "capture_not_started" }));
    engine.startInputCapture();
    await expect(engine.readInputEvents({ waitMs: 30001 })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(engine.readInputEvents({ waitMs: -1 })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("a restart clears the ring, and a stop ends a waiting read at once with capturing false", async () => {
    const engine = launchedOn("https://example.com/");
    engine.startInputCapture();
    engine.appendPersonInput([keyDown("a", 1)]);
    engine.startInputCapture();
    expect((await engine.readInputEvents({})).events).toEqual([]);
    const started = Date.now();
    const waiting = engine.readInputEvents({ since: 1, waitMs: 20000 });
    engine.stopInputCapture();
    expect(await waiting).toMatchObject({ events: [], capturing: false });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("marks truncated when the ring of 2,000 events overflows", async () => {
    const engine = launchedOn("https://example.com/");
    engine.startInputCapture();
    const events = Array.from({ length: INPUT_EVENT_RING_ENTRIES + 5 }, (_, index) => keyDown("x", index));
    engine.appendPersonInput(events);
    const read = await engine.readInputEvents({ limit: 2000 });
    expect(read.truncated).toBe(true);
    expect(read.events[0]?.seq).toBe(6);
    expect(read.events).toHaveLength(INPUT_EVENT_RING_ENTRIES);
    expect((await engine.readInputEvents({ since: 5 })).truncated).toBe(false);
  });
});

describe("input capture over the socket", () => {
  let dir: string;
  let socketPath: string;
  let server: net.Server;
  let client: EngineClient;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-fake-input-"));
    socketPath = join(dir, "engine.sock");
    server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
    client = await connectEngineClient(socketPath);
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/socket-input" });
    await client.call("navigate", { url: "https://example.com/" });
  });

  afterEach(async () => {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it("answers a waiting read as soon as fakePersonInput lands an event", async () => {
    await client.call("startInputCapture", {});
    const waiting = client.call("readInputEvents", { waitMs: 20000 });
    await sleep(50);
    expect(await fakePersonInput(socketPath, click(5000))).toEqual({ cursor: 2 });
    const read = await waiting;
    expect(read.events.map((event) => event.kind)).toEqual(["pointer", "pointer"]);
    expect(read.cursor).toBe(2);
  });

  it("a read with waitMs 2,000 and no event answers after about 2 s, while listTabs answers meanwhile", async () => {
    await client.call("startInputCapture", {});
    const started = Date.now();
    const waiting = client.call("readInputEvents", { waitMs: 2000 }).then((result) => ({ result, at: Date.now() - started }));
    const tabs = await client.call("listTabs", {});
    const tabsAt = Date.now() - started;
    expect(tabs.tabs).toHaveLength(1);
    expect(tabsAt).toBeLessThan(1500);
    const { result, at } = await waiting;
    expect(result).toMatchObject({ events: [], cursor: 0, capturing: true });
    expect(at).toBeGreaterThanOrEqual(1950);
    expect(at).toBeLessThan(6000);
  });

  it("a disconnect of the connection that started the capture stops it", async () => {
    const owner = await connectEngineClient(socketPath);
    await owner.call("startInputCapture", {});
    await fakePersonInput(socketPath, [keyDown("a", 1)]);
    expect((await client.call("readInputEvents", {})).capturing).toBe(true);
    await owner.close();
    for (let index = 0; index < 50 && (await client.call("readInputEvents", {})).capturing; index += 1) await sleep(20);
    const read = await client.call("readInputEvents", {});
    expect(read).toMatchObject({ capturing: false, cursor: 1 });
    await expect(fakePersonInput(socketPath, [keyDown("b", 2)])).rejects.toMatchObject({ code: "capture_not_started" });
  });

  it("answers unknown_method for a name outside the contract, and checks a read over the socket", async () => {
    await expect(client.call("noSuchMethod" as "listTabs", {})).rejects.toMatchObject({ code: "unknown_method" });
    await expect(client.call("readInputEvents", {})).rejects.toMatchObject({ code: "capture_not_started" });
    await expect(client.call("readInputEvents", { waitMs: 30001 })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});
