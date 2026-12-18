// The extension tools of extension-automation spec 2.4 to 2.8. Each fails with
// extension_automation_off while the extension switch of the profile is off.
// The four lifecycle tools also work on a stopped profile, so they carry their
// own profile argument. run_extension_command and the two menu tools take the
// tab of mcpTools.ts; the others act on the whole profile.

import {
  EXTENSION_BACKGROUND_CONTEXTS,
  EXTENSION_SITE_ACCESS,
  EXTENSION_SURFACE_KINDS,
  WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS,
  WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS_MAX,
} from "./extensionAutomation.ts";
import { frameIdProperty, pointProperties, type McpToolDefinition } from "./mcpSchema.ts";

export const EXTENSION_LIFECYCLE_TOOL_NAMES = [
  "list_extensions",
  "install_extension",
  "set_extension_enabled",
  "remove_extension_data",
] as const;
export type ExtensionLifecycleToolName = (typeof EXTENSION_LIFECYCLE_TOOL_NAMES)[number];

export const EXTENSION_TAB_TOOL_NAMES = ["run_extension_command", "list_extension_menu_items", "run_extension_menu_item"] as const;

const OFF = "Fails with extension_automation_off while the extension switch of the profile is off.";

const extensionProperty = {
  extension: { type: "string", description: "The 32-letter extension id, from list_extensions." },
} as const;

const toolbarWindowProperty = {
  window: {
    type: "string",
    description: "A windowId from list_tabs. Omit it for the last active normal window that shows a toolbar.",
  },
} as const;

const lifecycleProfileProperty = {
  profile: {
    type: "string",
    description: "A profile id or exact name, launched or stopped. Omit it to use the focused profile.",
  },
} as const;

