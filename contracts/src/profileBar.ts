// The window mode and the profile bar (spec docs/specs/2026-12-17-one-window-in-engine.md).
// The core serves ProfileBarState to the bar page, which each member engine shows as a view
// inside its browser window. The engine methods setOneWindow, activateWindow,
// setProfileBarKeys and readProfileBarKeys are in engineIpc.ts.

import type { WindowBounds, WindowShowState } from "./engineInput.ts";

export const WINDOW_MODES = ["separate", "one-window"] as const;
export type WindowMode = (typeof WINDOW_MODES)[number];
export const DEFAULT_WINDOW_MODE: WindowMode = "separate";

export function isWindowMode(value: unknown): value is WindowMode {
  return typeof value === "string" && (WINDOW_MODES as readonly string[]).includes(value);
}

// The side of the browser window that the bar view takes (spec 2.2, D12).
export const PROFILE_BAR_DOCKS = ["bottom", "top", "left", "right"] as const;
export type ProfileBarDock = (typeof PROFILE_BAR_DOCKS)[number];
export const DEFAULT_PROFILE_BAR_DOCK: ProfileBarDock = "bottom";

export function isProfileBarDock(value: unknown): value is ProfileBarDock {
  return typeof value === "string" && (PROFILE_BAR_DOCKS as readonly string[]).includes(value);
}

// The width of a bar view docked on the left or the right, in DIP (spec 2.2).
export const PROFILE_BAR_SIDE_WIDTH = 200;

// The height of a bar view docked at the bottom or the top, in DIP (spec 2.2).
export const PROFILE_BAR_HEIGHT = 40;

// The app id of every member window in one-window mode (spec 2.5, D4): the Wayland app id and
// the X11 WM_CLASS on Linux, the AppUserModelID on Windows. The shell writes its desktop entry.
export const ONE_WINDOW_APP_ID = "antidetect-lw-profiles";

// The engine release that brings setOneWindow (D15). A release takes the Chromium version it
// builds and is published again on a new build, so the date names the first one with the method.
export const ONE_WINDOW_ENGINE_RELEASE = "159.0.8154.58 of 2026-12-18";

// setOneWindow (spec 2.2). With enabled true, barUrl, dock and appId are required. With enabled
// false the engine removes the bar view, the app id and the theme pin (D7).
export interface SetOneWindowParams {
  enabled: boolean;
  barUrl?: string;
  dock?: ProfileBarDock;
  appId?: string;
}

// onDesktop is the desktop presence of the engine after the call (D16).
export interface SetOneWindowResult {
  enabled: boolean;
  onDesktop: boolean;
}

// The requests that a bar page or a pop page sends to its engine (spec 2.8). The page calls
// window.open with one of these paths on its own origin; the engine opens no window and acts:
// - ENGINE_POP_PATH ?kind=<ProfileBarPopKind>&host=<profile id>&x=&y=&w=&h=[&tab=<profile id>]
//   opens the bubble anchored to the rect x, y, w, h in CSS px of the bar view. The bubble
//   loads PROFILE_BAR_POP_PAGE with kind, host and tab on the bar's origin. tab names the
//   profile of a hover card.
// - ENGINE_POP_CLOSE_PATH closes the bubble of the window.
// - ENGINE_SHOW_MAIN_PATH reports the showMain event with an activation token.
export const ENGINE_POP_PATH = "/__antidetect-engine/pop";
export const ENGINE_POP_CLOSE_PATH = "/__antidetect-engine/pop-close";
export const ENGINE_SHOW_MAIN_PATH = "/__antidetect-engine/show-main";
export const PROFILE_BAR_PAGE = "/profile-bar";
export const PROFILE_BAR_POP_PAGE = "/profile-bar/pop";
export const PROFILE_BAR_POP_KINDS = ["launch", "menu", "card"] as const;
export type ProfileBarPopKind = (typeof PROFILE_BAR_POP_KINDS)[number];
// The bubble takes the size that the pop page reports, up to this size in DIP (spec 2.8).
export const PROFILE_BAR_POP_MAX_WIDTH = 480;
export const PROFILE_BAR_POP_MAX_HEIGHT = 640;

