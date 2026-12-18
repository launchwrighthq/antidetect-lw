// The fake injector for tests. It records each gesture instead of touching the
// OS, so a test reads back the human-shaped path, key timing and scroll steps.

import type { InjectorPlatform, InputInjector, KeyGesture, PointerGesture, ScrollGesture, TouchGesture } from "./types.ts";

export class RecordingInjector implements InputInjector {
  readonly platform: InjectorPlatform = "fake";
  readonly pointerGestures: PointerGesture[] = [];
  readonly keyGestures: KeyGesture[] = [];
  readonly scrollGestures: ScrollGesture[] = [];
  readonly touchGestures: TouchGesture[] = [];

  async pointer(gesture: PointerGesture): Promise<void> {
    this.pointerGestures.push(gesture);
  }

  async keys(gesture: KeyGesture): Promise<void> {
    this.keyGestures.push(gesture);
  }

  async scroll(gesture: ScrollGesture): Promise<void> {
    this.scrollGestures.push(gesture);
  }

  async touch(gesture: TouchGesture): Promise<void> {
    this.touchGestures.push(gesture);
  }
}
