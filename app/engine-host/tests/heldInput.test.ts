// The held button and key methods, insertText and the two-finger gestures of
// agent-input-gaps spec 2.8 to 2.10 and 2.14 on the automation client. A stub
// engine answers the viewport script with 1280 x 720, the visual viewport script
// with 1280 x 720 at the page scale a test sets, and the focus script with the
// focus kind a test sets.

import { describe, expect, it } from "vitest";
import type { EngineMethod, EvaluateParams, MouseSample, Point } from "@antidetect/contracts";
import { FakeEngine, makeHandlers, sampleDesktopConfig } from "@antidetect/fake-engine";
import { AutomationClient } from "../src/automationClient.ts";
import { FOCUSED_EDITABLE_SCRIPT } from "../src/focusedEditable.ts";
import type { EngineClient } from "../src/ipcClient.ts";
import { EngineInputInjector } from "../src/input/engineInputInjector.ts";
import { RecordingInjector } from "../src/input/recordingInjector.ts";
import { distance, mulberry32 } from "./helpers.ts";

interface Recorded {
  method: EngineMethod;
  params: unknown;
}

function stubEngine(calls: Recorded[], focus: { kind: unknown; pageScale: number }): EngineClient {
  return {
    async call(method, params) {
      calls.push({ method, params });
      if (method !== "evaluate") return { ok: true } as never;
      const { script } = params as EvaluateParams;
      const json = script === FOCUSED_EDITABLE_SCRIPT ? focus.kind : script.startsWith("[visualViewport") ? [1280, 720, focus.pageScale] : [1280, 720];
      return { kind: "script", world: "isolated", ok: true, json } as never;
    },
    async close() {},
  };
}

function client(touch = false, pageScale = 1) {
  const calls: Recorded[] = [];
  const focus = { kind: "editable" as unknown, pageScale };
  const injector = new RecordingInjector();
  const automation = new AutomationClient(stubEngine(calls, focus), injector, { random: mulberry32(3), pointerStart: { x: 5, y: 5 }, touch });
  return { automation, injector, calls, focus };
}

// The z of the cross product of the start and end vectors from the centre. On
// a screen whose y grows down, a positive value turns clockwise.
function turn(path: MouseSample[], center: Point): number {
  const a = { x: path[0]!.x - center.x, y: path[0]!.y - center.y };
  const b = { x: path[1]!.x - center.x, y: path[1]!.y - center.y };
  return a.x * b.y - a.y * b.x;
}

describe("mouseDown and mouseUp", () => {
  it("moves to the point on a human path and presses there, then releases at another point", async () => {
    const { automation, injector } = client();
    await automation.mouseDown({ x: 300, y: 200 }, "left");
    await automation.mouseUp({ x: 400, y: 260 }, "left");
    const [down, up] = injector.pointerGestures;
    expect(down).toMatchObject({ kind: "down", button: "left" });
    expect(down!.path[0]).toMatchObject({ x: 5, y: 5 });
    expect(down!.path.at(-1)).toMatchObject({ x: 300, y: 200 });
    expect(down!.path.length).toBeGreaterThan(2);
    expect(up).toMatchObject({ kind: "up", button: "left" });
    expect(up!.path[0]).toMatchObject({ x: 300, y: 200 });
    expect(up!.path.at(-1)).toMatchObject({ x: 400, y: 260 });
  });

  it("presses and releases at the last pointer point with no point, and reads no viewport", async () => {
    const { automation, injector, calls } = client();
    await automation.mouseMove({ x: 70, y: 80 });
    const before = calls.length;
    await automation.mouseDown(undefined, "right");
    await automation.mouseUp(undefined, "right");
    expect(injector.pointerGestures.slice(1).map((gesture) => [gesture.kind, gesture.button, gesture.path])).toEqual([
      ["down", "right", [{ x: 70, y: 80, offsetMs: 0 }]],
      ["up", "right", [{ x: 70, y: 80, offsetMs: 0 }]],
    ]);
    expect(calls.slice(before)).toEqual([]);
  });

  it("refuses a point outside the viewport with out_of_viewport and sends nothing", async () => {
    const { automation, injector } = client();
    await expect(automation.mouseDown({ x: 1300, y: 10 })).rejects.toMatchObject({ code: "out_of_viewport" });
    await expect(automation.mouseUp({ x: 10, y: -1 })).rejects.toMatchObject({ code: "out_of_viewport" });
    expect(injector.pointerGestures).toEqual([]);
  });

  it("puts one finger down on a touch profile, lets mouseMove move it, then refuses mouseMove after the up", async () => {
    const { automation, injector } = client(true);
    await expect(automation.mouseMove({ x: 50, y: 50 })).rejects.toMatchObject({ code: "hover_not_supported_on_touch" });
    await automation.mouseDown({ x: 100, y: 100 });
    expect(injector.pointerGestures[0]).toEqual({ kind: "down", button: "left", path: [{ x: 100, y: 100, offsetMs: 0 }] });
    await automation.mouseMove({ x: 140, y: 160 });
    await automation.mouseUp();
    expect(injector.pointerGestures.map((gesture) => gesture.kind)).toEqual(["down", "move", "up"]);
    await expect(automation.mouseMove({ x: 50, y: 50 })).rejects.toMatchObject({ code: "hover_not_supported_on_touch" });
  });
});

