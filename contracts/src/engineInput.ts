// Leader input capture, history and window bounds of the engine IPC
// (window-synchronizer spec 2.3 and 2.6). An observer in the browser process
// records the person's input, so the page sees no listener. engine-ipc.md
// documents each method and limit.

import type { Box, PointerButton, TabId, TabTarget } from "./engineIpc.ts";
import type { StartNetworkCaptureResult } from "./engineCapture.ts";
import type { FrameId } from "./engineFrames.ts";

export const INPUT_EVENT_RING_ENTRIES = 2000;

// The upper bound of readInputEvents waitMs.
export const INPUT_WAIT_MAX_MS = 30000;

export type KeyModifier = "Control" | "Alt" | "Meta" | "Shift";

// The element under the pointer, read by a probe in the reserved isolated
// world. box is in top-level viewport CSS pixels. name is cut at 120
// characters and text at 80. nth counts the matches of role and name in the
// frame of the element.
export interface TargetDescriptor {
  frameId: FrameId;
  frameUrl: string;
  frameName: string;
  role: string | null;
  name: string | null;
  tag: string;
  id: string | null;
  testId: string | null;
  text: string | null;
  cssPath: string;
  nth: number;
  box: Box;
  editable: boolean;
}

// seq grows within the session. at is milliseconds since the Unix epoch.
interface InputEventBase {
  seq: number;
  at: number;
  tab: TabId;
}

// x and y are top-level viewport CSS pixels. target comes on a down.
export interface PointerInputEvent extends InputEventBase {
  kind: "pointer";
  type: "down" | "up" | "move";
  x: number;
  y: number;
  button: PointerButton;
  buttons: number;
  clickCount: number;
  modifiers: KeyModifier[];
  pointerType: "mouse" | "touch";
  frameId: FrameId;
  target?: TargetDescriptor | null;
}

// The pointer has not moved for 100 ms.
export interface RestInputEvent extends InputEventBase {
  kind: "rest";
  x: number;
  y: number;
  frameId: FrameId;
  target: TargetDescriptor | null;
}

// Deltas are summed per 50 ms. target comes on the first wheel after a move.
export interface WheelInputEvent extends InputEventBase {
  kind: "wheel";
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
  frameId: FrameId;
  target?: TargetDescriptor | null;
}

// text is the character the key produces, "" for none.
export interface KeyInputEvent extends InputEventBase {
  kind: "key";
  type: "down" | "up";
  key: string;
  code: string;
  modifiers: KeyModifier[];
  text: string;
}

// An IME commit.
export interface TextInputEvent extends InputEventBase {
  kind: "text";
  text: string;
}

// A key or an IME commit in a password field: no key and no text.
export interface RedactedInputEvent extends InputEventBase {
  kind: "redacted";
}

export type NavigationTransition = "typed" | "back" | "forward" | "reload" | "link" | "form" | "other";

// A commit of the primary main frame.
export interface NavigationInputEvent extends InputEventBase {
  kind: "navigation";
  url: string;
  transition: NavigationTransition;
  initiator: "browser" | "page";
}

export interface TabInputEvent extends InputEventBase {
  kind: "tab";
  type: "opened" | "closed" | "activated";
  windowId: string;
  openerTab: TabId | null;
  cause: "user" | "page";
}

export interface FileChooserInputEvent extends InputEventBase {
  kind: "fileChooser";
}

export interface DropInputEvent extends InputEventBase {
  kind: "drop";
}

export type InputEvent =
  | PointerInputEvent
  | RestInputEvent
  | WheelInputEvent
  | KeyInputEvent
  | TextInputEvent
  | RedactedInputEvent
  | NavigationInputEvent
  | TabInputEvent
  | FileChooserInputEvent
  | DropInputEvent;

export type InputEventKind = InputEvent["kind"];

// Omit applied to each member of a union, so the discriminant survives.
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

// waitMs is 0 to INPUT_WAIT_MAX_MS, default 0.
export interface ReadInputEventsParams {
  since?: number;
  limit?: number;
  waitMs?: number;
}

export interface ReadInputEventsResult {
  events: InputEvent[];
  cursor: number;
  truncated: boolean;
  capturing: boolean;
}

export type StartInputCaptureResult = StartNetworkCaptureResult;

export type HistoryAction = "back" | "forward" | "reload";

export type GoHistoryParams = { action: HistoryAction } & TabTarget;

export interface GoHistoryResult {
  url: string;
}

// Screen DIP.
export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

// window is a TabInfo.windowId. With none, the window of the default tab.
export interface GetWindowBoundsParams {
  window?: string;
}

// The show state of a browser window. A minimized window reports the state it restores to.
export const WINDOW_SHOW_STATES = ["normal", "maximized", "fullscreen"] as const;
export type WindowShowState = (typeof WINDOW_SHOW_STATES)[number];

// positioned is false when the platform ignores a client position, as on Wayland.
// restoredBounds are the bounds of the window in the normal state; they equal bounds when the
// state is normal and the window is not minimized.
export interface GetWindowBoundsResult {
  bounds: WindowBounds;
  workArea: WindowBounds;
  positioned: boolean;
  state: WindowShowState;
  minimized: boolean;
  restoredBounds: WindowBounds;
}

// bounds are the normal-state bounds. With state maximized or fullscreen the engine sets the
// bounds first, then the state (one-window spec 2.4 step 2). No state keeps the normal state.
export interface SetWindowBoundsParams {
  window?: string;
  bounds: WindowBounds;
  state?: WindowShowState;
}

export interface SetWindowBoundsResult {
  bounds: WindowBounds;
  positioned: boolean;
}

// The params and the result of setDesktopPresence (agent-display spec 2.3).
// One state covers every window of the engine process.
export interface DesktopPresence {
  onDesktop: boolean;
}

// Starts the engine with every window off the desktop.
export const OFF_DESKTOP_SWITCH = "--antidetect-off-desktop";

// The test-only fakePersonInput request of the fake engine. It is not an
// engine method: the core never sends it, and a real engine answers
// unknown_method. The ring assigns each seq.
export interface FakePersonInputParams {
  events: Array<DistributiveOmit<InputEvent, "seq">>;
}

export interface FakePersonInputResult {
  cursor: number;
}

export const FAKE_PERSON_INPUT_METHOD = "fakePersonInput";
