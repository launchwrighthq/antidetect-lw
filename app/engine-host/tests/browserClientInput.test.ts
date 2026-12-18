// The input and pass-through methods that browser-client spec 2.4 to 2.7 adds
// to the automation client: doubleClickAt, dragBetween, the keyboard methods,
// evaluate in a frame, screenshot with a clip and direct(). A stub engine
// answers the viewport script with 1280 x 720 and records every call.

import { describe, expect, it, vi } from "vitest";
import type { EngineMethod, MouseSample, Point } from "@antidetect/contracts";
import { AutomationClient } from "../src/automationClient.ts";
import type { EngineClient } from "../src/ipcClient.ts";
import { EngineInputInjector } from "../src/input/engineInputInjector.ts";
import { RecordingInjector } from "../src/input/recordingInjector.ts";
import { mulberry32 } from "./helpers.ts";

interface Recorded {
  method: EngineMethod;
  params: unknown;
}

function stubEngine(calls: Recorded[]): EngineClient {
  return {
    async call(method, params) {
      calls.push({ method, params });
      if (method === "evaluate") return { kind: "script", world: "isolated", ok: true, json: [1280, 720] } as never;
      return { ok: true } as never;
    },
    async close() {},
  };
}

function near(sample: MouseSample, point: Point): boolean {
  return Math.abs(sample.x - point.x) <= 1 && Math.abs(sample.y - point.y) <= 1;
}

function client(touch = false) {
  const calls: Recorded[] = [];
  const injector = new RecordingInjector();
  const automation = new AutomationClient(stubEngine(calls), injector, {
    random: mulberry32(7),
    pointerStart: { x: 5, y: 5 },
    touch,
  });
  return { automation, injector, calls };
}

