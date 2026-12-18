// The OS injector. It walks a planned gesture and calls the native port with the
// planned timing, so the OS produces real input below the browser (spec section
// 2.7). The sleep function is injected, so a test runs it with no real delay.
// The native port has no IME commit and one pointer, so inserted text and a
// touch gesture throw before any event.

import type {
  InjectorPlatform,
  InputInjector,
  KeyGesture,
  PointerButton,
  PointerGesture,
  ScrollGesture,
  TouchGesture,
} from "./types.ts";
import type { NativeInput } from "./nativeInput.ts";

export interface OsInjectorDeps {
  sleep?: (ms: number) => Promise<void>;
}

function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OsInputInjector implements InputInjector {
  readonly platform: InjectorPlatform;
  private readonly native: NativeInput;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(native: NativeInput, deps: OsInjectorDeps = {}) {
    this.native = native;
    this.platform = native.platform;
    this.sleep = deps.sleep ?? realSleep;
  }

  async pointer(gesture: PointerGesture): Promise<void> {
    let previousOffset = 0;
    for (const sample of gesture.path) {
      await this.sleep(Math.max(0, sample.offsetMs - previousOffset));
      previousOffset = sample.offsetMs;
      this.native.moveMouse(sample.x, sample.y);
    }
    if (gesture.kind === "click" || gesture.kind === "doubleClick") {
      await this.tap(gesture.button);
      if (gesture.kind === "doubleClick") await this.tap(gesture.button);
    }
    if (gesture.kind === "down") this.native.pressButton(gesture.button);
    if (gesture.kind === "up") this.native.releaseButton(gesture.button);
  }

  async keys(gesture: KeyGesture): Promise<void> {
    const text = gesture.strokes.find((stroke) => stroke.text !== undefined);
    if (text) throw new Error(`the ${this.platform} OS injector cannot commit inserted text; got ${text.text?.length} characters`);
    for (const stroke of gesture.strokes) {
      await this.sleep(stroke.flightMs);
      const type = stroke.type ?? "press";
      if (type !== "up") this.native.pressKey(stroke.key);
      if (type === "press") await this.sleep(stroke.dwellMs);
      if (type !== "down") this.native.releaseKey(stroke.key);
    }
  }

  async scroll(gesture: ScrollGesture): Promise<void> {
    let previousOffset = 0;
    for (const step of gesture.steps) {
      await this.sleep(Math.max(0, step.offsetMs - previousOffset));
      previousOffset = step.offsetMs;
      this.native.wheel(step.deltaX, step.deltaY);
    }
  }

  async touch(gesture: TouchGesture): Promise<void> {
    throw new Error(`the ${this.platform} OS injector has no touch screen; got ${gesture.fingers.length} fingers`);
  }

  private async tap(button: PointerButton): Promise<void> {
    this.native.pressButton(button);
    await this.sleep(40);
    this.native.releaseButton(button);
  }
}
