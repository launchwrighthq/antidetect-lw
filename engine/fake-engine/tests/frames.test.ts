import { describe, expect, it } from "vitest";
import { CHALLENGE_FRAME_URL } from "../src/frameFixture.ts";
import { center, clickRef, json, launchedOn, pointer, snapshotBox } from "./support/engine.ts";

// Frames of browser-client spec 2.5 (D5) and their frame events (D6).
const FRAMES_URL = "https://example.com/frames";

describe("listFrames", () => {
  it("lists the main frame, the cross-origin frame with its box and the hidden frame", () => {
    const engine = launchedOn(FRAMES_URL);
    expect(engine.listFrames().frames).toEqual([
      { frameId: "f1", url: FRAMES_URL, name: "", origin: "https://example.com", isOOPIF: false, box: { x: 0, y: 0, width: 1920, height: 1040 }, visible: true, loadState: "load" },
      {
        frameId: "f2", parentFrameId: "f1", url: CHALLENGE_FRAME_URL, name: "challenge-frame", origin: "https://challenge.example.net",
        isOOPIF: true, box: { x: 18, y: 218, width: 300, height: 78 }, visible: true, loadState: "load",
      },
      { frameId: "f3", parentFrameId: "f1", url: "https://example.com/frames/inner", name: "inner", origin: "https://example.com", isOOPIF: false, visible: false, loadState: "load" },
    ]);
  });

  it("gives new frames new ids after a navigation", () => {
    const engine = launchedOn(FRAMES_URL);
    engine.navigate({ url: FRAMES_URL });
    expect(engine.listFrames().frames.map((frame) => frame.frameId)).toEqual(["f1", "f4", "f5"]);
  });
});

describe("evaluate and screenshot in a frame", () => {
  it("runs a script in the frame document with the frame viewport", async () => {
    const engine = launchedOn(FRAMES_URL);
    expect(await json(engine, "[location.href, document.querySelector('h1').textContent, innerWidth, innerHeight]", { frameId: "f2" })).toEqual([
      CHALLENGE_FRAME_URL,
      "Select all images",
      300,
      78,
    ]);
    expect(await json(engine, "document.querySelector('[data-ref=f2n2]') === null")).toBe(true);
  });

  it("fails an unknown or detached frame with no_such_frame", () => {
    const engine = launchedOn(FRAMES_URL);
    const code = expect.objectContaining({ code: "no_such_frame" });
    expect(() => engine.evaluate({ script: "1", frameId: "f99" })).toThrowError(code);
    engine.navigate({ url: "https://example.com/" });
    expect(() => engine.evaluate({ script: "1", frameId: "f2" })).toThrowError(code);
  });

  it("clips a screenshot to the frame box, a clip, or both", () => {
    const engine = launchedOn(FRAMES_URL);
    expect(engine.screenshot({ frameId: "f2" })).toMatchObject({ width: 300, height: 78 });
    expect(engine.screenshot({ clip: { x: 10, y: 10, width: 50, height: 40 } })).toMatchObject({ width: 50, height: 40 });
    expect(engine.screenshot({ frameId: "f2", clip: { x: 0, y: 200, width: 100, height: 50 } })).toMatchObject({ width: 82, height: 32 });
    expect(engine.screenshot({ frameId: "f1", clip: { x: 1900, y: 1000, width: 100, height: 100 } })).toMatchObject({ width: 20, height: 40 });
  });

  it("refuses a clip outside the viewport, a hidden frame and a ref with a clip", () => {
    const engine = launchedOn(FRAMES_URL);
    expect(() => engine.screenshot({ clip: { x: 5000, y: 0, width: 10, height: 10 } })).toThrowError(expect.objectContaining({ code: "out_of_viewport" }));
    expect(() => engine.screenshot({ frameId: "f3" })).toThrowError(expect.objectContaining({ code: "out_of_viewport" }));
    expect(() => engine.screenshot({ ref: "e1", clip: { x: 0, y: 0, width: 1, height: 1 } })).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
  });
});

describe("input in a frame", () => {
  it("snapshots frame nodes at top-level boxes and lands a click on them", async () => {
    const engine = launchedOn(FRAMES_URL);
    const box = snapshotBox(engine, "f2n2");
    expect(box).toEqual({ x: 26, y: 248, width: 20, height: 20 });
    engine.dispatchGesture({ gesture: pointer("click", [center(box)]) });
    expect(engine.inputEvents.at(-1)?.ref).toBe("f2n2");
    expect(await json(engine, "document.querySelector('[data-ref=f2n2]').checked", { frameId: "f2" })).toBe(true);
    expect(engine.snapshot().focusedRef).toBe("f2n2");
  });

  it("sends the request of a frame button from the frame origin", () => {
    const engine = launchedOn(FRAMES_URL);
    engine.startNetworkCapture({});
    clickRef(engine, "f2n3");
    const verify = engine.readCapturedRequests({}).requests.find((request) => request.url === "https://challenge.example.net/api/verify");
    expect(verify).toMatchObject({ frameId: "f2", method: "POST", status: 200 });
  });

  it("captures the frame document and its subresources with the frame id", () => {
    const engine = launchedOn("");
    engine.startNetworkCapture({});
    engine.navigate({ url: FRAMES_URL });
    const { requests } = engine.readCapturedRequests({});
    expect(requests.find((request) => request.url === CHALLENGE_FRAME_URL)).toMatchObject({ frameId: "f2", resourceType: "iframe", source: "navigation" });
    expect(requests.find((request) => request.url === "https://challenge.example.net/challenge.js")).toMatchObject({ frameId: "f2", source: "document" });
  });
});

describe("frame events", () => {
  it("records attach and load of each child, and detach on navigation away", () => {
    const engine = launchedOn(FRAMES_URL);
    const { events, cursor } = engine.readFrameEvents({});
    const forChallenge = events.filter((event) => event.frameId === "f2");
    expect(forChallenge.map((event) => event.kind)).toEqual(["attached", "navigationStarted", "committed", "domContentLoaded", "load"]);
    expect(forChallenge[0]).toMatchObject({ parentFrameId: "f1", isMainFrame: false, name: "challenge-frame" });
    expect(forChallenge[1]?.url).toContain("sitekey=fake-sitekey-123");
    engine.navigate({ url: "https://example.com/" });
    const detached = engine.readFrameEvents({ since: cursor }).events.filter((event) => event.kind === "detached");
    expect(detached.map((event) => event.frameId)).toEqual(["f2", "f3"]);
  });

  it("a link in a frame navigates the frame only", () => {
    const engine = launchedOn(FRAMES_URL);
    const { cursor } = engine.readFrameEvents({});
    clickRef(engine, "f2n4");
    const events = engine.readFrameEvents({ since: cursor }).events;
    expect(events.map((event) => [event.frameId, event.kind])).toEqual([
      ["f2", "navigationStarted"],
      ["f2", "committed"],
      ["f2", "domContentLoaded"],
      ["f2", "load"],
    ]);
    expect(engine.listFrames().frames[1]?.url).toBe("https://challenge.example.net/frame/solved");
    expect(engine.readLoadState().navigationCount).toBe(1);
  });
});