describe("keyDown, keyUp and insertText", () => {
  it("sends one down stroke and one up stroke with no modifiers", async () => {
    const { automation, injector } = client();
    await automation.keyDown("Shift");
    await automation.keyUp("Shift");
    const strokes = injector.keyGestures.map((gesture) => gesture.strokes);
    expect(strokes.map((list) => list.map((stroke) => [stroke.key, stroke.type, stroke.modifiers]))).toEqual([
      [["Shift", "down", undefined]],
      [["Shift", "up", undefined]],
    ]);
  });

  it("checks the focus in the isolated world, then sends the text as one stroke with an empty key", async () => {
    const { automation, injector, calls } = client();
    await automation.insertText("Tab", { tab: "tab-2" });
    expect(calls).toEqual([{ method: "evaluate", params: { script: FOCUSED_EDITABLE_SCRIPT, world: "isolated", tab: "tab-2" } }]);
    expect(injector.keyGestures).toEqual([{ strokes: [{ key: "", text: "Tab", dwellMs: 0, flightMs: 0 }] }]);
  });

  it("refuses with text_input_unavailable when no editable element holds focus, and sends nothing", async () => {
    const { automation, injector, focus } = client();
    focus.kind = "none";
    await expect(automation.insertText("hello")).rejects.toMatchObject({ code: "text_input_unavailable" });
    expect(injector.keyGestures).toEqual([]);
  });

  it("leaves a focus inside an unreadable frame to the engine, and throws on an odd answer", async () => {
    const { automation, injector, focus } = client();
    focus.kind = "frame";
    await automation.insertText("x");
    expect(injector.keyGestures).toHaveLength(1);
    focus.kind = 42;
    await expect(automation.insertText("x")).rejects.toThrow(/cannot read the focused element \(42\)/);
  });
});

// The page zoom that Aura's scale gesture detector gives for two finger paths in
// screen pixels, as ui/events/gesture_detection/scale_gesture_detector.cc counts
// it: the engine moves finger 0, then finger 1, at each sample.
function chromiumZoom(a: MouseSample[], b: MouseSample[], pageScale: number): number {
  const gaps: number[] = [distance(a[0]!, b[0]!) * pageScale];
  for (let index = 1; index < a.length; index += 1) {
    gaps.push(distance(a[index]!, b[index - 1]!) * pageScale, distance(a[index]!, b[index]!) * pageScale);
  }
  const initial = gaps[0]!;
  let previous: number | null = null;
  let zoom = 1;
  for (const gap of gaps.slice(1)) {
    if (previous === null) {
      if (!((gap >= 125 || initial >= 125) && Math.abs(gap - initial) > 30)) continue;
      previous = Math.max(initial + Math.sign(gap - initial) * 30, 125);
    }
    const current = Math.max(gap, 125);
    zoom *= current / previous;
    previous = current;
    if (gap < 125) break;
  }
  return zoom;
}