const lifecycleTools: readonly McpToolDefinition[] = [
  {
    name: "list_extensions",
    description:
      "List the extensions of the profile: each extension of the launch set and each extension that the browser holds now. " +
      "Returns { extensions }: each with id, name, version, manifestVersion, loaded, inLaunchSet, source (group, profile or null), action ({ title, popup } or null), sidePanel, worker, optionsPage, commands ([{ name, description, shortcut }]) and siteAccess (on_click, on_site, on_all_sites or null). " +
      `It also works on a stopped profile. ${OFF}`,
    inputSchema: { type: "object", properties: { ...lifecycleProfileProperty }, additionalProperties: false },
  },
  {
    name: "install_extension",
    description:
      "Add an extension to the library and turn it on for this profile only. No group changes. A running profile loads it at once. An extension that is in the library already gets the on row and the load. " +
      "Returns { entry, permissions }: the list_extensions entry and the permissions of the manifest. " +
      `Errors: the stage and download codes of the library Add dialog, such as invalid_input, no_manifest and unsafe_archive. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          description: "A Chrome Web Store link, a store id, or an absolute path of a .crx file or a folder on the core's host.",
        },
        ...lifecycleProfileProperty,
      },
      required: ["source"],
      additionalProperties: false,
    },
  },
  {
    name: "set_extension_enabled",
    description:
      "Turn an extension of the library on or off for this profile, as the editor does. A running profile loads it, or unloads it and closes its pages, at once. Its data stays. " +
      `Returns the list_extensions entry. Errors: extension_not_in_library, live_load_failed, unload_failed. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        ...extensionProperty,
        enabled: { type: "boolean", description: "true turns the extension on, false turns it off." },
        ...lifecycleProfileProperty,
      },
      required: ["extension", "enabled"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_extension_data",
    description:
      "Clear the stored data of an extension in this profile. The clear applies at the next launch. " +
      `Returns { removesAt: "next_launch" }. Errors: extension_not_in_library. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: { ...extensionProperty, ...lifecycleProfileProperty },
      required: ["extension"],
      additionalProperties: false,
    },
  },
];

const surfaceTools: readonly McpToolDefinition[] = [
  {
    name: "click_extension_action",
    description:
      "Click the toolbar button of an extension, as a person does. The extension gets activeTab access to the active tab of the window. " +
      'Returns { outcome: "popup", tab } with the popup id when the extension shows a popup, or { outcome: "clicked" } when it gets action.onClicked. ' +
      "The popup stays open when another window takes focus. close_tab closes it. " +
      `Errors: extension_not_loaded, no_action, action_disabled, no_toolbar_window, popup_failed. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: { ...extensionProperty, ...toolbarWindowProperty },
      required: ["extension"],
      additionalProperties: false,
    },
  },
  {
    name: "open_extension_page",
    description:
      "Open a page of an extension and return { tab }. With no path it opens the options page. " +
      `Errors: extension_not_loaded, no_options_page, invalid_extension_path. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        ...extensionProperty,
        path: {
          type: "string",
          description:
            "A path in the extension, such as onboarding.html#start. It must not start with / and must not hold .., : or \\ (invalid_extension_path).",
        },
        window: {
          type: "boolean",
          description: "true (default) opens a new window. false opens a background tab in the last active normal window.",
        },
      },
      required: ["extension"],
      additionalProperties: false,
    },
  },
  {
    name: "open_extension_side_panel",
    description:
      "Open the side panel of an extension in one window and return { tab } with the panel id. " +
      `Errors: extension_not_loaded, no_side_panel, no_toolbar_window. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: { ...extensionProperty, ...toolbarWindowProperty },
      required: ["extension"],
      additionalProperties: false,
    },
  },
  {
    name: "wait_for_extension_surface",
    description:
      "Wait for a new extension page, extension window, toolbar popup or side panel, such as the confirm window of a wallet. " +
      "It reads list_tabs at the call, then polls every 100 ms, and returns the list_tabs entry of the first surface that is new and matches the filters. " +
      `Errors: timeout. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        extension: { type: "string", description: "Wait only for a surface of this extension id." },
        kind: { type: "string", enum: EXTENSION_SURFACE_KINDS, description: "Wait only for a surface of this kind." },
        timeoutMs: {
          type: "integer",
          minimum: 0,
          maximum: WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS_MAX,
          description: `How long to wait, in milliseconds. Default ${WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS}, at most ${WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS_MAX}. A wait that runs out fails with timeout (HTTP 408).`,
        },
      },
      additionalProperties: false,
    },
  },
];

const scriptAndControlTools: readonly McpToolDefinition[] = [
  {
    name: "evaluate_extension_background",
    description:
      "Run script in the service worker or the offscreen document of an extension, with every chrome.* API that the manifest grants. A stopped worker starts first. " +
      "The script may return a promise. The answer has the shape of the evaluate answer, and the size limits of evaluate apply. " +
      `Errors: extension_not_loaded, no_worker, worker_start_timeout, no_offscreen_document. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        ...extensionProperty,
        script: { type: "string", description: "The script to run." },
        context: {
          type: "string",
          enum: EXTENSION_BACKGROUND_CONTEXTS,
          description: "worker (default) runs in the service worker. offscreen runs in the main world of the offscreen document.",
        },
      },
      required: ["extension", "script"],
      additionalProperties: false,
    },
  },
  {
    name: "read_extension_prompts",
    description:
      "List the open permission prompts of extensions (chrome.permissions.request). " +
      'Returns { prompts }: each with id, extensionId, kind "permissions", permissions, origins and since. ' +
      `The person sees each prompt too. ${OFF}`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "answer_extension_prompt",
    description:
      "Accept or deny an open permission prompt of an extension. The first answer, of the person or of an agent, closes the prompt. " +
      `Returns { accepted }. Errors: no_prompt. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "A prompt id from read_extension_prompts." },
        accept: { type: "boolean", description: "true grants the permissions, false denies them." },
      },
      required: ["id", "accept"],
      additionalProperties: false,
    },
  },
  {
    name: "set_extension_site_access",
    description:
      "Set the site access of an extension, as the puzzle menu does. on_click withdraws host access until a click on the extension. on_site gives access to the site of url. on_all_sites gives access to every site the manifest names. " +
      `Returns { access }. Errors: extension_not_loaded, no_host_permissions, invalid_url. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        ...extensionProperty,
        access: { type: "string", enum: EXTENSION_SITE_ACCESS, description: "on_click, on_site or on_all_sites." },
        url: { type: "string", description: "An absolute URL of the site. Required with on_site." },
      },
      required: ["extension", "access"],
      additionalProperties: false,
    },
  },
  {
    name: "run_extension_command",
    description:
      "Run a chrome.commands command of an extension with the tab, as its keyboard shortcut does. The page does not get the key chord. The command _execute_action clicks the toolbar button, as click_extension_action does. list_extensions names the commands. " +
      `Returns { ran: true }. Errors: extension_not_loaded, unknown_command. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        ...extensionProperty,
        command: { type: "string", description: "A command name from list_extensions, such as _execute_action." },
      },
      required: ["extension", "command"],
      additionalProperties: false,
    },
  },
  {
    name: "list_extension_menu_items",
    description:
      "Right-click a viewport point with a human gesture, read the extension items of the context menu, then close the menu. The page gets the contextmenu event. " +
      `Returns { items }: each with extensionId, id, parentId, title, type, checked and enabled. Errors: no_menu. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: { ...pointProperties, ...frameIdProperty },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
  {
    name: "run_extension_menu_item",
    description:
      "Right-click a viewport point with a human gesture and run one extension item of the context menu. The item gets the context of the point: link, image, selection or page. " +
      `Returns { ran: true }. Errors: unknown_menu_item, item_disabled. ${OFF}`,
    inputSchema: {
      type: "object",
      properties: {
        ...pointProperties,
        ...extensionProperty,
        item: { type: "string", description: "An item id from list_extension_menu_items." },
        ...frameIdProperty,
      },
      required: ["x", "y", "extension", "item"],
      additionalProperties: false,
    },
  },
];

export const extensionTools: readonly McpToolDefinition[] = [...lifecycleTools, ...surfaceTools, ...scriptAndControlTools];

export const EXTENSION_TOOL_NAMES: readonly string[] = extensionTools.map((tool) => tool.name);
