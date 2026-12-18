// The input-injection types (spec section 2.7). A planner builds a human-shaped
// gesture, and an InputInjector emits it. The OS injector drives the real input
// layer; the engine injector sends it over the IPC; the recording injector
// stores the gesture for a test to read.

import type { KeyGesture, PointerGesture, ScrollGesture, TabId, TouchGesture } from "@antidetect/contracts";

// A real platform drives SendInput, CGEvent or uinput. "engine" sends each
// gesture to the engine in one dispatchGesture call. "fake" is the recording
// injector used in tests.
export type InjectorPlatform = "windows" | "macos" | "linux" | "engine" | "fake";

// The three platforms that carry a native input binding.
export type NativePlatform = "windows" | "macos" | "linux";

// The engine IPC carries the gestures, so the contract owns their types.
export type {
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
} from "@antidetect/contracts";

// The platform interface. Each platform emits a planned gesture below the page,
// so the page sees a real input event with no automation flag. The tab names
// the engine tab a gesture targets; only the engine injector can address a tab.
export interface InputInjector {
  readonly platform: InjectorPlatform;
  pointer(gesture: PointerGesture, tab?: TabId): Promise<void>;
  keys(gesture: KeyGesture, tab?: TabId): Promise<void>;
  scroll(gesture: ScrollGesture, tab?: TabId): Promise<void>;
  touch(gesture: TouchGesture, tab?: TabId): Promise<void>;
}
