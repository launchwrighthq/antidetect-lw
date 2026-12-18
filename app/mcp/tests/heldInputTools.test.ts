// The phase 2 input tools of agent-input-gaps spec 2.8 to 2.10 and 2.14: the
// arguments they read, the controller action they send, and the engine codes
// that reach the agent from the fake engine.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { createToolDispatcher } from "../src/index.ts";
import { fakeController, singleResolver, type InProcessController } from "./fakeController.ts";
import { actionCalls, DEFAULT_TAB, scriptedController, type ScriptedController } from "./scriptedController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function recording(): ScriptedController {
  return scriptedController({ pointAt: () => ({ ok: true }), keyboard: () => ({ ok: true }) });
}

function call(controller: ScriptedController | InProcessController, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return createToolDispatcher(singleResolver(controller)).call(name, args);
}

async function launched(mobile = false): Promise<InProcessController> {
  const controller = fakeController();
  const deviceConfig = mobile ? sampleMobileConfig() : sampleDesktopConfig();
  await controller.call("launch", { deviceConfig, proxy: null, userDataDir: "/tmp/held-tools" });
  await controller.call("navigate", { url: "https://example.com/form" });
  return controller;
}

describe("held input tool arguments", () => {
  it("mouse_down and mouse_up send the button, and the point only when both coordinates come", async () => {
    const controller = recording();
    await call(controller, "mouse_down");
    await call(controller, "mouse_up", { x: 7, y: 8, button: "right" });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { kind: "down", button: "left", tab: DEFAULT_TAB },
      { kind: "up", button: "right", x: 7, y: 8, tab: DEFAULT_TAB },
    ]);
  });

  it("refuses one coordinate alone and an unknown button before any action", async () => {
    const controller = recording();
    expect(text(await call(controller, "mouse_down", { x: 5 }))).toBe("give x and y together, or neither; got x=5 y=undefined");
    expect(text(await call(controller, "mouse_up", { button: "back" }))).toContain("button must be one of left, right, middle");
    expect(actionCalls(controller)).toEqual([]);
  });

  it("keyboard_down, keyboard_up and keyboard_insert_text send one key action each", async () => {
    const controller = recording();
    await call(controller, "keyboard_down", { key: "Shift" });
    await call(controller, "keyboard_up", { key: "Shift" });
    await call(controller, "keyboard_insert_text", { text: "Tab" });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { kind: "down", key: "Shift", tab: DEFAULT_TAB },
      { kind: "up", key: "Shift", tab: DEFAULT_TAB },
      { kind: "insertText", text: "Tab", tab: DEFAULT_TAB },
    ]);
  });

  it("refuses an empty key, an empty text and a text over 10000 characters", async () => {
    const controller = recording();
    expect(text(await call(controller, "keyboard_down", { key: "" }))).toBe("key must name one key");
    expect(text(await call(controller, "keyboard_insert_text", { text: "" }))).toBe("text must hold 1 to 10000 characters; got 0");
    expect(text(await call(controller, "keyboard_insert_text", { text: "x".repeat(10001) }))).toBe("text must hold 1 to 10000 characters; got 10001");
    await call(controller, "keyboard_insert_text", { text: "x".repeat(10000) });
    expect(actionCalls(controller)).toHaveLength(1);
  });

  it("touch_pinch and touch_rotate send their centre and a 400 ms default duration", async () => {
    const controller = recording();
    await call(controller, "touch_pinch", { x: 100, y: 200, scale: 2.5 });
    await call(controller, "touch_pinch", { x: 100, y: 200, scale: 0.5, durationMs: 800 });
    await call(controller, "touch_rotate", { x: 50, y: 60, degrees: -90 });
    expect(actionCalls(controller).map((entry) => entry.params)).toEqual([
      { kind: "pinch", x: 100, y: 200, scale: 2.5, durationMs: 400, tab: DEFAULT_TAB },
      { kind: "pinch", x: 100, y: 200, scale: 0.5, durationMs: 800, tab: DEFAULT_TAB },
      { kind: "rotate", x: 50, y: 60, degrees: -90, durationMs: 400, tab: DEFAULT_TAB },
    ]);
  });

  it("refuses a scale outside 0.2..5, degrees outside -360..360 and a duration under 1", async () => {
    const controller = recording();
    expect(text(await call(controller, "touch_pinch", { x: 1, y: 2, scale: 0.1 }))).toBe("scale must be 0.2 to 5; got 0.1");
    expect(text(await call(controller, "touch_pinch", { x: 1, y: 2, scale: 6 }))).toBe("scale must be 0.2 to 5; got 6");
    expect(text(await call(controller, "touch_rotate", { x: 1, y: 2, degrees: 361 }))).toBe("degrees must be -360 to 360; got 361");
    expect(text(await call(controller, "touch_rotate", { x: 1, y: 2, degrees: 10, durationMs: 0 }))).toBe("durationMs must be a number of 1 or more; got 0");
    expect(actionCalls(controller)).toEqual([]);
  });
});

describe("held input tool codes from the fake engine", () => {
  it("shows button_held and button_not_held to the agent", async () => {
    const controller = await launched();
    expect((await call(controller, "mouse_down", { x: 40, y: 135 })).isError).toBeFalsy();
    expect(text(await call(controller, "mouse_down", { x: 40, y: 135 }))).toMatch(/^button_held: /);
    expect((await call(controller, "mouse_up")).isError).toBeFalsy();
    expect(text(await call(controller, "mouse_up"))).toMatch(/^button_not_held: /);
  });

  it("shows key_held and key_not_held, and a held Shift rides on the next gesture", async () => {
    const controller = await launched();
    await call(controller, "keyboard_down", { key: "Shift" });
    expect(text(await call(controller, "keyboard_down", { key: "Shift" }))).toMatch(/^key_held: /);
    await call(controller, "mouse_move", { x: 40, y: 135 });
    expect(controller.engine.inputEvents.at(-1)?.held).toEqual({ buttons: [], keys: ["Shift"] });
    await call(controller, "keyboard_up", { key: "Shift" });
    expect(text(await call(controller, "keyboard_up", { key: "Shift" }))).toMatch(/^key_not_held: /);
  });

  it("inserts text into the focused field and shows text_input_unavailable with no focus", async () => {
    const controller = await launched();
    expect(text(await call(controller, "keyboard_insert_text", { text: "x" }))).toMatch(/^text_input_unavailable: /);
    await controller.call("click", { ref: "e5", humanInput: false });
    expect((await call(controller, "keyboard_insert_text", { text: "Tab" })).isError).toBeFalsy();
    const snapshot = await controller.call("snapshot", {});
    expect(snapshot.tree.children.find((node) => node.ref === "e5")?.value).toBe("Tab");
  });

  it("shows touch_unavailable on a desktop profile and pinches on a phone", async () => {
    expect(text(await call(await launched(), "touch_pinch", { x: 100, y: 100, scale: 2 }))).toMatch(/^touch_unavailable: /);
    const phone = await launched(true);
    expect((await call(phone, "touch_rotate", { x: 100, y: 100, degrees: 45 })).isError).toBeFalsy();
    expect(phone.engine.inputEvents.at(-1)?.gesture?.type).toBe("touch");
  });
});
