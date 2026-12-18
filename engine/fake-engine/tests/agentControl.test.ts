import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ENGINE_METHODS, type Gesture, type MouseSample } from "@antidetect/contracts";
import { FakeEngine, makeHandlers } from "../src/fakeEngine.ts";
import { sampleDesktopConfig, sampleMobileConfig } from "../src/sampleDeviceConfig.ts";

const dir = mkdtempSync(join(tmpdir(), "fake-engine-upload-"));
const photo = join(dir, "photo.png");
const clip = join(dir, "clip.mp4");
writeFileSync(photo, Buffer.alloc(1234));
writeFileSync(clip, Buffer.alloc(56789));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const UPLOAD_URL = "https://example.com/upload";

function launched(config = sampleDesktopConfig()): FakeEngine {
  const engine = new FakeEngine();
  engine.launch({ deviceConfig: config, proxy: null, userDataDir: "/tmp/p1" });
  engine.navigate({ url: UPLOAD_URL });
  return engine;
}

function clickGesture(path: MouseSample[], touch = false): Gesture {
  return { type: "pointer", touch, pointer: { kind: "click", button: "left", path } };
}

function nodeValue(engine: FakeEngine, ref: string): string | undefined {
  return engine.snapshot().tree.children.find((node) => node.ref === ref)?.value;
}

describe("handlers", () => {
  it("binds every method of ENGINE_METHODS", () => {
    const handlers = makeHandlers(new FakeEngine()) as unknown as Record<string, unknown>;
    for (const method of ENGINE_METHODS) expect(typeof handlers[method]).toBe("function");
  });
});

describe("touch hover", () => {
  const hoverGesture: Gesture = { type: "pointer", touch: true, pointer: { kind: "hover", button: "left", path: [{ x: 60, y: 236, offsetMs: 0 }] } };

  it("a mobile profile refuses hover with hover_not_supported_on_touch and records nothing", () => {
    const engine = launched(sampleMobileConfig());
    expect(() => engine.hover({ ref: "e1", humanInput: true })).toThrowError(
      expect.objectContaining({ code: "hover_not_supported_on_touch" }),
    );
    expect(engine.inputEvents).toEqual([]);
  });

  it("a mobile profile refuses a hover gesture and records nothing", () => {
    const engine = launched(sampleMobileConfig());
    expect(() => engine.dispatchGesture({ gesture: hoverGesture })).toThrowError(
      expect.objectContaining({ code: "hover_not_supported_on_touch" }),
    );
    expect(engine.inputEvents).toEqual([]);
  });

  it("a mobile profile still takes a touch click gesture", () => {
    const engine = launched(sampleMobileConfig());
    engine.dispatchGesture({ gesture: clickGesture([{ x: 60, y: 236, offsetMs: 0 }], true) });
    expect(engine.inputEvents.map((event) => event.type)).toEqual(["gesture"]);
  });

  it("a desktop profile takes hover and a hover gesture", () => {
    const engine = launched();
    engine.hover({ ref: "e1", humanInput: true });
    engine.dispatchGesture({ gesture: { ...hoverGesture, touch: false } });
    expect(engine.inputEvents.map((event) => event.type)).toEqual(["hover", "gesture"]);
  });
});

describe("page model", () => {
  it("keeps the four base elements on a page outside /upload", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: "https://example.com/" });
    expect(engine.snapshot().elements.map((element) => element.ref)).toEqual(["e1", "e2", "e3", "e4"]);
  });

  it("adds the upload fixtures under /upload", () => {
    const refs = launched().snapshot().elements.map((element) => element.ref);
    expect(refs).toEqual(["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10", "e11"]);
  });
});

