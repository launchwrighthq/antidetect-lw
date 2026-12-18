import { describe, expect, it } from "vitest";
import type { Gesture } from "@antidetect/contracts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { TURNSTILE_FRAME_URL } from "../src/frameFixture.ts";
import { sampleMobileConfig } from "../src/sampleDeviceConfig.ts";
import { center, clickRef, json, keys, launchedOn, pointer, snapshotBox } from "./support/engine.ts";

// Trusted input on the fake page model: the drag gesture of browser-client
// spec 2.4, keys to the focused element, double click and scroll.
const FORM_URL = "https://example.com/form";

function sliderValue(engine: FakeEngine): string | undefined {
  return engine.snapshot().tree.children.find((node) => node.ref === "e10")?.value;
}

describe("drag gesture", () => {
  it("records the drag from the slider and sets its value from the release point", () => {
    const engine = launchedOn(FORM_URL);
    const slider = snapshotBox(engine, "e10");
    const path = [
      { x: slider.x + 2, y: slider.y + 20, offsetMs: 0 },
      { x: slider.x + 120, y: slider.y + 22, offsetMs: 140 },
      { x: slider.x + 225, y: slider.y + 21, offsetMs: 320 },
    ];
    engine.dispatchGesture({ gesture: pointer("drag", path) });
    expect(engine.inputEvents.at(-1)).toMatchObject({ type: "gesture", humanInput: true, fromRef: "e10", ref: "e10", gesture: { pointer: { kind: "drag" } } });
    expect(sliderValue(engine)).toBe("75");
  });

  it("clamps a drag past the end, and a touch drag works on a mobile profile", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleMobileConfig(), proxy: null, userDataDir: "/tmp/p2" });
    engine.navigate({ url: FORM_URL });
    const slider = snapshotBox(engine, "e10");
    engine.dispatchGesture({ gesture: pointer("drag", [center(slider), { x: 400, y: slider.y + 5, offsetMs: 200 }], true) });
    expect(sliderValue(engine)).toBe("100");
  });

  it("a drag that starts off a slider changes nothing and clicks nothing", () => {
    const engine = launchedOn(FORM_URL);
    engine.dispatchGesture({ gesture: pointer("drag", [center(snapshotBox(engine, "e11")), center(snapshotBox(engine, "e12"))]) });
    expect(engine.inputEvents.at(-1)).toMatchObject({ fromRef: "e11", ref: "e12" });
    expect(engine.readLoadState().idle).toBe(true);
    expect(sliderValue(engine)).toBe("0");
  });
});

