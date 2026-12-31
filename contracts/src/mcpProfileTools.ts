// The profile lifecycle tools of the agent-windows-without-frames spec 2.4 (D4),
// show_profile and hide_profile (agent-display spec 2.7) and delete_profile
// (agent-delete-profile spec). They call the core functions of POST
// /api/profiles/:id/launch, /stop, /focus, /show, /hide and DELETE
// /api/profiles/:id. Each takes a required profile, launched or not, so the
// optional profile of the other tools is not added to them.

import { LAUNCH_DISPLAYS, type LaunchDisplay, type LaunchErrorCode } from "./launchDisplay.ts";
import type { McpToolDefinition } from "./mcpSchema.ts";

export const PROFILE_LIFECYCLE_TOOL_NAMES = [
  "launch_profile",
  "stop_profile",
  "focus_profile",
  "show_profile",
  "hide_profile",
  "delete_profile",
] as const;

export type ProfileLifecycleToolName = (typeof PROFILE_LIFECYCLE_TOOL_NAMES)[number];

// The launched argument of list_profiles: true (default) lists the launched
// profiles, false the profiles that do not run, "all" both.
export type ListProfilesLaunched = boolean | "all";

export const LIST_PROFILES_LAUNCHED_VALUES: readonly ListProfilesLaunched[] = [true, false, "all"];

export const launchedProperty = {
  launched: {
    enum: LIST_PROFILES_LAUNCHED_VALUES,
    description:
      'true (default) lists the launched profiles only, false lists the profiles that do not run, and the string "all" lists both. Another value fails with invalid_argument.',
  },
} as const;

// invalid_argument is a profile that matches no profile, or a name that two or
// more profiles share.
export type LaunchProfileErrorCode = "invalid_argument" | Exclude<LaunchErrorCode, "not_launched" | "engine_too_old">;
export type StopProfileErrorCode = "invalid_argument";
export type FocusProfileErrorCode = "invalid_argument" | Extract<LaunchErrorCode, "not_launched">;
// show_not_allowed is a call while the agentDisplay setting is hidden. The
// display codes come from the restart that shows a profile on an older engine.
export type ShowProfileErrorCode =
  | "invalid_argument"
  | "show_not_allowed"
  | Extract<LaunchErrorCode, "not_launched" | "display_unavailable" | "display_failed">;
// not_agent_session is a profile that a person opened.
export type HideProfileErrorCode =
  | "invalid_argument"
  | "not_agent_session"
  | Extract<LaunchErrorCode, "not_launched" | "engine_too_old" | "display_unavailable" | "display_failed">;
export type DeleteProfileErrorCode = "invalid_argument" | "stop_first" | "conflict";

// displayReason says why a launch that the setting asks to hide opened visible:
// the host has no hidden display.
export interface LaunchProfileToolResult {
  id: string;
  name: string;
  display: LaunchDisplay;
  displayReason?: string;
  startPagesOpened: number;
}

export interface StopProfileToolResult {
  id: string;
  name: string;
}

export interface FocusProfileToolResult {
  id: string;
  display: LaunchDisplay;
}

// restarted is true when the engine has no live move, so the show restarted the
// browser and the open page state is gone.
export interface ShowProfileToolResult {
  id: string;
  display: LaunchDisplay;
  restarted: boolean;
}

export interface HideProfileToolResult {
  id: string;
  display: LaunchDisplay;
}

// trashed is false after a permanent delete, and for an ephemeral or a team
// profile, which skip the local trash.
export interface DeleteProfileToolResult {
  id: string;
  name: string;
  trashed: boolean;
}

function profileArgument(what: string) {
  return {
    profile: {
      type: "string",
      description: `The id or the exact name of ${what}. No match, or a name that two or more profiles share, fails with invalid_argument.`,
    },
  } as const;
}

