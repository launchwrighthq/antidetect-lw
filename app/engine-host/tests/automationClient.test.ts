import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FakeEngine,
  createEngineServer,
  makeHandlers,
  sampleDesktopConfig,
} from "@antidetect/fake-engine";
import { AutomationClient } from "../src/automationClient.ts";
import { connectIpcClient, type EngineClient } from "../src/ipcClient.ts";
import { EngineInputInjector } from "../src/input/engineInputInjector.ts";
import { RecordingInjector } from "../src/input/recordingInjector.ts";
import { distance, isMonotonic, maxPerpendicularDeviation, maxProjection, mulberry32 } from "./helpers.ts";

// Drive the reference fake engine over a real socket, through every IPC method,
// and confirm each human action records a human-shaped gesture and an engine
// event that carries humanInput true.
describe("AutomationClient against the fake engine", () => {
  let dir: string;
  let socketPath: string;
  let server: net.Server;
  let engine: FakeEngine;
  let client: EngineClient;
  let injector: RecordingInjector;
  let automation: AutomationClient;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-eh-"));
    socketPath = join(dir, "engine.sock");
    engine = new FakeEngine();
    server = await createEngineServer(makeHandlers(engine), socketPath);
    client = await connectIpcClient(socketPath);
    injector = new RecordingInjector();
    automation = new AutomationClient(client, injector, { random: mulberry32(42), pointerStart: { x: 5, y: 5 } });
  });

  afterEach(async () => {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it("launch sets a session the other methods need", async () => {
    const launched = await client.call("launch", {
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: join(dir, "profile"),
    });
    expect(launched.sessionId).toMatch(/^fake-session-/);
  });

  it("navigate, snapshot and screenshot read the page", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    expect((await automation.navigate("https://example.com/login")).url).toBe("https://example.com/login");

    const snapshot = await automation.snapshot();
    expect(snapshot.elements.map((element) => element.ref)).toEqual(["e1", "e2", "e3", "e4"]);

    expect((await automation.screenshot()).width).toBe(1920);
    expect((await automation.screenshot({ ref: "e3" })).width).toBe(120);
  });

  it("click shapes a human mouse path and records humanInput true", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com");
    await automation.snapshot();

    await automation.click("e3");

    expect(injector.pointerGestures).toHaveLength(1);
    const gesture = injector.pointerGestures[0]!;
    expect(gesture.kind).toBe("click");
    const start = { x: 5, y: 5 };
    const target = { x: 76, y: 140 };
    const last = gesture.path.at(-1)!;
    expect({ x: last.x, y: last.y }).toEqual(target);
    expect(maxPerpendicularDeviation(gesture.path, start, target)).toBeGreaterThan(2);
    expect(maxProjection(gesture.path, start, target)).toBeGreaterThan(distance(start, target) + 0.5);
    expect(isMonotonic(gesture.path)).toBe(true);

    const event = engine.inputEvents.at(-1);
    expect(event?.type).toBe("click");
    expect(event?.ref).toBe("e3");
    expect(event?.humanInput).toBe(true);
  });

  it("a direct click skips the injector and records humanInput false", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com");
    await automation.snapshot();

    await automation.click("e3", { humanInput: false });

    expect(injector.pointerGestures).toHaveLength(0);
    expect(engine.inputEvents.at(-1)?.humanInput).toBe(false);
  });

  it("hover moves the human path to the element", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com");
    await automation.snapshot();

    await automation.hover("e4");

    const gesture = injector.pointerGestures[0]!;
    expect(gesture.kind).toBe("hover");
    const last = gesture.path.at(-1)!;
    expect({ x: last.x, y: last.y }).toEqual({ x: 56, y: 188 });
    expect(engine.inputEvents.at(-1)?.type).toBe("hover");
    expect(engine.inputEvents.at(-1)?.humanInput).toBe(true);
  });

  it("type and press shape human key timing and reach the page", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com");
    await automation.snapshot();

    await automation.type("e2", "hello");
    await automation.press("e2", "Enter");

    expect(injector.keyGestures).toHaveLength(2);
    expect(injector.keyGestures[0]!.strokes).toHaveLength(5);
    expect(injector.keyGestures[0]!.strokes.every((stroke) => stroke.dwellMs >= 45 && stroke.dwellMs <= 100)).toBe(true);
    expect(injector.keyGestures[1]!.strokes).toHaveLength(1);

    const typeEvent = engine.inputEvents.find((event) => event.type === "type");
    expect(typeEvent?.humanInput).toBe(true);
    const pressEvent = engine.inputEvents.find((event) => event.type === "press");
    expect(pressEvent?.humanInput).toBe(true);

    const snapshot = await automation.snapshot();
    expect(snapshot.tree.children.find((node) => node.ref === "e2")?.value).toBe("hello");
  });

  it("scroll splits into human steps that reach the engine", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com");

    await automation.scroll(0, 360);

    expect(injector.scrollGestures).toHaveLength(1);
    const sumY = injector.scrollGestures[0]!.steps.reduce((total, step) => total + step.deltaY, 0);
    expect(sumY).toBeCloseTo(360, 5);
    const event = engine.inputEvents.at(-1);
    expect(event?.type).toBe("scroll");
    expect(event?.deltaY).toBe(360);
    expect(event?.humanInput).toBe(true);
  });

  it("readConsole and readNetwork return the navigation trace", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com/login");

    const messages = await automation.readConsole();
    expect(messages.some((message) => message.text.includes("example.com/login"))).toBe(true);
    const requests = await automation.readNetwork();
    expect(requests[0]?.url).toBe("https://example.com/login");
  });

  it("evaluate runs script and is kept separate from input", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    const result = await automation.evaluate("1 + 1");
    expect(result.kind).toBe("script");
    expect(result.ok).toBe(true);
    expect(engine.inputEvents).toHaveLength(0);
    expect(engine.evaluatedScripts).toEqual(["1 + 1"]);
  });

  it("readFingerprint returns the launched device surfaces", async () => {
    const config = sampleDesktopConfig();
    await client.call("launch", { deviceConfig: config, proxy: null, userDataDir: dir });
    expect(await automation.readFingerprint()).toEqual(config);
  });

  it("newTab passes foreground to the engine, which makes the tab active and default", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    const background = await automation.newTab({ url: "https://example.com/bg", window: false });
    expect(background).toMatchObject({ active: false, default: false });
    const front = await automation.newTab({ url: "https://example.com/front", window: false, foreground: true });
    expect(front).toMatchObject({ windowId: background.windowId, active: true, default: true });
    expect(engine.snapshot().url).toBe("https://example.com/front");
  });

  it("close ends the session", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    expect((await automation.close()).ok).toBe(true);
  });

  it("surfaces an engine error over IPC for an action on an unknown ref", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com");
    // humanInput false sends the call straight to the engine, which rejects the
    // unknown ref; the client surfaces the engine error.
    await expect(automation.click("missing", { humanInput: false })).rejects.toThrow(/no element missing/);
  });

  it("keyboardPress holds the modifiers around the key, so Control+a selects the field text", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com/form");
    await automation.keyboardPress("a", { modifiers: ["Control"] });
    expect(injector.keyGestures.at(-1)?.strokes).toEqual([expect.objectContaining({ key: "a", modifiers: ["Control"] })]);
    await automation.keyboardPress("Enter");
    expect(injector.keyGestures.at(-1)?.strokes[0]).not.toHaveProperty("modifiers");

    const inEngine = new AutomationClient(client, new EngineInputInjector(client, { touch: false }), { random: mulberry32(7) });
    await inEngine.click("e5");
    await inEngine.keyboardType("abc");
    await inEngine.keyboardPress("a", { modifiers: ["Control"] });
    await inEngine.keyboardType("x");
    const sent = engine.inputEvents.filter((event) => event.gesture?.type === "keys").map((event) => event.gesture);
    expect(sent).toContainEqual({ type: "keys", keys: { strokes: [expect.objectContaining({ key: "a", modifiers: ["Control"] })] } });
    expect((await automation.evaluate("document.querySelectorAll('input')[1].value")).json).toBe("x");
  });

  it("direct() sends the capture, history and window methods of the window synchronizer", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com/one");
    await automation.navigate("https://example.com/two");
    expect(await automation.direct("startInputCapture", {})).toEqual({ startedAt: expect.any(Number) });
    expect(await automation.direct("readInputEvents", { waitMs: 0 })).toEqual({ events: [], cursor: 0, truncated: false, capturing: true });
    expect(await automation.direct("stopInputCapture", {})).toEqual({ ok: true });
    expect(await automation.direct("goHistory", { action: "back" })).toEqual({ url: "https://example.com/one" });
    const bounds = { x: 0, y: 0, width: 960, height: 1040 };
    expect(await automation.direct("setWindowBounds", { bounds })).toEqual({ bounds, positioned: true });
    expect((await automation.direct("getWindowBounds", {})).bounds).toEqual(bounds);
  });

  it("direct() sends setOneWindow and the window state of one-window-in-engine spec 2.2 and 2.4", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    const barUrl = "http://127.0.0.1:4815/profile-bar?host=p1";
    expect(await automation.direct("setOneWindow", { enabled: true, barUrl, dock: "right", appId: "antidetect-lw-profiles" })).toEqual({
      enabled: true,
      onDesktop: true,
    });
    const bounds = { x: 10, y: 20, width: 900, height: 700 };
    await automation.direct("setWindowBounds", { bounds, state: "maximized" });
    expect(await automation.direct("getWindowBounds", {})).toMatchObject({ state: "maximized", minimized: false, restoredBounds: bounds });
  });

  it("refuses a human click on an unknown ref with no_such_ref", async () => {
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
    await automation.navigate("https://example.com");
    await expect(automation.click("missing")).rejects.toMatchObject({ code: "no_such_ref" });
  });
});
