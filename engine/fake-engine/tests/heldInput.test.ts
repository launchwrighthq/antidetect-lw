import { describe, expect, it } from "vitest";
import { HELD_INPUT_RELEASE_MS, type Gesture, type KeyStroke, type MouseSample, type PointerActionKind } from "@antidetect/contracts";
import { FakeEngine, makeHandlers } from "../src/fakeEngine.ts";
import { FAKE_SERVER_HOOKS } from "../src/server.ts";
import { sampleMobileConfig } from "../src/sampleDeviceConfig.ts";
import { center, clickRef, json, launchedOn, snapshotBox } from "./support/engine.ts";

// Held buttons and keys, inserted text and the touch gesture of
// agent-input-gaps spec 2.8 to 2.10, 2.14 and 2.15 on the fake engine.
const FORM_URL = "https://example.com/form";

function held(kind: PointerActionKind, at: MouseSample, button: "left" | "right" = "left", touch = false): Gesture {
  return { type: "pointer", touch, pointer: { kind, button, path: [at] } };
}

function stroke(fields: Partial<KeyStroke>): Gesture {
  return { type: "keys", keys: { strokes: [{ key: "", dwellMs: 0, flightMs: 0, ...fields }] } };
}

function fingers(...paths: MouseSample[][]): Gesture {
  return { type: "touch", touch: { fingers: paths } };
}

const code = (value: string) => expect.objectContaining({ code: value });

describe("held buttons", () => {
  it("holds a button across gestures, carries it into a move and fails a second down or a lone up", () => {
    const engine = launchedOn(FORM_URL);
    const at = center(snapshotBox(engine, "e14"));
    engine.dispatchGesture({ gesture: held("down", at) });
    expect(() => engine.dispatchGesture({ gesture: held("down", at) })).toThrowError(code("button_held"));
    engine.dispatchGesture({ gesture: held("down", at, "right") });
    engine.dispatchGesture({ gesture: held("move", { x: 20, y: 20, offsetMs: 0 }) });
    expect(engine.inputEvents.at(-1)).toMatchObject({ held: { buttons: ["left", "right"], keys: [] } });
    engine.dispatchGesture({ gesture: held("up", at) });
    engine.dispatchGesture({ gesture: held("up", at, "right") });
    expect(() => engine.dispatchGesture({ gesture: held("up", at) })).toThrowError(code("button_not_held"));
    engine.dispatchGesture({ gesture: held("move", at) });
    expect(engine.inputEvents.at(-1)?.held).toBeUndefined();
    expect(engine.readLoadState().url).toBe(FORM_URL);
  });

  it("refuses modifiers on a down or an up", () => {
    const engine = launchedOn(FORM_URL);
    const gesture: Gesture = { type: "pointer", touch: false, pointer: { kind: "down", button: "left", path: [{ x: 5, y: 5, offsetMs: 0 }], modifiers: ["Shift"] } };
    expect(() => engine.dispatchGesture({ gesture })).toThrowError(code("invalid_params"));
  });

  it("releases a held button on a navigation and on a close of the tab of the last press", () => {
    const engine = launchedOn(FORM_URL);
    const at = { x: 5, y: 5, offsetMs: 0 };
    engine.dispatchGesture({ gesture: held("down", at) });
    engine.navigate({ url: FORM_URL });
    expect(() => engine.dispatchGesture({ gesture: held("up", at) })).toThrowError(code("button_not_held"));

    const { tab } = engine.newTab({ url: FORM_URL, window: false });
    engine.dispatchGesture({ gesture: held("down", at), tab: tab.id });
    engine.closeTab({ tab: tab.id });
    expect(() => engine.dispatchGesture({ gesture: held("up", at) })).toThrowError(code("button_not_held"));
  });

  it("keeps one hold per window", () => {
    const engine = launchedOn(FORM_URL);
    const at = { x: 5, y: 5, offsetMs: 0 };
    const { tab } = engine.newTab({ url: FORM_URL });
    engine.dispatchGesture({ gesture: held("down", at), tab: tab.id });
    engine.dispatchGesture({ gesture: held("down", at), tab: "tab-1" });
    engine.dispatchGesture({ gesture: held("up", at), tab: tab.id });
    expect(() => engine.dispatchGesture({ gesture: held("up", at), tab: tab.id })).toThrowError(code("button_not_held"));
  });

  it("releases after the idle limit with no gesture of the window, and on a closed connection", () => {
    let now = 1_000;
    const engine = launchedOn(FORM_URL, { now: () => now });
    const at = { x: 5, y: 5, offsetMs: 0 };
    engine.dispatchGesture({ gesture: held("down", at) });
    now += HELD_INPUT_RELEASE_MS - 1;
    engine.dispatchGesture({ gesture: held("move", at) });
    now += HELD_INPUT_RELEASE_MS - 1;
    engine.dispatchGesture({ gesture: held("up", at) });
    engine.dispatchGesture({ gesture: held("down", at) });
    now += HELD_INPUT_RELEASE_MS;
    expect(() => engine.dispatchGesture({ gesture: held("up", at) })).toThrowError(code("button_not_held"));

    engine.dispatchGesture({ gesture: held("down", at) });
    makeHandlers(engine)[FAKE_SERVER_HOOKS].connectionClosed?.(7);
    expect(() => engine.dispatchGesture({ gesture: held("up", at) })).toThrowError(code("button_not_held"));
  });
});

