// The shared types of a window sync (window-synchronizer spec 2.5, 2.7, 2.8).
// A SyncAction is one leader action that every follower replays with its own
// target match, path and timing. A target and a text stay in process memory.

import type { HistoryAction, KeyModifier, PointerButton, TabId, TargetDescriptor } from "@antidetect/contracts";

export type SyncRunState = "idle" | "starting" | "running" | "paused";

export type FollowerStatus = "in_sync" | "lagging" | "diverged" | "error";

export type DivergeReason =
  | "page_mismatch"
  | "page_timeout"
  | "navigation_failed"
  | "target_not_found"
  | "focus_lost"
  | "tab_missing"
  | "challenge"
  | "dialog_outcome"
  | "unsupported_action";

export type ErrorReason = "session_stopped" | "engine_error" | "timeout";

export interface SyncJitter {
  minMs: number;
  maxMs: number;
}

export const DEFAULT_JITTER: SyncJitter = { minMs: 400, maxMs: 2500 };

// maxMs ranges from the chosen minMs up to maxMs.limit.
export const JITTER_LIMITS = {
  minMs: { min: 0, max: 10000 },
  maxMs: { limit: 30000 },
} as const;

// A jitter maximum under this shows the Lockstep warning.
export const LOCKSTEP_MAX_MS = 200;

export const MAX_FOLLOWERS = 20;

interface ActionBase {
  // The leader time of the first event of the action, ms since the Unix epoch.
  at: number;
  leaderTab: TabId;
}

export interface ClickAction extends ActionBase {
  kind: "click" | "doubleClick";
  button: PointerButton;
  modifiers: KeyModifier[];
  target: TargetDescriptor | null;
}

// deltaX and deltaY are CSS pixels from the press point to the release point.
export interface DragAction extends ActionBase {
  kind: "drag";
  button: PointerButton;
  target: TargetDescriptor | null;
  deltaX: number;
  deltaY: number;
}

export interface HoverAction extends ActionBase {
  kind: "hover";
  target: TargetDescriptor;
}

// The leader's focus at a text run, as the follower checks it before it types.
// click: target, the editable element of the leader's last click, holds focus.
// none: the last click hit an element that takes no text, so no text field
// may hold focus. unknown: a Tab key, a label click or a page load moved the
// focus, so a text field that is not a password field must hold it.
export type TextFocus = "click" | "none" | "unknown";

export interface TextAction extends ActionBase {
  kind: "text";
  text: string;
  focus: TextFocus;
  // Set only with focus "click".
  target: TargetDescriptor | null;
}

export interface KeyAction extends ActionBase {
  kind: "key";
  key: string;
  modifiers: KeyModifier[];
}

export interface ScrollAction extends ActionBase {
  kind: "scroll";
  deltaX: number;
  deltaY: number;
  target: TargetDescriptor | null;
}

export interface NavigateAction extends ActionBase {
  kind: "navigate";
  url: string;
}

// url is the page the leader reached.
export interface HistoryNavAction extends ActionBase {
  kind: "history";
  action: HistoryAction;
  url: string;
}

// A navigation the leader page started. The follower's own input starts its
// own navigation, so the follower only checks the page.
export interface PageNavigationAction extends ActionBase {
  kind: "pageNavigation";
  url: string;
}

// leaderTab is the new leader tab.
export interface NewTabAction extends ActionBase {
  kind: "newTab";
  url: string | null;
}

export interface CloseTabAction extends ActionBase {
  kind: "closeTab";
}

// A tab that a leader page opened. leaderTab is the new leader tab.
export interface PageTabAction extends ActionBase {
  kind: "pageTab";
  openerTab: TabId | null;
}

export interface UnsupportedAction extends ActionBase {
  kind: "unsupported";
  what: "fileChooser" | "drop";
}

// A key in a password field: no key and no text (D11).
export interface RedactedAction extends ActionBase {
  kind: "redacted";
}

export type SyncAction =
  | ClickAction
  | DragAction
  | HoverAction
  | TextAction
  | KeyAction
  | ScrollAction
  | NavigateAction
  | HistoryNavAction
  | PageNavigationAction
  | NewTabAction
  | CloseTabAction
  | PageTabAction
  | UnsupportedAction
  | RedactedAction;

export type SyncActionKind = SyncAction["kind"];

export interface FollowerSnapshot {
  profileId: string;
  name: string;
  status: FollowerStatus;
  reason: DivergeReason | ErrorReason | null;
  detail: string | null;
  queued: number;
  // How far the oldest queued action is past its planned start, in ms; 0 when none is late.
  lagMs: number;
  lastAction: { kind: SyncActionKind; at: number } | null;
}
