import { describe, expect, it } from "vitest";
import { OsInputInjector } from "../src/input/osInjector.ts";
import { createInputInjector } from "../src/input/createInjector.ts";
import { NativeInputUnavailableError, type NativeInput } from "../src/input/nativeInput.ts";
import type { NativePlatform, PointerButton } from "../src/input/types.ts";

class RecordingNative implements NativeInput {
  readonly platform: NativePlatform;
  readonly ops: string[] = [];

  constructor(platform: NativePlatform = "linux") {
    this.platform = platform;
  }

  moveMouse(x: number, y: number): void {
    this.ops.push(`move ${x},${y}`);
  }
  pressButton(button: PointerButton): void {
    this.ops.push(`buttonDown ${button}`);
  }
  releaseButton(button: PointerButton): void {
    this.ops.push(`buttonUp ${button}`);
  }
  pressKey(key: string): void {
    this.ops.push(`keyDown ${key}`);
  }
  releaseKey(key: string): void {
    this.ops.push(`keyUp ${key}`);
  }
  wheel(deltaX: number, deltaY: number): void {
    this.ops.push(`wheel ${deltaX},${deltaY}`);
  }
}

const instantSleep = async (): Promise<void> => {};

describe("OsInputInjector", () => {
  it("moves along the path, then clicks with a press and release", async () => {
    const native = new RecordingNative();
    const injector = new OsInputInjector(native, { sleep: instantSleep });
    await injector.pointer({
      kind: "click",
      button: "left",
      path: [
        { x: 0, y: 0, offsetMs: 0 },
        { x: 10, y: 10, offsetMs: 20 },
        { x: 20, y: 18, offsetMs: 40 },
      ],
    });
    expect(native.ops).toEqual([
      "move 0,0",
      "move 10,10",
      "move 20,18",
      "buttonDown left",
      "buttonUp left",
    ]);
  });

  it("presses and releases every key in order", async () => {
    const native = new RecordingNative();
    const injector = new OsInputInjector(native, { sleep: instantSleep });
    await injector.keys({
      strokes: [
        { key: "h", dwellMs: 50, flightMs: 0 },
        { key: "i", dwellMs: 60, flightMs: 80 },
      ],
    });
    expect(native.ops).toEqual(["keyDown h", "keyUp h", "keyDown i", "keyUp i"]);
  });

  it("emits a wheel tick per scroll step", async () => {
    const native = new RecordingNative();
    const injector = new OsInputInjector(native, { sleep: instantSleep });
    await injector.scroll({
      steps: [
        { deltaX: 0, deltaY: 40, offsetMs: 16 },
        { deltaX: 0, deltaY: 60, offsetMs: 34 },
      ],
    });
    expect(native.ops).toEqual(["wheel 0,40", "wheel 0,60"]);
  });

  it("holds a button and a key across gestures (agent-input-gaps spec 2.8, 2.9)", async () => {
    const native = new RecordingNative();
    const injector = new OsInputInjector(native, { sleep: instantSleep });
    await injector.pointer({ kind: "down", button: "left", path: [{ x: 1, y: 2, offsetMs: 0 }] });
    await injector.keys({ strokes: [{ key: "Shift", dwellMs: 50, flightMs: 0, type: "down" }] });
    await injector.keys({ strokes: [{ key: "Shift", dwellMs: 50, flightMs: 0, type: "up" }] });
    await injector.pointer({ kind: "up", button: "left", path: [{ x: 3, y: 4, offsetMs: 0 }] });
    expect(native.ops).toEqual(["move 1,2", "buttonDown left", "keyDown Shift", "keyUp Shift", "move 3,4", "buttonUp left"]);
  });

  it("refuses inserted text and a touch gesture before any event", async () => {
    const native = new RecordingNative();
    const injector = new OsInputInjector(native, { sleep: instantSleep });
    await expect(injector.keys({ strokes: [{ key: "a", dwellMs: 1, flightMs: 0 }, { key: "", text: "hi", dwellMs: 0, flightMs: 0 }] })).rejects.toThrow(/cannot commit inserted text/);
    const finger = [{ x: 1, y: 1, offsetMs: 0 }, { x: 2, y: 2, offsetMs: 10 }];
    await expect(injector.touch({ fingers: [finger, finger] })).rejects.toThrow(/has no touch screen; got 2 fingers/);
    expect(native.ops).toEqual([]);
  });

  it("takes its platform from the native port", () => {
    const injector = new OsInputInjector(new RecordingNative("macos"), { sleep: instantSleep });
    expect(injector.platform).toBe("macos");
  });
});

describe("createInputInjector", () => {
  it("builds an OS injector from a supplied native port", () => {
    const injector = createInputInjector({ native: new RecordingNative("windows"), sleep: instantSleep });
    expect(injector.platform).toBe("windows");
  });

  it("refuses to build a real platform injector without a native binding", () => {
    expect(() => createInputInjector({ platform: "linux" })).toThrow(NativeInputUnavailableError);
  });
});