describe("held keys", () => {
  it("types a held character once and fails a second down or a lone up", async () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e5");
    engine.dispatchGesture({ gesture: stroke({ key: "a", type: "down" }) });
    expect(() => engine.dispatchGesture({ gesture: stroke({ key: "a", type: "down" }) })).toThrowError(code("key_held"));
    engine.dispatchGesture({ gesture: stroke({ key: "a", type: "up" }) });
    expect(() => engine.dispatchGesture({ gesture: stroke({ key: "a", type: "up" }) })).toThrowError(code("key_not_held"));
    expect(await json(engine, "document.querySelectorAll('input')[1].value")).toBe("a");
  });

  it("adds a held Control to a later click and a later key, until the up", async () => {
    const engine = launchedOn(FORM_URL);
    engine.dispatchGesture({ gesture: stroke({ key: "Control", type: "down" }) });
    clickRef(engine, "e14");
    expect(engine.listTabs().tabs.map((tab) => [tab.url, tab.active])).toEqual([[FORM_URL, true], ["https://example.com/done", false]]);
    clickRef(engine, "e5");
    engine.dispatchGesture({ gesture: stroke({ key: "a" }) });
    expect(await json(engine, "document.querySelectorAll('input')[1].value")).toBe("");
    engine.dispatchGesture({ gesture: stroke({ key: "Control", type: "up" }) });
    engine.dispatchGesture({ gesture: stroke({ key: "a" }) });
    expect(await json(engine, "document.querySelectorAll('input')[1].value")).toBe("a");
  });

  it("checks every stroke before the first one plays, and refuses modifiers on a down", async () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e5");
    const strokes: KeyStroke[] = [
      { key: "b", dwellMs: 0, flightMs: 0 },
      { key: "z", dwellMs: 0, flightMs: 0, type: "up" },
    ];
    expect(() => engine.dispatchGesture({ gesture: { type: "keys", keys: { strokes } } })).toThrowError(code("key_not_held"));
    expect(await json(engine, "document.querySelectorAll('input')[1].value")).toBe("");
    expect(() => engine.dispatchGesture({ gesture: stroke({ key: "a", type: "down", modifiers: ["Shift"] }) })).toThrowError(code("invalid_params"));
  });

  it("releases a held key on a navigation", () => {
    const engine = launchedOn(FORM_URL);
    engine.dispatchGesture({ gesture: stroke({ key: "Shift", type: "down" }) });
    engine.goHistory({ action: "reload" });
    expect(() => engine.dispatchGesture({ gesture: stroke({ key: "Shift", type: "up" }) })).toThrowError(code("key_not_held"));
  });
});

describe("inserted text", () => {
  it("inserts a key name as a word at the selection", async () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e5");
    engine.dispatchGesture({ gesture: stroke({ text: "Tab" }) });
    engine.dispatchGesture({ gesture: stroke({ text: " me" }) });
    expect(await json(engine, "document.querySelectorAll('input')[1].value")).toBe("Tab me");
    expect(engine.snapshot().focusedRef).toBe("e5");
  });

  it("fails with text_input_unavailable when no editable element holds focus", () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e14");
    const before = engine.inputEvents.length;
    expect(() => engine.dispatchGesture({ gesture: stroke({ text: "hi" }) })).toThrowError(code("text_input_unavailable"));
    expect(engine.inputEvents).toHaveLength(before);
  });

  it("refuses a stroke with a key and a text, an empty stroke and modifiers on a text", () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e5");
    for (const fields of [{ key: "a", text: "Tab" }, {}, { text: "x", modifiers: ["Control" as const] }]) {
      expect(() => engine.dispatchGesture({ gesture: stroke(fields) })).toThrowError(code("invalid_params"));
    }
  });
});

describe("touch gesture", () => {
  const finger = (x: number): MouseSample[] => [
    { x, y: 300, offsetMs: 0 },
    { x: x + 20, y: 300, offsetMs: 400 },
  ];

  function phone(): FakeEngine {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleMobileConfig(), proxy: null, userDataDir: "/tmp/touch" });
    engine.navigate({ url: FORM_URL });
    return engine;
  }

  it("records one or two fingers on a touch profile", () => {
    const engine = phone();
    engine.dispatchGesture({ gesture: fingers(finger(100), finger(200)) });
    engine.dispatchGesture({ gesture: fingers(finger(100)) });
    expect(engine.inputEvents.slice(-2).map((event) => (event.gesture as { touch: { fingers: unknown[] } }).touch.fingers.length)).toEqual([2, 1]);
  });

  it("refuses no finger, three fingers and a finger with one sample with invalid_argument", () => {
    const engine = phone();
    const shapes = [fingers(), fingers(finger(1), finger(2), finger(3)), fingers([{ x: 1, y: 1, offsetMs: 0 }])];
    for (const gesture of shapes) expect(() => engine.dispatchGesture({ gesture })).toThrowError(code("invalid_argument"));
  });

  it("refuses a desktop profile with touch_unavailable", () => {
    const engine = launchedOn(FORM_URL);
    expect(() => engine.dispatchGesture({ gesture: fingers(finger(100), finger(200)) })).toThrowError(code("touch_unavailable"));
  });

  it("holds one finger across a touch down and up", () => {
    const engine = phone();
    const at = { x: 50, y: 300, offsetMs: 0 };
    engine.dispatchGesture({ gesture: held("down", at, "left", true) });
    expect(() => engine.dispatchGesture({ gesture: held("down", at, "left", true) })).toThrowError(code("button_held"));
    engine.dispatchGesture({ gesture: held("up", at, "left", true) });
  });
});