describe("file chooser", () => {
  let engine: FakeEngine;
  beforeEach(() => {
    engine = launched();
  });

  it("a click on the opener of a hidden multiple input attaches every armed file", () => {
    engine.armFileChooser({ paths: [photo, clip] });
    engine.click({ ref: "e5", humanInput: true });
    const outcome = engine.fileChooserOutcome({ waitMs: 5000 });
    expect(outcome).toEqual({
      state: "consumed",
      files: [
        { name: "photo.png", size: 1234 },
        { name: "clip.mp4", size: 56789 },
      ],
    });
    expect(nodeValue(engine, "e6")).toBe("photo.png, clip.mp4");
  });

  it("a click gesture whose last sample is inside the opener consumes the slot", () => {
    engine.armFileChooser({ paths: [photo] });
    engine.dispatchGesture({
      gesture: clickGesture([
        { x: 400, y: 600, offsetMs: 0 },
        { x: 60, y: 236, offsetMs: 120 },
      ]),
    });
    expect(engine.inputEvents.at(-1)).toMatchObject({ type: "gesture", ref: "e5", humanInput: true });
    expect(engine.fileChooserOutcome({ waitMs: 5000 }).state).toBe("consumed");
    expect(nodeValue(engine, "e6")).toBe("photo.png");
  });

  it("a touch tap on the opener consumes the slot", () => {
    const mobile = launched(sampleMobileConfig());
    mobile.armFileChooser({ paths: [photo] });
    mobile.dispatchGesture({ gesture: clickGesture([{ x: 60, y: 236, offsetMs: 0 }], true) });
    expect(mobile.fileChooserOutcome({ waitMs: 5000 }).state).toBe("consumed");
  });

  it("a click gesture that ends outside the opener leaves the slot armed until the outcome", () => {
    engine.armFileChooser({ paths: [photo] });
    engine.dispatchGesture({ gesture: clickGesture([{ x: 700, y: 700, offsetMs: 0 }]) });
    expect(engine.inputEvents.at(-1)?.ref).toBeUndefined();
    expect(engine.fileChooserOutcome({ waitMs: 5000 })).toEqual({ state: "expired" });
  });

  it("a move gesture over the opener opens no chooser", () => {
    engine.armFileChooser({ paths: [photo] });
    engine.dispatchGesture({
      gesture: { type: "pointer", touch: false, pointer: { kind: "move", button: "left", path: [{ x: 60, y: 236, offsetMs: 0 }] } },
    });
    expect(engine.fileChooserOutcome({ waitMs: 5000 }).state).toBe("expired");
  });

  it("a click on the file input itself consumes the slot", () => {
    engine.armFileChooser({ paths: [photo] });
    engine.click({ ref: "e8", humanInput: false });
    expect(engine.fileChooserOutcome({ waitMs: 5000 }).state).toBe("consumed");
    expect(nodeValue(engine, "e8")).toBe("photo.png");
  });

  it("a single input with two paths refuses with multiple_not_allowed and stays empty", () => {
    engine.armFileChooser({ paths: [photo, clip] });
    engine.click({ ref: "e7", humanInput: true });
    expect(engine.fileChooserOutcome({ waitMs: 5000 })).toEqual({ state: "refused", code: "multiple_not_allowed" });
    expect(nodeValue(engine, "e8")).toBeUndefined();
  });

  it("returns expired and clears the slot when no chooser opened", () => {
    engine.armFileChooser({ paths: [photo] });
    engine.click({ ref: "e3", humanInput: true });
    expect(engine.fileChooserOutcome({ waitMs: 5000 })).toEqual({ state: "expired" });
    engine.click({ ref: "e5", humanInput: true });
    expect(nodeValue(engine, "e6")).toBeUndefined();
    expect(engine.fileChooserOutcome({ waitMs: 5000 })).toEqual({ state: "expired" });
  });

  it("a second click after the slot is consumed changes nothing", () => {
    engine.armFileChooser({ paths: [photo] });
    engine.click({ ref: "e5", humanInput: true });
    engine.click({ ref: "e7", humanInput: true });
    expect(engine.fileChooserOutcome({ waitMs: 5000 }).state).toBe("consumed");
    expect(nodeValue(engine, "e8")).toBeUndefined();
  });

  it("the showOpenFilePicker button takes the armed files", () => {
    engine.armFileChooser({ paths: [photo, clip] });
    engine.click({ ref: "e9", humanInput: true });
    const outcome = engine.fileChooserOutcome({ waitMs: 5000 });
    expect(outcome.state).toBe("consumed");
    expect(outcome.files?.map((file) => file.name)).toEqual(["photo.png", "clip.mp4"]);
  });

  it("arming a missing file or a folder fails with not_a_file", () => {
    expect(() => engine.armFileChooser({ paths: [join(dir, "missing.png")] })).toThrowError(
      expect.objectContaining({ code: "not_a_file" }),
    );
    expect(() => engine.armFileChooser({ paths: [dir] })).toThrowError(expect.objectContaining({ code: "not_a_file" }));
  });

  it("close clears an armed slot", () => {
    engine.armFileChooser({ paths: [photo] });
    engine.close();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: UPLOAD_URL });
    engine.click({ ref: "e5", humanInput: true });
    expect(engine.fileChooserOutcome({ waitMs: 5000 }).state).toBe("expired");
  });

  it("fileChooserOutcome before launch fails with not_launched", () => {
    expect(() => new FakeEngine().fileChooserOutcome({ waitMs: 1 })).toThrowError(
      expect.objectContaining({ code: "not_launched" }),
    );
  });
});

