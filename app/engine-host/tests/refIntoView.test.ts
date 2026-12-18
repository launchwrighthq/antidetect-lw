import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeEngine, createEngineServer, makeHandlers, sampleDesktopConfig } from "@antidetect/fake-engine";
import { AutomationClient } from "../src/automationClient.ts";
import { connectIpcClient, type EngineClient } from "../src/ipcClient.ts";
import { EngineInputInjector } from "../src/input/engineInputInjector.ts";
import { RecordingInjector } from "../src/input/recordingInjector.ts";
import { aimPoint, wheelDelta } from "../src/input/viewportTarget.ts";
import { mulberry32 } from "./helpers.ts";

const VIEWPORT = { width: 1920, height: 1040 };

describe("aimPoint and wheelDelta", () => {
  it("aims at the middle of a box the viewport shows in full", () => {
    const box = { x: 16, y: 120, width: 120, height: 40 };
    expect(aimPoint(box, VIEWPORT, "visible")).toEqual({ x: 76, y: 140 });
    expect(aimPoint(box, VIEWPORT, "center")).toEqual({ x: 76, y: 140 });
    expect(wheelDelta(box, VIEWPORT, "visible")).toEqual({ deltaX: 0, deltaY: 0 });
  });

  it("gives no point for a box below the viewport, and a wheel delta that centres it", () => {
    const box = { x: 16, y: 2400, width: 120, height: 40 };
    expect(aimPoint(box, VIEWPORT, "visible")).toBeNull();
    expect(wheelDelta(box, VIEWPORT, "visible")).toEqual({ deltaX: 0, deltaY: 2400 + 20 - 520 });
  });

  it("aims a human pointer at the shown part of a cut box, and a direct call at the whole box", () => {
    const box = { x: 16, y: 900, width: 400, height: 600 };
    expect(aimPoint(box, VIEWPORT, "visible")).toEqual({ x: 216, y: 970 });
    expect(aimPoint(box, VIEWPORT, "center")).toBeNull();
    expect(wheelDelta(box, VIEWPORT, "center")).toEqual({ deltaX: 0, deltaY: 1200 - 520 });
  });

  it("treats a strip thinner than 16 px at the edge as not shown", () => {
    expect(aimPoint({ x: 16, y: 1030, width: 120, height: 40 }, VIEWPORT, "visible")).toBeNull();
    expect(aimPoint({ x: 16, y: 1020, width: 120, height: 40 }, VIEWPORT, "visible")).toEqual({ x: 76, y: 1030 });
  });

  it("aims at an empty box inside the viewport, as before", () => {
    expect(aimPoint({ x: 0, y: 0, width: 0, height: 0 }, VIEWPORT, "visible")).toEqual({ x: 0, y: 0 });
  });
});

describe("a ref action brings its element into view", () => {
  let dir: string;
  let server: net.Server;
  let engine: FakeEngine;
  let client: EngineClient;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-into-view-"));
    const socketPath = join(dir, "engine.sock");
    engine = new FakeEngine();
    server = await createEngineServer(makeHandlers(engine), socketPath);
    client = await connectIpcClient(socketPath);
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
  });

  afterEach(async () => {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  function automationWith(injector: RecordingInjector | EngineInputInjector): AutomationClient {
    return new AutomationClient(client, injector, { random: mulberry32(7), pointerStart: { x: 5, y: 5 }, sleep: async () => {} });
  }

  it("a human click on a button below the viewport wheels to it, then the click lands on it", async () => {
    const automation = automationWith(new EngineInputInjector(client, { touch: false }));
    await automation.navigate("https://example.com/long");
    expect((await automation.snapshot()).elements.find((element) => element.ref === "e5")?.box.y).toBe(2400);

    await automation.click("e5");

    const gestures = engine.inputEvents.filter((event) => event.type === "gesture");
    expect(gestures.map((event) => event.gesture?.type)).toEqual(["scroll", "pointer"]);
    expect(gestures[1]?.ref).toBe("e5");
    const box = (await automation.snapshot()).elements.find((element) => element.ref === "e5")!.box;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(VIEWPORT.height);
  });

  it("a direct click on a button below the viewport scrolls the page first", async () => {
    const automation = automationWith(new RecordingInjector());
    await automation.navigate("https://example.com/long");

    await automation.click("e5", { humanInput: false });

    const [scroll, click] = engine.inputEvents.slice(-2);
    expect(scroll).toMatchObject({ type: "scroll", humanInput: false });
    expect(scroll?.deltaY).toBeGreaterThan(0);
    expect(click).toMatchObject({ type: "click", ref: "e5", humanInput: false });
  });

  it("a human click on a shown button turns no wheel", async () => {
    const injector = new RecordingInjector();
    const automation = automationWith(injector);
    await automation.navigate("https://example.com/long");

    await automation.click("e3");

    expect(injector.scrollGestures).toHaveLength(0);
    expect(injector.pointerGestures.at(-1)?.path.at(-1)).toMatchObject({ x: 76, y: 140 });
  });

  it("fails with out_of_viewport when the wheel cannot bring the element into view", async () => {
    const automation = automationWith(new EngineInputInjector(client, { touch: false }));
    await automation.navigate("https://example.com/long");

    await expect(automation.click("e6")).rejects.toMatchObject({ code: "out_of_viewport" });
    expect(engine.inputEvents.some((event) => event.type === "click")).toBe(false);
  });

  it("a human scroll with a ref moves the pointer over the element before the wheel turns", async () => {
    const injector = new RecordingInjector();
    const automation = automationWith(injector);
    await automation.navigate("https://example.com");

    await automation.scroll(0, 300, { ref: "e3" });

    expect(injector.pointerGestures).toHaveLength(1);
    expect(injector.pointerGestures[0]!.kind).toBe("move");
    expect(injector.pointerGestures[0]!.path.at(-1)).toMatchObject({ x: 76, y: 140 });
    expect(injector.scrollGestures).toHaveLength(1);
    expect(engine.inputEvents.at(-1)).toMatchObject({ type: "scroll", ref: "e3", humanInput: true });
  });

  it("a human scroll moves the page once, not once per gesture and once per call", async () => {
    const automation = automationWith(new EngineInputInjector(client, { touch: false }));
    await automation.navigate("https://example.com/long");

    await automation.scroll(0, 300);

    const box = (await automation.snapshot()).elements.find((element) => element.ref === "e5")!.box;
    expect(box.y).toBe(2100);
  });
});
