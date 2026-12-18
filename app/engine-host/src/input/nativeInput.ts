// The native input port (spec section 2.7). Each platform binding emits one
// low-level event: a mouse move, a button, a key or a wheel tick. Windows binds
// SendInput, macOS binds CGEvent and Linux binds uinput. The OS injector walks a
// planned gesture and calls these primitives with human timing.
//
// This release ships no native binding, so each factory throws. The core service
// supplies a real NativeInput once the binding is built; a test supplies a
// recording port.

import type { NativePlatform, PointerButton } from "./types.ts";

export interface NativeInput {
  readonly platform: NativePlatform;
  moveMouse(x: number, y: number): void;
  pressButton(button: PointerButton): void;
  releaseButton(button: PointerButton): void;
  pressKey(key: string): void;
  releaseKey(key: string): void;
  wheel(deltaX: number, deltaY: number): void;
}

export class NativeInputUnavailableError extends Error {
  readonly platform: NativePlatform;

  constructor(platform: NativePlatform, api: string) {
    super(`native input binding for ${platform} (${api}) is not built in this release`);
    this.name = "NativeInputUnavailableError";
    this.platform = platform;
  }
}

export function windowsNativeInput(): NativeInput {
  throw new NativeInputUnavailableError("windows", "SendInput");
}

export function macosNativeInput(): NativeInput {
  throw new NativeInputUnavailableError("macos", "CGEvent");
}

export function linuxNativeInput(): NativeInput {
  throw new NativeInputUnavailableError("linux", "uinput");
}
