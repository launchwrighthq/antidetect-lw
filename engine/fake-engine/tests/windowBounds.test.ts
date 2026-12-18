import { describe, expect, it } from "vitest";
import { FAKE_SCREEN, FAKE_WORK_AREA } from "../src/windowBounds.ts";
import { launchedOn } from "./support/engine.ts";

// getWindowBounds and setWindowBounds of window-synchronizer spec 2.6.
describe("window bounds", () => {
  it("starts each window in the work area and honours a position", () => {
    const engine = launchedOn("https://example.com/");
    expect(engine.getWindowBounds()).toEqual({
      bounds: FAKE_WORK_AREA,
      workArea: FAKE_WORK_AREA,
      positioned: true,
      state: "normal",
      minimized: false,
      restoredBounds: FAKE_WORK_AREA,
    });
    const bounds = { x: 960, y: 0, width: 960, height: 520 };
    expect(engine.setWindowBounds({ bounds })).toEqual({ bounds, positioned: true });
    expect(engine.getWindowBounds({ window: "window-1" }).bounds).toEqual(bounds);
  });

  it("keeps the bounds per window, and the default is the window of the default tab", () => {
    const engine = launchedOn("https://example.com/");
    const { tab } = engine.newTab({ url: "https://example.com/two" });
    engine.setWindowBounds({ window: "window-1", bounds: { x: 0, y: 0, width: 800, height: 600 } });
    expect(tab.windowId).toBe("window-2");
    expect(engine.getWindowBounds().bounds).toEqual(FAKE_WORK_AREA);
    expect(engine.getWindowBounds({ window: "window-1" }).bounds.width).toBe(800);
  });

  it("refuses an unknown window and a bounds with no size as invalid_argument", () => {
    const engine = launchedOn("https://example.com/");
    expect(() => engine.getWindowBounds({ window: "window-9" })).toThrowError(expect.objectContaining({ code: "invalid_argument" }));
    expect(() => engine.setWindowBounds({ bounds: { x: 0, y: 0, width: 0, height: 10 } })).toThrowError(
      expect.objectContaining({ code: "invalid_argument" }),
    );
  });

  it("sets the restored bounds, then the state, and reads both back (one-window-in-engine 2.4)", () => {
    const engine = launchedOn("https://example.com/");
    const restored = { x: 100, y: 50, width: 1000, height: 700 };
    expect(engine.setWindowBounds({ bounds: restored, state: "maximized" })).toEqual({ bounds: FAKE_WORK_AREA, positioned: true });
    expect(engine.getWindowBounds()).toMatchObject({ bounds: FAKE_WORK_AREA, state: "maximized", minimized: false, restoredBounds: restored });
    engine.setWindowBounds({ bounds: restored, state: "fullscreen" });
    expect(engine.getWindowBounds()).toMatchObject({ bounds: FAKE_SCREEN, state: "fullscreen", restoredBounds: restored });
    engine.setWindowBounds({ bounds: restored });
    expect(engine.getWindowBounds()).toMatchObject({ bounds: restored, state: "normal", restoredBounds: restored });
  });

  it("refuses a state that is not normal, maximized or fullscreen, and keeps the window as it was", () => {
    const engine = launchedOn("https://example.com/");
    for (const state of ["minimized", "", 3]) {
      expect(() => engine.setWindowBounds({ bounds: { x: 0, y: 0, width: 640, height: 480 }, state: state as "normal" })).toThrowError(
        expect.objectContaining({ code: "invalid_argument" }),
      );
    }
    expect(engine.getWindowBounds()).toMatchObject({ bounds: FAKE_WORK_AREA, state: "normal" });
  });

  it("a new session forgets the bounds", () => {
    const engine = launchedOn("https://example.com/");
    engine.setWindowBounds({ bounds: { x: 10, y: 10, width: 640, height: 480 } });
    engine.launch({ deviceConfig: engine.readFingerprint(), proxy: null, userDataDir: "/tmp/p1" });
    expect(engine.getWindowBounds().bounds).toEqual(FAKE_WORK_AREA);
    engine.setWindowBounds({ bounds: { x: 10, y: 10, width: 640, height: 480 }, state: "maximized" });
    engine.launch({ deviceConfig: engine.readFingerprint(), proxy: null, userDataDir: "/tmp/p1" });
    expect(engine.getWindowBounds().state).toBe("normal");
  });
});