export function isProfileBarPopKind(value: unknown): value is ProfileBarPopKind {
  return typeof value === "string" && (PROFILE_BAR_POP_KINDS as readonly string[]).includes(value);
}

// The tab width and the width a tab shrinks to before the bar scrolls (spec 2.4).
export const PROFILE_TAB_WIDTH = 200;
export const PROFILE_TAB_MIN_WIDTH = 120;

// "stopped" is a profile whose engine exited with no stop call (spec 2.4).
export type ProfileBarTabState = "launching" | "running" | "stopped";

export interface ProfileBarTab {
  id: string;
  state: ProfileBarTabState;
}

// Each notice shows once per core run (spec 2.5, A5).
export type ProfileBarNotice = "placement_unsupported" | "activation_failed";

export interface ProfileBarState {
  mode: WindowMode;
  dock: ProfileBarDock;
  // Every member is off the desktop, for example after a close while the profile has two or more
  // normal windows.
  hidden: boolean;
  // True in one-window mode while the bar has a tab.
  open: boolean;
  // Launch order until a person moves a tab.
  tabs: ProfileBarTab[];
  activeId: string | null;
  // The running profiles on the hidden display, which get no tab.
  hiddenIds: string[];
  // The running profiles in a window sync, which stay separate windows (D14).
  syncIds: string[];
  // The running profiles whose engine lacks setOneWindow and stays a separate window (D15).
  // They need ONE_WINDOW_ENGINE_RELEASE.
  needsEngine: string[];
  notices: ProfileBarNotice[];
}

export type ProfileBarStep = "next" | "previous";

// The body of POST /api/profile-bar/tabs/:id/move. index is the 0-based place, and past the end
// puts the tab last. Refusals: 404 no_such_tab, 422 invalid_index.
export interface MoveProfileBarTabRequest {
  index: number;
}

// The event ring of the engine in one-window mode (spec 2.4, 2.6):
// - A reserved key: Ctrl+Alt+1 to 9 give "index" with index 1 to 9, Ctrl+Alt+PageDown "next",
//   Ctrl+Alt+PageUp "previous".
// - "barInput": a mouse press in the bar view or its bubble.
// - "showMain": the bar page asked for the home screen (ENGINE_SHOW_MAIN_PATH).
// - "windowClose": a close of the window by the person (the close button, Alt+F4,
//   Ctrl+Shift+W, or the close of the last tab). The engine kept the window. lastWindow true
//   comes from an engine that holds only the close of the profile's last normal window, and the
//   core stops the profile. An older engine sends none: the core then counts the windows, stops
//   with one and hides the group with more.
// - "exiting": the engine quits by the person (Exit of the browser menu). restoredBounds and
//   state are those of its last active normal window, so the next member takes them.
// activationToken is an xdg_activation_v1 token that the engine took for the input on a
// Wayland desktop, so another engine window can come to the front. Absent elsewhere.
export type ProfileBarKeyEvent =
  | { seq: number; at: number; action: "index"; index: number; activationToken?: string }
  | { seq: number; at: number; action: ProfileBarStep; activationToken?: string }
  | { seq: number; at: number; action: "barInput" | "showMain"; activationToken?: string }
  | { seq: number; at: number; action: "windowClose"; lastWindow?: true }
  | {
      seq: number;
      at: number;
      action: "exiting";
      restoredBounds: WindowBounds;
      state: WindowShowState;
    };

export interface ReadProfileBarKeysParams {
  since?: number;
  // 0 to 30000. The read answers at the first event above since, or at the deadline.
  waitMs?: number;
}

export interface ReadProfileBarKeysResult {
  events: ProfileBarKeyEvent[];
  cursor: number;
}

// token is an xdg_activation_v1 token of a recent person input, from the desktop shell or from
// the engine that took the input (spec 2.4). Only a Wayland engine reads it.
export interface ActivateWindowParams {
  window?: string;
  token?: string;
}

// activated is true when the window is the active window after the call.
export interface ActivateWindowResult {
  activated: boolean;
}

// A request of the core to the desktop shell, which long-polls GET /api/shell/requests.
// showMain: bring the home screen to the front, with the token of the person's input.
export interface ShellRequest {
  kind: "showMain";
  token?: string;
}

export interface ShellRequestsResult {
  request: ShellRequest | null;
}
