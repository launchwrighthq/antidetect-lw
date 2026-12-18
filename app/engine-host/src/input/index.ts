// Public surface of the input-injection module.

export type {
  InjectorPlatform,
  NativePlatform,
  PointerButton,
  Point,
  MouseSample,
  PointerActionKind,
  PointerGesture,
  KeyStroke,
  KeyStrokeType,
  KeyGesture,
  ScrollStep,
  ScrollGesture,
  TouchGesture,
  InputInjector,
} from "./types.ts";
export { planMousePath, type MousePathOptions } from "./humanMousePath.ts";
export { planKeyTiming, planKeyPress, type KeyTimingOptions } from "./humanKeyTiming.ts";
export { planScroll, type ScrollOptions } from "./humanScroll.ts";
export { planPinch, planRotate, type TouchPathOptions } from "./humanTouch.ts";
export { RecordingInjector } from "./recordingInjector.ts";
export { EngineInputInjector, type EngineInputInjectorOptions } from "./engineInputInjector.ts";
export { OsInputInjector, type OsInjectorDeps } from "./osInjector.ts";
export {
  NativeInputUnavailableError,
  windowsNativeInput,
  macosNativeInput,
  linuxNativeInput,
  type NativeInput,
} from "./nativeInput.ts";
export { createInputInjector, detectPlatform, type CreateInjectorOptions } from "./createInjector.ts";
