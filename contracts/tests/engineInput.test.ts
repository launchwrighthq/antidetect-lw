import { describe, expect, it } from "vitest";
import {
  ENGINE_METHODS,
  FAKE_PERSON_INPUT_METHOD,
  HELD_INPUT_RELEASE_MS,
  INPUT_EVENT_RING_ENTRIES,
  INPUT_WAIT_MAX_MS,
  type EngineErrorCode,
  type EngineParams,
  type FakePersonInputParams,
  type Gesture,
  type InputEvent,
  type KeyStroke,
  type PointerGesture,
} from "../src/index.ts";

// The capture, history and window methods of window-synchronizer spec 2.3 and 2.6.
describe("engine input contract", () => {
  it("lists the six new methods and leaves fakePersonInput out", () => {
    for (const method of ["startInputCapture", "readInputEvents", "stopInputCapture", "goHistory", "getWindowBounds", "setWindowBounds"]) {
      expect(ENGINE_METHODS).toContain(method);
    }
    expect(ENGINE_METHODS as readonly string[]).not.toContain(FAKE_PERSON_INPUT_METHOD);
  });

  it("holds the ring size and the wait bound of spec 2.3", () => {
    expect(INPUT_EVENT_RING_ENTRIES).toBe(2000);
    expect(INPUT_WAIT_MAX_MS).toBe(30000);
  });

  it("types a stroke with modifiers, the no_history code and each event kind", () => {
    const stroke: KeyStroke = { key: "a", dwellMs: 60, flightMs: 0, modifiers: ["Control"] };
    const code: EngineErrorCode = "no_history";
    const history: EngineParams<"goHistory"> = { action: "back", tab: "tab-1" };
    const bounds: EngineParams<"setWindowBounds"> = { window: "window-1", bounds: { x: 0, y: 0, width: 960, height: 520 } };
    const events: InputEvent[] = [
      { kind: "pointer", seq: 1, at: 1, tab: "tab-1", type: "down", x: 10, y: 20, button: "left", buttons: 1, clickCount: 1, modifiers: [], pointerType: "mouse", frameId: "f1", target: null },
      { kind: "key", seq: 2, at: 2, tab: "tab-1", type: "down", key: "a", code: "KeyA", modifiers: ["Shift"], text: "A" },
      { kind: "redacted", seq: 3, at: 3, tab: "tab-1" },
      { kind: "navigation", seq: 4, at: 4, tab: "tab-1", url: "https://example.com/", transition: "typed", initiator: "browser" },
      { kind: "tab", seq: 5, at: 5, tab: "tab-2", type: "opened", windowId: "window-1", openerTab: "tab-1", cause: "page" },
    ];
    const fake: FakePersonInputParams = { events: events.map(({ seq: _seq, ...rest }) => rest) };
    expect([stroke.modifiers, code, history.action, bounds.bounds.width]).toEqual([["Control"], "no_history", "back", 960]);
    expect(fake.events.map((event) => event.kind)).toEqual(["pointer", "key", "redacted", "navigation", "tab"]);
  });

  it("types a pointer gesture with modifiers and keeps them optional", () => {
    const chord: PointerGesture = { kind: "click", button: "left", path: [{ x: 1, y: 2, offsetMs: 0 }], modifiers: ["Control", "Shift"] };
    const plain: PointerGesture = { kind: "move", button: "left", path: [{ x: 1, y: 2, offsetMs: 0 }] };
    expect([chord.modifiers, plain.modifiers]).toEqual([["Control", "Shift"], undefined]);
  });

  it("types the phase 2 pointer kinds, stroke types, inserted text and the touch gesture (agent-input-gaps spec 2.15)", () => {
    const at = [{ x: 1, y: 2, offsetMs: 0 }];
    const down: PointerGesture = { kind: "down", button: "left", path: at };
    const up: PointerGesture = { kind: "up", button: "right", path: at };
    const held: KeyStroke = { key: "Shift", dwellMs: 0, flightMs: 0, type: "down" };
    const text: KeyStroke = { key: "", dwellMs: 0, flightMs: 0, text: "Tab" };
    const fingers: Gesture = { type: "touch", touch: { fingers: [[...at, { x: 3, y: 4, offsetMs: 400 }], [...at, { x: 0, y: 0, offsetMs: 400 }]] } };
    const codes: EngineErrorCode[] = ["button_held", "button_not_held", "key_held", "key_not_held", "touch_unavailable", "text_input_unavailable"];
    expect([down.kind, up.kind, held.type, text.text, fingers.type, codes.length]).toEqual(["down", "up", "down", "Tab", "touch", 6]);
  });

  it("releases held input after 300 s with no gesture (amendment A3)", () => {
    expect(HELD_INPUT_RELEASE_MS).toBe(300_000);
  });
});