describe("AutomationClient browser-client input", () => {
  it("doubleClickAt plans one doubleClick gesture that ends on the point", async () => {
    const { automation, injector } = client();
    await automation.doubleClickAt({ x: 100, y: 200 }, "left");
    expect(injector.pointerGestures).toHaveLength(1);
    expect(injector.pointerGestures[0]).toMatchObject({ kind: "doubleClick", button: "left" });
    expect(injector.pointerGestures[0]!.path.at(-1)).toMatchObject({ x: 100, y: 200 });
  });

  it("dragBetween moves to the press point, then drags with the button held to the release point", async () => {
    const { automation, injector } = client();
    await automation.dragBetween({ x: 50, y: 60 }, { x: 300, y: 60 });
    const [move, drag] = injector.pointerGestures;
    expect(move).toMatchObject({ kind: "move" });
    expect(move!.path[0]).toMatchObject({ x: 5, y: 5 });
    expect(move!.path.at(-1)).toMatchObject({ x: 50, y: 60 });
    expect(drag).toMatchObject({ kind: "drag", button: "left" });
    expect(drag!.path[0]).toMatchObject({ x: 50, y: 60 });
    expect(drag!.path.at(-1)).toMatchObject({ x: 300, y: 60 });
    expect(drag!.path.length).toBeGreaterThan(2);

    await automation.clickAt({ x: 10, y: 10 });
    expect(injector.pointerGestures.at(-1)!.path[0]).toMatchObject({ x: 300, y: 60 });
  });

  it("dragBetween on a touch profile sends the drag alone", async () => {
    const { automation, injector } = client(true);
    await automation.dragBetween({ x: 50, y: 60 }, { x: 50, y: 400 });
    expect(injector.pointerGestures.map((gesture) => gesture.kind)).toEqual(["drag"]);
  });

  it("dragBetween refuses a point outside the viewport with out_of_viewport and sends nothing", async () => {
    const { automation, injector } = client();
    await expect(automation.dragBetween({ x: 50, y: 60 }, { x: 1400, y: 60 })).rejects.toMatchObject({ code: "out_of_viewport" });
    await expect(automation.doubleClickAt({ x: -1, y: 60 })).rejects.toMatchObject({ code: "out_of_viewport" });
    expect(injector.pointerGestures).toEqual([]);
  });

  it("dragBetween with via sends one drag that passes within 1 px of each waypoint in order (agent-input-gaps spec 2.7)", async () => {
    const { automation, injector } = client();
    const via = [{ x: 200, y: 300 }, { x: 600, y: 120 }, { x: 900, y: 650 }];
    await automation.dragBetween({ x: 50, y: 60 }, { x: 1000, y: 400 }, "left", { via, modifiers: ["Shift"] });
    const drags = injector.pointerGestures.filter((gesture) => gesture.kind === "drag");
    expect(drags).toHaveLength(1);
    const { path, modifiers } = drags[0]!;
    expect(modifiers).toEqual(["Shift"]);
    expect(path[0]).toMatchObject({ x: 50, y: 60, offsetMs: 0 });
    expect(path.at(-1)).toMatchObject({ x: 1000, y: 400 });
    let from = 0;
    for (const point of via) {
      const index = path.findIndex((sample, i) => i >= from && near(sample, point));
      expect(index, JSON.stringify(point)).toBeGreaterThan(from);
      from = index;
    }
    for (let i = 1; i < path.length; i += 1) expect(path[i]!.offsetMs).toBeGreaterThanOrEqual(path[i - 1]!.offsetMs);
  });

  it("dragBetween refuses a waypoint outside the viewport with out_of_viewport and sends nothing", async () => {
    const { automation, injector } = client();
    await expect(automation.dragBetween({ x: 50, y: 60 }, { x: 300, y: 60 }, "left", { via: [{ x: 100, y: 900 }] })).rejects.toMatchObject({
      code: "out_of_viewport",
    });
    expect(injector.pointerGestures).toEqual([]);
  });

  it("a touch profile refuses modifiers on a tap, a double tap and a drag with invalid_argument", async () => {
    const { automation, injector } = client(true);
    await expect(automation.clickAt({ x: 10, y: 10 }, "left", { modifiers: ["Control"] })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(automation.doubleClickAt({ x: 10, y: 10 }, "left", { modifiers: ["Shift"] })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(automation.dragBetween({ x: 10, y: 10 }, { x: 50, y: 50 }, "left", { modifiers: ["Alt"] })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(injector.pointerGestures).toEqual([]);
    await automation.clickAt({ x: 10, y: 10 }, "left", { modifiers: [] });
    expect(injector.pointerGestures).toHaveLength(1);
  });

  it("pressAndHold of 120000 ms plans the whole hold and waits for the engine to replay it (amendment A2)", async () => {
    vi.useFakeTimers();
    try {
      const sent: MouseSample[][] = [];
      // The engine answers dispatchGesture when the replay ends: at the last sample.
      const engine: EngineClient = {
        async call(method, params) {
          if (method === "evaluate") return { kind: "script", world: "isolated", ok: true, json: [1280, 720] } as never;
          const gesture = (params as { gesture: { type: string; pointer?: { path: MouseSample[] } } }).gesture;
          const path = gesture.pointer?.path ?? [];
          sent.push(path);
          await new Promise((resolve) => setTimeout(resolve, path.at(-1)?.offsetMs ?? 0));
          return { ok: true } as never;
        },
        async close() {},
      };
      const automation = new AutomationClient(engine, new EngineInputInjector(engine, { touch: false }), { random: mulberry32(3) });
      let done = false;
      const hold = automation.pressAndHold({ x: 40, y: 135 }, 120000).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(119999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      await hold;
      expect(done).toBe(true);
      expect(sent.at(-1)!.at(-1)).toMatchObject({ x: 40, y: 135, offsetMs: 120000 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keyboardType and keyboardPress plan human key strokes with no click", async () => {
    const { automation, injector, calls } = client();
    await automation.keyboardType("ab");
    await automation.keyboardPress("Enter");
    expect(injector.keyGestures.map((gesture) => gesture.strokes.map((stroke) => stroke.key))).toEqual([["a", "b"], ["Enter"]]);
    for (const stroke of injector.keyGestures.flatMap((gesture) => gesture.strokes)) {
      expect(stroke.dwellMs).toBeGreaterThanOrEqual(45);
    }
    expect(injector.pointerGestures).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("evaluate passes frameId, screenshot passes clip, and direct sends the method unchanged", async () => {
    const { automation, calls } = client();
    await automation.evaluate("1", "isolated", { frameId: "f12" });
    await automation.screenshot({ clip: { x: 1, y: 2, width: 3, height: 4 }, frameId: "f12" });
    await automation.direct("waitForLoadState", { state: "load", timeoutMs: 500 });
    await automation.direct("setCookies", { cookies: [{ name: "a", value: "b", domain: ".example.com" }] });
    expect(calls).toEqual([
      { method: "evaluate", params: { script: "1", world: "isolated", frameId: "f12" } },
      { method: "screenshot", params: { clip: { x: 1, y: 2, width: 3, height: 4 }, frameId: "f12" } },
      { method: "waitForLoadState", params: { state: "load", timeoutMs: 500 } },
      { method: "setCookies", params: { cookies: [{ name: "a", value: "b", domain: ".example.com" }] } },
    ]);
  });
});
