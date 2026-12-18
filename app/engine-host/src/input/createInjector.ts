// Select the input injector for a platform. With a native port, it builds the OS
// injector. Without one, it asks the platform factory, which throws in this
// release because no native binding ships yet (see nativeInput.ts).

import type { InputInjector, NativePlatform } from "./types.ts";
import {
  linuxNativeInput,
  macosNativeInput,
  windowsNativeInput,
  type NativeInput,
} from "./nativeInput.ts";
import { OsInputInjector } from "./osInjector.ts";

export interface CreateInjectorOptions {
  platform?: NativePlatform;
  native?: NativeInput;
  sleep?: (ms: number) => Promise<void>;
}

export function detectPlatform(platform: NodeJS.Platform = process.platform): NativePlatform {
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "macos";
  if (platform === "linux") return "linux";
  throw new Error(`unsupported platform for input injection: ${platform}`);
}

export function createInputInjector(options: CreateInjectorOptions = {}): InputInjector {
  const platform = options.platform ?? detectPlatform();
  const native = options.native ?? nativeInputFor(platform);
  return new OsInputInjector(native, { sleep: options.sleep });
}

function nativeInputFor(platform: NativePlatform): NativeInput {
  switch (platform) {
    case "windows":
      return windowsNativeInput();
    case "macos":
      return macosNativeInput();
    case "linux":
      return linuxNativeInput();
  }
}
