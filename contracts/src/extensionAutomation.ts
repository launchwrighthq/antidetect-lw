// Agent automation of extensions (extension-automation spec). The switch
// automation.extensions of profileOptions.ts gates every name of this file.
// The engine IPC shapes live in engineIpc.ts, the MCP tools in
// mcpExtensionTools.ts.

import type { EngineExtensionInfo } from "./engineIpc.ts";

// The kind of one listTabs entry (spec 2.3). An engine before extension
// automation sends no kind, which means "tab".
export const TAB_KINDS = ["tab", "extension_page", "extension_window", "extension_popup", "side_panel"] as const;
export type TabKind = (typeof TAB_KINDS)[number];

export type ExtensionSurfaceKind = Exclude<TabKind, "tab">;
export const EXTENSION_SURFACE_KINDS: readonly ExtensionSurfaceKind[] = [
  "extension_page",
  "extension_window",
  "extension_popup",
  "side_panel",
];

// The host access of an extension, as the puzzle menu sets it (spec 2.6).
export const EXTENSION_SITE_ACCESS = ["on_click", "on_site", "on_all_sites"] as const;
export type ExtensionSiteAccess = (typeof EXTENSION_SITE_ACCESS)[number];

// Where evaluate_extension_background runs its script (spec 2.5).
export const EXTENSION_BACKGROUND_CONTEXTS = ["worker", "offscreen"] as const;
export type ExtensionBackgroundContext = (typeof EXTENSION_BACKGROUND_CONTEXTS)[number];

// The deadline of wait_for_extension_surface and the gap between two listTabs
// reads of its poll, in milliseconds (spec 2.4, D19).
export const WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS = 30_000;
export const WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS_MAX = 120_000;
export const WAIT_FOR_EXTENSION_SURFACE_POLL_MS = 100;

// Where a launch-set extension comes from: a group row or a profile on row.
export type ExtensionEntrySource = "group" | "profile";

// One list_extensions entry (spec 2.8): an extension of the launch set or one
// loaded now. loaded is true when the running engine holds it enabled. source
// is null for a loaded extension outside the launch set.
export interface ExtensionEntry extends EngineExtensionInfo {
  loaded: boolean;
  inLaunchSet: boolean;
  source: ExtensionEntrySource | null;
}

export interface ListExtensionsToolResult {
  extensions: ExtensionEntry[];
}

// permissions lists the permissions and host permissions of the manifest.
export interface InstallExtensionToolResult {
  entry: ExtensionEntry;
  permissions: string[];
}

export interface RemoveExtensionDataToolResult {
  removesAt: "next_launch";
}

// The error codes of spec 2.13. invalid_automation_extensions comes from the
// options route. The engine gives the codes of a running profile, and the core
// gives engine_without_extension_automation, extension_not_in_library,
// invalid_extension_path and the codes of a stopped profile.
export const EXTENSION_AUTOMATION_ERROR_CODES = [
  "extension_automation_off",
  "engine_without_extension_automation",
  "extension_not_loaded",
  "extension_not_in_library",
  "no_action",
  "action_disabled",
  "no_toolbar_window",
  "popup_failed",
  "no_options_page",
  "invalid_extension_path",
  "no_side_panel",
  "no_worker",
  "worker_start_timeout",
  "no_offscreen_document",
  "no_prompt",
  "no_host_permissions",
  "invalid_url",
  "unknown_command",
  "no_menu",
  "unknown_menu_item",
  "item_disabled",
  "live_load_failed",
  "unload_failed",
  "invalid_automation_extensions",
] as const;
export type ExtensionAutomationErrorCode = (typeof EXTENSION_AUTOMATION_ERROR_CODES)[number];

// The codes that a tool call can give, so every code but the options route one.
export type ExtensionToolErrorCode = Exclude<ExtensionAutomationErrorCode, "invalid_automation_extensions">;
