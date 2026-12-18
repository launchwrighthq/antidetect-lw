import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeviceConfig, PointerGesture } from "@antidetect/contracts";
import {
  FakeEngine,
  createEngineServer,
  makeHandlers,
  sampleDesktopConfig,
  sampleMobileConfig,
  type InputEvent,
} from "@antidetect/fake-engine";
import { AutomationClient } from "../src/automationClient.ts";
import { connectIpcClient, type EngineClient } from "../src/ipcClient.ts";
import { EngineInputInjector } from "../src/input/engineInputInjector.ts";
import { mulberry32 } from "./helpers.ts";

// mouseMove and clickAt over the real socket and the engine input injector,
// against the fake engine (python-client spec 2.4, 3.3). The fake engine
// answers the viewport script with the screen's avail size, and the client
// gets no viewport option, so the page answer decides.
describe("coordinate pointer actions on the fake engine", () => {
  const { screen } = sampleDesktopConfig();
  const viewport = { width: screen.availWidth, height: screen.availHeight };
  let dir: string;
  let server: net.Server;
  let engine: FakeEngine;
  let client: EngineClient;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-point-"));
    const socketPath = join(dir, "engine.sock");
    engine = new FakeEngine();
    server = await createEngineServer(makeHandlers(engine), socketPath);
    client = await connectIpcClient(socketPath);
  });

  afterEach(async () => {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  async function launch(deviceConfig: DeviceConfig): Promise<AutomationClient> {
    const touch = deviceConfig.navigator.userAgentData.mobile;
    await client.call("launch", { deviceConfig, proxy: null, userDataDir: join(dir, "profile") });
    await client.call("navigate", { url: "https://example.com" });
    const injector = new EngineInputInjector(client, { touch });
    return new AutomationClient(client, injector, { random: mulberry32(11), pointerStart: { x: 5, y: 5 }, touch });
  }

  function gestures(): InputEvent[] {
    return engine.inputEvents.filter((event) => event.type === "gesture");
  }

  function pointerOf(event: InputEvent | undefined): PointerGesture {
    if (event?.gesture?.type !== "pointer") throw new Error(`expected a pointer gesture, got ${JSON.stringify(event)}`);
    return event.gesture.pointer;
  }

  it("clickAt records one click gesture that ends on the point and lands on the element there", async () => {
    const automation = await launch(sampleDesktopConfig());
    await automation.clickAt({ x: 40, y: 135 });

    expect(gestures()).toHaveLength(1);
    const event = gestures()[0]!;
    const pointer = pointerOf(event);
    expect(pointer.kind).toBe("click");
    expect(pointer.button).toBe("left");
    expect(pointer.path.length).toBeGreaterThan(2);
    expect(pointer.path[0]).toMatchObject({ x: 5, y: 5 });
    expect(pointer.path.at(-1)).toMatchObject({ x: 40, y: 135 });
    expect(event.gesture).toMatchObject({ touch: false });
    // e3 (Submit) covers x 16 to 136 and y 120 to 160 on the fake page.
    expect(event.ref).toBe("e3");
  });

  it("clickAt and doubleClickAt carry the modifiers they are given, and leave an empty list out", async () => {
    const automation = await launch(sampleDesktopConfig());
    await automation.clickAt({ x: 40, y: 135 }, "left", { modifiers: ["Control", "Shift"] });
    await automation.doubleClickAt({ x: 40, y: 135 }, "left", { modifiers: ["Alt"] });
    await automation.clickAt({ x: 40, y: 135 }, "left", { modifiers: [] });
    expect(gestures().map((event) => pointerOf(event).modifiers)).toEqual([["Control", "Shift"], ["Alt"], undefined]);
  });

  it("clickAt sends the button it is given", async () => {
    const automation = await launch(sampleDesktopConfig());
    await automation.clickAt({ x: 300, y: 300 }, "right");
    expect(pointerOf(gestures()[0]).button).toBe("right");
  });

  it("mouseMove records a move gesture, and the next gesture starts at its end point", async () => {
    const automation = await launch(sampleDesktopConfig());
    await automation.mouseMove({ x: 600, y: 400 });
    await automation.clickAt({ x: 900, y: 50 });

    const [move, click] = gestures();
    expect(pointerOf(move).kind).toBe("move");
    expect(pointerOf(move).path.at(-1)).toMatchObject({ x: 600, y: 400 });
    expect(pointerOf(click).path[0]).toMatchObject({ x: 600, y: 400 });
    expect(pointerOf(click).path.at(-1)).toMatchObject({ x: 900, y: 50 });
  });

  it("pressAndHold moves to the point then holds the button on it for the duration", async () => {
    const automation = await launch(sampleDesktopConfig());
    await automation.pressAndHold({ x: 40, y: 135 }, 4000);

    const [move, hold] = gestures();
    expect(pointerOf(move).kind).toBe("move");
    expect(pointerOf(move).path.at(-1)).toMatchObject({ x: 40, y: 135 });
    const path = pointerOf(hold).path;
    expect(pointerOf(hold).kind).toBe("drag");
    expect(path[0]).toMatchObject({ x: 40, y: 135, offsetMs: 0 });
    expect(path.at(-1)).toMatchObject({ x: 40, y: 135, offsetMs: 4000 });
    // The pointer never strays more than a couple of pixels off the point while held.
    for (const sample of path) {
      expect(Math.abs(sample.x - 40)).toBeLessThanOrEqual(2);
      expect(Math.abs(sample.y - 135)).toBeLessThanOrEqual(2);
    }
  });

  it("on a touch profile pressAndHold taps and holds with no travel move", async () => {
    const automation = await launch(sampleMobileConfig());
    await automation.pressAndHold({ x: 200, y: 300 }, 3000);
    expect(gestures()).toHaveLength(1);
    const event = gestures()[0]!;
    expect(event.gesture).toMatchObject({ type: "pointer", touch: true, pointer: { kind: "drag" } });
    expect(pointerOf(event).path.at(-1)).toMatchObject({ x: 200, y: 300, offsetMs: 3000 });
  });

  it("on a touch profile doubleClickAt records one double tap at the point (agent-input-gaps spec 2.5)", async () => {
    const automation = await launch(sampleMobileConfig());
    await automation.doubleClickAt({ x: 200, y: 300 });
    expect(gestures()).toHaveLength(1);
    const event = gestures()[0]!;
    expect(event.gesture).toMatchObject({ type: "pointer", touch: true, pointer: { kind: "doubleClick" } });
    expect(pointerOf(event).path.at(-1)).toMatchObject({ x: 200, y: 300 });
    expect(pointerOf(event).modifiers).toBeUndefined();
  });

  it("dragBetween through waypoints reaches the fake engine as one drag with its modifiers", async () => {
    const automation = await launch(sampleDesktopConfig());
    await automation.dragBetween({ x: 20, y: 20 }, { x: 300, y: 200 }, "left", { via: [{ x: 100, y: 150 }], modifiers: ["Control"] });
    const drags = gestures().filter((event) => pointerOf(event).kind === "drag");
    expect(drags).toHaveLength(1);
    expect(pointerOf(drags[0]).modifiers).toEqual(["Control"]);
    expect(pointerOf(drags[0]).path.some((sample) => sample.x === 100 && sample.y === 150)).toBe(true);
  });

  it("a ref click after clickAt starts its path at the clickAt point", async () => {
    const automation = await launch(sampleDesktopConfig());
    await automation.clickAt({ x: 700, y: 500 });
    await automation.click("e3");
    expect(pointerOf(gestures()[1]).path[0]).toMatchObject({ x: 700, y: 500 });
  });

  it("accepts the viewport edges", async () => {
    const automation = await launch(sampleDesktopConfig());
    await automation.mouseMove({ x: 0, y: 0 });
    await automation.clickAt({ x: viewport.width, y: viewport.height });
    expect(gestures()).toHaveLength(2);
  });

  it("refuses a point outside the viewport with out_of_viewport and records no gesture", async () => {
    const automation = await launch(sampleDesktopConfig());
    await expect(automation.clickAt({ x: viewport.width + 1, y: 10 })).rejects.toMatchObject({ code: "out_of_viewport" });
    await expect(automation.clickAt({ x: 10, y: -0.5 })).rejects.toMatchObject({ code: "out_of_viewport" });
    await expect(automation.mouseMove({ x: -1, y: 10 })).rejects.toMatchObject({ code: "out_of_viewport" });
    await expect(automation.mouseMove({ x: 10, y: viewport.height + 1 })).rejects.toMatchObject({ code: "out_of_viewport" });
    expect(engine.inputEvents).toEqual([]);

    // A refused point does not move the pointer.
    await automation.clickAt({ x: 100, y: 100 });
    expect(pointerOf(gestures()[0]).path[0]).toMatchObject({ x: 5, y: 5 });
  });

  it("on a touch profile clickAt records a tap at the point", async () => {
    const automation = await launch(sampleMobileConfig());
    await automation.clickAt({ x: 200, y: 300 });

    expect(gestures()).toHaveLength(1);
    const event = gestures()[0]!;
    expect(event.gesture).toMatchObject({ type: "pointer", touch: true, pointer: { kind: "click" } });
    expect(pointerOf(event).path.at(-1)).toMatchObject({ x: 200, y: 300 });
  });

  it("on a touch profile mouseMove fails with hover_not_supported_on_touch and records nothing", async () => {
    const automation = await launch(sampleMobileConfig());
    await expect(automation.mouseMove({ x: 200, y: 300 })).rejects.toMatchObject({ code: "hover_not_supported_on_touch" });
    expect(engine.inputEvents).toEqual([]);
  });
});
