// The mouse_move and click_at tools (python-client spec 2.4): the arguments
// they read and the pointAt action they send to the controller.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createToolDispatcher, ToolError } from "../src/index.ts";
import { fakeController, singleResolver } from "./fakeController.ts";
import { actionCalls, DEFAULT_TAB, RESOLVE_DEFAULT_TAB, scriptedController, type ScriptedController } from "./scriptedController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function recording(): ScriptedController {
  return scriptedController({ pointAt: () => ({ ok: true }) });
}

function call(controller: ScriptedController, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return createToolDispatcher(singleResolver(controller)).call(name, args);
}

describe("coordinate pointer tools", () => {
  it("mouse_move sends a move action to the point", async () => {
    const controller = recording();
    const result = await call(controller, "mouse_move", { x: 12.5, y: 40 });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ ok: true });
    expect(controller.calls).toEqual([
      RESOLVE_DEFAULT_TAB,
      { method: "pointAt", params: { kind: "move", x: 12.5, y: 40, tab: DEFAULT_TAB } },
    ]);
  });

  it("click_at clicks with the left button by default", async () => {
    const controller = recording();
    await call(controller, "click_at", { x: 300, y: 220 });
    expect(actionCalls(controller)).toEqual([
      { method: "pointAt", params: { kind: "click", x: 300, y: 220, button: "left", tab: DEFAULT_TAB } },
    ]);
  });

  it("click_at passes the right and middle buttons", async () => {
    const controller = recording();
    await call(controller, "click_at", { x: 1, y: 2, button: "right" });
    await call(controller, "click_at", { x: 3, y: 4, button: "middle" });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { kind: "click", x: 1, y: 2, button: "right", tab: DEFAULT_TAB },
      { kind: "click", x: 3, y: 4, button: "middle", tab: DEFAULT_TAB },
    ]);
  });

  it("refuses a missing coordinate or an unknown button before any controller action", async () => {
    const controller = recording();
    const missing = await call(controller, "mouse_move", { x: 5 });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain("y must be a number");
    const button = await call(controller, "click_at", { x: 5, y: 5, button: "back" });
    expect(button.isError).toBe(true);
    expect(text(button)).toContain("button must be one of left, right, middle");
    expect(actionCalls(controller)).toEqual([]);
  });

  it("shows the out_of_viewport code of the controller to the agent", async () => {
    const controller = scriptedController({
      pointAt: () => {
        throw new ToolError("out_of_viewport", "point (2000, 10) is outside the 1280 x 720 viewport");
      },
    });
    const result = await call(controller, "click_at", { x: 2000, y: 10 });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("out_of_viewport: point (2000, 10) is outside the 1280 x 720 viewport");
  });

  it("click_at reaches the fake engine as one pointer gesture on the element at the point", async () => {
    const controller = fakeController();
    await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/point-profile" });
    await controller.call("navigate", { url: "https://example.com" });
    const result = await createToolDispatcher(singleResolver(controller)).call("click_at", { x: 40, y: 135 });
    expect(result.isError).toBeFalsy();
    const event = controller.engine.inputEvents.at(-1);
    expect(event?.type).toBe("gesture");
    expect(event?.ref).toBe("e3");
    expect(event?.gesture).toMatchObject({ type: "pointer", pointer: { kind: "click", button: "left" } });
  });

  it("click_at, double_click_at and mouse_drag pass their modifiers, and an empty list sends none (spec 2.2)", async () => {
    const controller = recording();
    await call(controller, "click_at", { x: 1, y: 2, modifiers: ["Control", "Shift"] });
    await call(controller, "double_click_at", { x: 3, y: 4, button: "right", modifiers: ["Alt"] });
    await call(controller, "double_click_at", { x: 5, y: 6, modifiers: [] });
    await call(controller, "mouse_drag", { fromX: 1, fromY: 2, toX: 30, toY: 40, modifiers: ["Meta"] });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { kind: "click", x: 1, y: 2, button: "left", modifiers: ["Control", "Shift"], tab: DEFAULT_TAB },
      { kind: "doubleClick", x: 3, y: 4, button: "right", modifiers: ["Alt"], tab: DEFAULT_TAB },
      { kind: "doubleClick", x: 5, y: 6, button: "left", tab: DEFAULT_TAB },
      { kind: "drag", x: 1, y: 2, toX: 30, toY: 40, button: "left", modifiers: ["Meta"], tab: DEFAULT_TAB },
    ]);
  });

  it("refuses a repeated or unknown modifier with invalid_argument before any controller action", async () => {
    const controller = recording();
    expect(text(await call(controller, "click_at", { x: 1, y: 2, modifiers: ["Shift", "Shift"] }))).toContain("each key once");
    expect(text(await call(controller, "double_click_at", { x: 1, y: 2, modifiers: ["Hyper"] }))).toContain("modifiers must hold only");
    expect(text(await call(controller, "mouse_drag", { fromX: 1, fromY: 2, toX: 3, toY: 4, modifiers: "Shift" }))).toContain("modifiers must be an array");
    expect(actionCalls(controller)).toEqual([]);
  });

  it("mouse_drag passes up to 20 waypoints in order and refuses a 21st or a bad point (spec 2.7)", async () => {
    const controller = recording();
    const via = Array.from({ length: 20 }, (_, index) => ({ x: 10 + index, y: 50 - index }));
    await call(controller, "mouse_drag", { fromX: 1, fromY: 2, toX: 300, toY: 40, via });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { kind: "drag", x: 1, y: 2, toX: 300, toY: 40, button: "left", via, tab: DEFAULT_TAB },
    ]);
    const tooMany = await call(controller, "mouse_drag", { fromX: 1, fromY: 2, toX: 3, toY: 4, via: [...via, { x: 1, y: 1 }] });
    expect(text(tooMany)).toBe("via takes at most 20 waypoints; got 21");
    expect(text(await call(controller, "mouse_drag", { fromX: 1, fromY: 2, toX: 3, toY: 4, via: [{ x: 1 }] }))).toBe("via[0] must be { x, y } in CSS pixels");
    expect(actionCalls(controller)).toHaveLength(1);
  });

  it("the fake engine sees the modifiers on the click, double click and drag gestures", async () => {
    const controller = fakeController();
    await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/modifier-profile" });
    await controller.call("navigate", { url: "https://example.com" });
    const dispatcher = createToolDispatcher(singleResolver(controller));
    for (const [name, args] of [
      ["click_at", { x: 40, y: 135, modifiers: ["Control"] }],
      ["double_click_at", { x: 40, y: 135, modifiers: ["Shift", "Alt"] }],
      ["mouse_drag", { fromX: 20, fromY: 20, toX: 60, toY: 20, via: [{ x: 40, y: 30 }], modifiers: ["Meta"] }],
    ] as const) {
      const result = await dispatcher.call(name, args);
      expect(result.isError, `${name}: ${text(result)}`).toBeFalsy();
    }
    const pointers = controller.engine.inputEvents.filter((event) => event.gesture?.type === "pointer").map((event) => event.gesture);
    expect(pointers).toMatchObject([
      { pointer: { kind: "click", modifiers: ["Control"] } },
      { pointer: { kind: "doubleClick", modifiers: ["Shift", "Alt"] } },
      { pointer: { kind: "drag", modifiers: ["Meta"], path: [{ x: 20, y: 20 }, { x: 40, y: 30 }, { x: 60, y: 20 }] } },
    ]);
  });

  it("go_back and go_forward walk the fake engine history, and no entry fails with no_history", async () => {
    const controller = fakeController();
    await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/history-profile" });
    const dispatcher = createToolDispatcher(singleResolver(controller));
    await dispatcher.run("navigate", { url: "https://example.com/one" });
    await dispatcher.run("navigate", { url: "https://example.com/two" });
    expect((await dispatcher.run("go_back", {})).structuredContent).toEqual({ url: "https://example.com/one" });
    expect((await dispatcher.run("go_forward", {})).structuredContent).toEqual({ url: "https://example.com/two" });
    expect((await dispatcher.run("reload", { waitUntil: "commit" })).structuredContent).toEqual({ url: "https://example.com/two" });
    expect(text(await dispatcher.call("go_forward", {}))).toMatch(/^no_history: /);
  });
});