export const profileLifecycleTools: readonly McpToolDefinition[] = [
  {
    name: "launch_profile",
    description:
      "Start a profile that does not run, and make it the focused profile. Returns { id, name, display, startPagesOpened }. " +
      "A profile that this tool starts saves and fills no password, address or card, whatever its formFill option says. " +
      "Leave display out unless the person asked for a display: the agent display choice in Settings then applies. A hidden profile runs where no person sees it, and every tool works on it. " +
      "When Settings asks for a hidden profile and the host has no hidden display, the profile opens visible and the result adds displayReason. An explicit display hidden fails with display_unavailable there, and the message names the gap. " +
      "In the One window mode a visible launch starts off the desktop as a tab behind the active profile of the person, and the person's window stays in front. " +
      "Errors: invalid_argument, invalid_display, already_running, display_unavailable, display_failed, automation_timeout (the engine started too slowly and was stopped; launch it again).",
    inputSchema: {
      type: "object",
      properties: {
        ...profileArgument("the profile to start"),
        display: {
          type: "string",
          enum: LAUNCH_DISPLAYS,
          description:
            "Pass it only when the person asked for a display. With none, the agent display choice in Settings applies. visible draws on the desktop of the person. hidden draws where no person sees it.",
        },
        startPages: { type: "boolean", description: "true (default) opens the start pages of the profile; false opens none." },
      },
      required: ["profile"],
      additionalProperties: false,
    },
  },
  {
    name: "stop_profile",
    description:
      "Stop a profile and close its browser. Returns { id, name }. A profile that does not run stops with no error. Errors: invalid_argument.",
    inputSchema: {
      type: "object",
      properties: { ...profileArgument("the profile to stop") },
      required: ["profile"],
      additionalProperties: false,
    },
  },
  {
    name: "focus_profile",
    description:
      "Make a launched profile the focused profile, so later calls with no profile argument go to it. Returns { id, display }. It raises no window. A profile that does not run fails with not_launched: start it with launch_profile. Errors: invalid_argument, not_launched.",
    inputSchema: {
      type: "object",
      properties: { ...profileArgument("a launched profile") },
      required: ["profile"],
      additionalProperties: false,
    },
  },
  {
    name: "show_profile",
    description:
      "Move a launched profile to the desktop of the person and bring its window to the front. Call it when you need the person, for example to sign in or to confirm a payment, then call hide_profile when the person is done. " +
      "Returns { id, display, restarted }. The page, its forms and its connections stay. restarted true means that an older engine restarted the browser, so take a new snapshot. A visible profile stays visible. " +
      "In the One window mode the profile joins the group as a tab behind the active profile. The person's window stays in front, and the person opens the tab from the profile bar. " +
      "It works while the agent display choice in Settings is Auto or Visible. With Hidden it fails with show_not_allowed: ask the person to press Show in the app, or to choose Auto in Settings. " +
      "Errors: invalid_argument, show_not_allowed, not_launched, display_unavailable, display_failed. After display_failed call it again: it asks the engine anew.",
    inputSchema: {
      type: "object",
      properties: { ...profileArgument("a launched profile") },
      required: ["profile"],
      additionalProperties: false,
    },
  },
  {
    name: "hide_profile",
    description:
      "Move a launched profile off the desktop of the person. It keeps running, and every tool works on it. Returns { id, display }. The page, its forms and its connections stay. A hidden profile stays hidden. " +
      "In the One window mode its tab leaves the group, and its window stays off the desktop. " +
      "It works only on a profile that an agent launched, or that show_profile showed: a window that a person opened fails with not_agent_session. " +
      "Errors: invalid_argument, not_agent_session, not_launched, engine_too_old (the message names the engine version that can hide), display_unavailable, display_failed.",
    inputSchema: {
      type: "object",
      properties: { ...profileArgument("a launched profile") },
      required: ["profile"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_profile",
    description:
      "Delete a profile. A running profile stops first. By default the profile goes to the trash, where a person can restore it; permanent true deletes it and its data at once. " +
      "Returns { id, name, trashed }: trashed is false when nothing went to the trash. " +
      "Errors: invalid_argument, stop_first (a running team profile: stop it first), conflict (the profile is launching or being deleted).",
    inputSchema: {
      type: "object",
      properties: {
        ...profileArgument("the profile to delete"),
        permanent: { type: "boolean", description: "false (default) moves the profile to the trash; true deletes it and its data with no way back." },
      },
      required: ["profile"],
      additionalProperties: false,
    },
  },
];