describe("dispatchGesture", () => {
  it("records key and scroll gestures in the event log", () => {
    const engine = launched();
    const keys: Gesture = { type: "keys", keys: { strokes: [{ key: "a", dwellMs: 80, flightMs: 0 }] } };
    const scroll: Gesture = { type: "scroll", touch: false, scroll: { steps: [{ deltaX: 0, deltaY: 120, offsetMs: 0 }] } };
    engine.dispatchGesture({ gesture: keys });
    engine.dispatchGesture({ gesture: scroll });
    expect(engine.inputEvents.slice(-2)).toMatchObject([
      { type: "gesture", humanInput: true, gesture: keys },
      { type: "gesture", humanInput: true, gesture: scroll },
    ]);
  });

  it("a click gesture on an editable element sets focusedRef", () => {
    const engine = launched();
    engine.dispatchGesture({ gesture: clickGesture([{ x: 50, y: 80, offsetMs: 0 }]) });
    expect(engine.snapshot().focusedRef).toBe("e2");
  });

  it("fails with not_launched before launch", () => {
    expect(() => new FakeEngine().dispatchGesture({ gesture: clickGesture([]) })).toThrowError(
      expect.objectContaining({ code: "not_launched" }),
    );
  });
});

describe("dropFiles", () => {
  const path: MouseSample[] = [
    { x: 0, y: 450, offsetMs: 0 },
    { x: 176, y: 444, offsetMs: 200 },
  ];

  it("an accepting zone receives the files", () => {
    const engine = launched();
    engine.dropFiles({ ref: "e10", paths: [photo, clip], path });
    expect(nodeValue(engine, "e10")).toBe("photo.png, clip.mp4");
    expect(engine.inputEvents.at(-1)).toMatchObject({
      type: "drop",
      ref: "e10",
      files: [
        { name: "photo.png", size: 1234 },
        { name: "clip.mp4", size: 56789 },
      ],
    });
  });

  it("a refusing zone fails with drop_rejected", () => {
    const engine = launched();
    expect(() => engine.dropFiles({ ref: "e11", paths: [photo], path })).toThrowError(
      expect.objectContaining({ code: "drop_rejected" }),
    );
    expect(nodeValue(engine, "e11")).toBeUndefined();
  });

  it("an element that is no drop zone fails with drop_rejected", () => {
    const engine = launched();
    expect(() => engine.dropFiles({ ref: "e3", paths: [photo], path })).toThrowError(
      expect.objectContaining({ code: "drop_rejected" }),
    );
  });

  it("a mobile profile fails with hover_not_supported_on_touch", () => {
    const engine = launched(sampleMobileConfig());
    expect(() => engine.dropFiles({ ref: "e10", paths: [photo], path })).toThrowError(
      expect.objectContaining({ code: "hover_not_supported_on_touch" }),
    );
  });

  it("an unknown ref fails with no_such_ref", () => {
    const engine = launched();
    expect(() => engine.dropFiles({ ref: "nope", paths: [photo], path })).toThrowError(
      expect.objectContaining({ code: "no_such_ref" }),
    );
  });
});

describe("getCookies", () => {
  it("returns an httpOnly cookie with every field after navigate", () => {
    const engine = launched();
    const { cookies } = engine.getCookies({});
    expect(cookies).toContainEqual({
      name: "sid",
      value: "sid-example.com",
      domain: "example.com",
      path: "/",
      expires: -1,
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    });
    expect(cookies.some((cookie) => !cookie.httpOnly)).toBe(true);
  });

  it("filters by urls", () => {
    const engine = launched();
    engine.navigate({ url: "https://other.test/" });
    expect(engine.getCookies({}).cookies).toHaveLength(4);
    const forExample = engine.getCookies({ urls: ["https://example.com/feed"] }).cookies;
    expect(forExample.map((cookie) => cookie.domain).sort()).toEqual([".example.com", "example.com"]);
    expect(engine.getCookies({ urls: ["https://www.example.com/"] }).cookies.map((cookie) => cookie.name)).toEqual([
      "prefs",
    ]);
    expect(engine.getCookies({ urls: ["https://nowhere.test/"] }).cookies).toEqual([]);
  });

  it("a secure cookie does not match an http url", () => {
    const engine = launched();
    expect(engine.getCookies({ urls: ["http://example.com/"] }).cookies).toEqual([]);
  });

  it("starts empty after launch", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    expect(engine.getCookies({}).cookies).toEqual([]);
  });
});

describe("evaluate world and focusedRef", () => {
  it("evaluate defaults to the isolated world and echoes main", async () => {
    const engine = launched();
    expect((await engine.evaluate({ script: "1" })).world).toBe("isolated");
    expect((await engine.evaluate({ script: "window.app", world: "main" })).world).toBe("main");
  });

  it("focusedRef names the last clicked editable element and clears on another click", () => {
    const engine = launched();
    expect(engine.snapshot().focusedRef).toBeUndefined();
    engine.click({ ref: "e2", humanInput: true });
    expect(engine.snapshot().focusedRef).toBe("e2");
    engine.click({ ref: "e3", humanInput: true });
    expect(engine.snapshot().focusedRef).toBeUndefined();
    engine.type({ ref: "e2", text: "x", humanInput: true });
    expect(engine.snapshot().focusedRef).toBe("e2");
    engine.navigate({ url: UPLOAD_URL });
    expect(engine.snapshot().focusedRef).toBeUndefined();
  });
});