describe("pinch and rotate", () => {
  const center = { x: 640, y: 360 };

  it("pinch zooms in from fingers 70 to 95 screen px apart to 125 times the scale, on a line through the centre", async () => {
    for (const scale of [1.1, 2.5]) {
      const { automation, injector } = client(true);
      await automation.pinch(center, scale, 400);
      const [gesture] = injector.touchGestures;
      const [a, b] = gesture!.fingers;
      expect(gesture!.fingers).toHaveLength(2);
      const start = distance(a![0]!, b![0]!);
      expect(start).toBeGreaterThanOrEqual(70);
      expect(start).toBeLessThanOrEqual(95);
      expect(distance(a!.at(-1)!, b!.at(-1)!)).toBeCloseTo(125 * scale, 1);
      for (const [index, sample] of a!.entries()) {
        const mid = { x: (sample.x + b![index]!.x) / 2, y: (sample.y + b![index]!.y) / 2 };
        expect(distance(mid, center)).toBeLessThan(0.05);
        expect(sample.offsetMs).toBe(b![index]!.offsetMs);
      }
      expect(a![0]!.offsetMs).toBe(0);
      expect(a!.at(-1)!.offsetMs).toBe(400);
    }
  });

  it("pinch zooms out to fingers 130 to 150 screen px apart from 30 px more than the end over the scale", async () => {
    const { automation, injector } = client(true);
    await automation.pinch(center, 0.5, 400);
    const [a, b] = injector.touchGestures[0]!.fingers;
    const end = distance(a!.at(-1)!, b!.at(-1)!);
    expect(end).toBeGreaterThanOrEqual(130);
    expect(end).toBeLessThanOrEqual(150);
    expect(distance(a![0]!, b![0]!)).toBeCloseTo(end / 0.5 + 30, 1);
  });

  it("measures the finger gaps in screen pixels, so a page drawn at scale 0.42 gets gaps 1 / 0.42 times as wide in CSS px", async () => {
    const { automation, injector } = client(true, 0.42);
    await automation.pinch({ x: 490, y: 600 }, 2, 400);
    const [a, b] = injector.touchGestures[0]!.fingers;
    expect(distance(a!.at(-1)!, b!.at(-1)!) * 0.42).toBeCloseTo(250, 0);
  });

  it("gives the page the zoom of the scale under Chromium's pinch thresholds, at page scale 1 and 0.42", async () => {
    for (const pageScale of [1, 0.42]) {
      for (const scale of [0.3, 0.5, 0.9, 1, 1.05, 2, 3]) {
        const { automation, injector } = client(true, pageScale);
        await automation.pinch({ x: 640, y: 360 }, scale, 400);
        const [a, b] = injector.touchGestures[0]!.fingers;
        expect(chromiumZoom(a!, b!, pageScale)).toBeCloseTo(scale, 2);
      }
    }
  });

  it("rotate keeps both fingers 50 to 80 screen px from the centre on opposite sides and turns clockwise for positive degrees", async () => {
    for (const [degrees, pageScale] of [[90, 1], [-45, 0.5]] as const) {
      const { automation, injector } = client(true, pageScale);
      await automation.rotate(center, degrees, 600);
      const [a, b] = injector.touchGestures[0]!.fingers;
      const radius = distance(a![0]!, center);
      expect(radius * pageScale).toBeGreaterThanOrEqual(50);
      expect(radius * pageScale).toBeLessThanOrEqual(80);
      for (const [index, sample] of a!.entries()) {
        expect(distance(sample, center)).toBeCloseTo(radius, 1);
        expect(distance(sample, b![index]!)).toBeCloseTo(2 * radius, 1);
      }
      const first = Math.atan2(a![0]!.y - center.y, a![0]!.x - center.x);
      const last = Math.atan2(a!.at(-1)!.y - center.y, a!.at(-1)!.x - center.x);
      const swept = ((((last - first) * 180) / Math.PI + 540) % 360) - 180;
      expect(swept).toBeCloseTo(degrees, 0);
      expect(Math.sign(turn(a!, center))).toBe(Math.sign(degrees));
      expect(a!.at(-1)!.offsetMs).toBe(600);
    }
  });

  it("refuses a profile with no touch screen with touch_unavailable before any engine call", async () => {
    const { automation, injector, calls } = client(false);
    await expect(automation.pinch(center, 2, 400)).rejects.toMatchObject({ code: "touch_unavailable" });
    await expect(automation.rotate(center, 30, 400)).rejects.toMatchObject({ code: "touch_unavailable" });
    expect([injector.touchGestures, calls]).toEqual([[], []]);
  });

  it("refuses a finger point outside the viewport with out_of_viewport and sends nothing", async () => {
    const { automation, injector } = client(true);
    await expect(automation.pinch({ x: 1270, y: 360 }, 5, 400)).rejects.toMatchObject({ code: "out_of_viewport" });
    await expect(automation.rotate({ x: 640, y: 5 }, 180, 400)).rejects.toMatchObject({ code: "out_of_viewport" });
    expect(injector.touchGestures).toEqual([]);
  });
});

// The focus script on the fake engine page, whose evaluate runs it in jsdom.
describe("insertText on the fake engine", () => {
  async function onForm(): Promise<{ automation: AutomationClient; engine: FakeEngine }> {
    const engine = new FakeEngine();
    const handlers = makeHandlers(engine);
    const engineClient: EngineClient = {
      call: async (method, params) => (handlers[method] as (p: typeof params) => never)(params),
      async close() {},
    };
    await engineClient.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/insert-text" });
    await engineClient.call("navigate", { url: "https://example.com/form" });
    const automation = new AutomationClient(engineClient, new EngineInputInjector(engineClient, { touch: false }), { random: mulberry32(5) });
    return { automation, engine };
  }

  it("inserts into a focused text field and refuses a focused checkbox", async () => {
    const { automation, engine } = await onForm();
    await automation.click("e5");
    await automation.insertText("Tab");
    expect(engine.snapshot().tree.children.find((node) => node.ref === "e5")?.value).toBe("Tab");
    await automation.click("e7");
    await expect(automation.insertText("x")).rejects.toMatchObject({ code: "text_input_unavailable" });
  });
});