describe("keys and clicks", () => {
  it("types into the focused field and moves focus with Tab", async () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e5");
    engine.dispatchGesture({ gesture: keys("h", "i", "Backspace", "o", "Tab", "p", "w") });
    expect(await json(engine, "[...document.querySelectorAll('input')].slice(1, 3).map((el) => el.value)")).toEqual(["ho", "pw"]);
    expect(engine.snapshot().focusedRef).toBe("e6");
  });

  it("Control+a selects the field text, a chord inserts no character, and the log keeps the modifiers", async () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e5");
    engine.dispatchGesture({ gesture: keys("a", "b", "c") });
    const selectAll: Gesture = { type: "keys", keys: { strokes: [{ key: "a", dwellMs: 60, flightMs: 40, modifiers: ["Control"] }] } };
    engine.dispatchGesture({ gesture: selectAll });
    expect(engine.inputEvents.at(-1)?.gesture).toEqual(selectAll);
    engine.dispatchGesture({ gesture: { type: "keys", keys: { strokes: [{ key: "c", dwellMs: 60, flightMs: 40, modifiers: ["Control"] }] } } });
    engine.dispatchGesture({ gesture: keys("x") });
    expect(await json(engine, "document.querySelectorAll('input')[1].value")).toBe("x");
    engine.dispatchGesture({ gesture: { type: "keys", keys: { strokes: [{ key: "Y", dwellMs: 60, flightMs: 40, modifiers: ["Shift"] }] } } });
    expect(await json(engine, "document.querySelectorAll('input')[1].value")).toBe("xY");
  });

  it("toggles a focused checkbox with Space and a double click toggles twice", async () => {
    const engine = launchedOn(FORM_URL);
    clickRef(engine, "e7");
    engine.dispatchGesture({ gesture: keys(" ") });
    expect(await json(engine, "document.querySelector('[data-ref=e7]').checked")).toBe(false);
    engine.dispatchGesture({ gesture: pointer("doubleClick", [center(snapshotBox(engine, "e7"))]) });
    expect(await json(engine, "document.querySelector('[data-ref=e7]').checked")).toBe(false);
  });

  it("Control+click opens a link in a background tab, and a plain click follows it", () => {
    const engine = launchedOn(FORM_URL);
    const chord: Gesture = { type: "pointer", touch: false, pointer: { kind: "click", button: "left", path: [center(snapshotBox(engine, "e14"))], modifiers: ["Control"] } };
    engine.dispatchGesture({ gesture: chord });
    expect(engine.inputEvents.at(-1)).toMatchObject({ ref: "e14", gesture: chord });
    expect(engine.listTabs().tabs.map((tab) => [tab.url, tab.active])).toEqual([[FORM_URL, true], ["https://example.com/done", false]]);
    clickRef(engine, "e14");
    expect(engine.readLoadState().url).toBe("https://example.com/done");
  });

  it("refuses modifiers on a move, on a touch click or named twice", () => {
    const engine = launchedOn(FORM_URL);
    const at = [center(snapshotBox(engine, "e14"))];
    const bad: Gesture[] = [
      { type: "pointer", touch: false, pointer: { kind: "move", button: "left", path: at, modifiers: ["Shift"] } },
      { type: "pointer", touch: true, pointer: { kind: "click", button: "left", path: at, modifiers: ["Control"] } },
      { type: "pointer", touch: false, pointer: { kind: "click", button: "left", path: at, modifiers: ["Alt", "Alt"] } },
    ];
    for (const gesture of bad) expect(() => engine.dispatchGesture({ gesture })).toThrow(expect.objectContaining({ code: "invalid_params" }));
    expect(engine.listTabs().tabs).toHaveLength(1);
  });

  it("presses Enter on a focused link to follow it", () => {
    const engine = launchedOn(FORM_URL);
    engine.dispatchGesture({ gesture: keys("Tab") });
    for (let index = 0; engine.snapshot().focusedRef !== "e14" && index < 20; index += 1) engine.dispatchGesture({ gesture: keys("Tab") });
    engine.dispatchGesture({ gesture: keys("Enter") });
    expect(engine.readLoadState()).toMatchObject({ navigationCount: 2, url: "https://example.com/done" });
  });
});

describe("scroll", () => {
  it("moves the boxes of the main document and clamps at the end", async () => {
    const engine = launchedOn(FORM_URL);
    const before = snapshotBox(engine, "e16");
    engine.dispatchGesture({ gesture: { type: "scroll", touch: false, scroll: { steps: [{ deltaX: 0, deltaY: 400, offsetMs: 0 }, { deltaX: 0, deltaY: 200, offsetMs: 80 }] } } });
    expect(snapshotBox(engine, "e16").y).toBe(before.y - 600);
    expect(await json(engine, "[scrollY, document.querySelector('[data-ref=e16]').getBoundingClientRect().y]")).toEqual([600, 1000]);
    engine.scroll({ deltaX: 0, deltaY: -10_000, humanInput: false });
    expect(snapshotBox(engine, "e16").y).toBe(before.y);
  });

  it("does not scroll a page that fits the viewport", () => {
    const engine = launchedOn("https://example.com/");
    engine.scroll({ deltaX: 0, deltaY: 500, humanInput: false });
    expect(snapshotBox(engine, "e3").y).toBe(120);
  });
});

// The pages the window-synchronizer core tests replay on (spec 3.3).
describe("sync fixtures", () => {
  it("/challenge holds a visible frame on challenges.cloudflare.com", () => {
    const engine = launchedOn("https://example.com/challenge");
    const challenge = engine.listFrames().frames.find((frame) => frame.origin === "https://challenges.cloudflare.com");
    expect(challenge).toMatchObject({ url: TURNSTILE_FRAME_URL, visible: true, isOOPIF: true });
    expect(engine.snapshot().elements.map((element) => element.ref)).toEqual(["e1", "e2", "e3", "e4", "e5", "e6", `${challenge?.frameId}n1`]);
  });

  it("/bare has the heading alone, so the field e2 and the button e3 are missing", () => {
    const engine = launchedOn("https://example.com/bare");
    expect(engine.snapshot().elements.map((element) => element.ref)).toEqual(["e1"]);
    expect(engine.listFrames().frames).toHaveLength(1);
  });
});
