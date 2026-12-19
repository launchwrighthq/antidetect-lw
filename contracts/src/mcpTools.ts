// The MCP tool list of spec section 2.7, the agent-control spec and the
// browser-client spec 2.8, as data the @antidetect/mcp package consumes. A ref
// comes from a prior snapshot. evaluate, wait_for_function and locator_evaluate
// run caller script; the other locator tools and page_content run only their
// own isolated-world reads.

import { BACKUP_TOOL_NAMES, backupTools } from "./mcpBackupTools.ts";
import { captchaTools } from "./mcpCaptchaTools.ts";
import { cookieFileTools } from "./mcpCookieTools.ts";
import { downloadTools } from "./mcpDownloadTools.ts";
import { EXTENSION_LIFECYCLE_TOOL_NAMES, EXTENSION_TAB_TOOL_NAMES, EXTENSION_TOOL_NAMES, extensionTools } from "./mcpExtensionTools.ts";
import { locatorTools } from "./mcpLocatorTools.ts";
import { networkTools } from "./mcpNetworkTools.ts";
import { heldInputTools } from "./mcpHeldInputTools.ts";
import { pageTools } from "./mcpPageTools.ts";
import { PROXY_PROFILE_TOOL_NAMES, proxyArgumentSchema, proxyTools } from "./mcpProxyTools.ts";
import { launchedProperty, profileLifecycleTools, PROFILE_LIFECYCLE_TOOL_NAMES } from "./mcpProfileTools.ts";
import {
  boxSchema,
  buttonProperty,
  frameIdProperty,
  keyChordProperties,
  modifiersProperty,
  pathsProperty,
  pointProperties,
  profileProperty,
  refProperty,
  type McpToolDefinition,
} from "./mcpSchema.ts";

export type { JsonSchemaObject, McpToolDefinition } from "./mcpSchema.ts";
export { KEY_MODIFIERS, MAX_DRAG_WAYPOINTS } from "./mcpSchema.ts";
export { SOLVE_CAPTCHA_TIMEOUT_MS, SOLVE_CAPTCHA_TIMEOUT_MS_MAX, SOLVE_CAPTCHA_TIMEOUT_MS_MIN } from "./mcpCaptchaTools.ts";
export { INSERT_TEXT_MAX_LENGTH, PINCH_SCALE, ROTATE_DEGREES_MAX, TOUCH_GESTURE_MS_DEFAULT } from "./mcpHeldInputTools.ts";
export { LIST_PROFILES_LAUNCHED_VALUES, PROFILE_LIFECYCLE_TOOL_NAMES } from "./mcpProfileTools.ts";
export { BACKUP_TOOL_NAMES } from "./mcpBackupTools.ts";
export type {
  BackupJobState,
  BackupProfileToolResult,
  BackupToolEntry,
  BackupToolJob,
  BackupToolName,
  ListBackupsToolResult,
} from "./mcpBackupTools.ts";
export { PROXY_PROFILE_TOOL_NAMES, PROXY_TOOL_NAMES } from "./mcpProxyTools.ts";
export type { ProxyToolName } from "./mcpProxyTools.ts";
export { EXTENSION_LIFECYCLE_TOOL_NAMES, EXTENSION_TAB_TOOL_NAMES, EXTENSION_TOOL_NAMES } from "./mcpExtensionTools.ts";
export type { ExtensionLifecycleToolName } from "./mcpExtensionTools.ts";
export type {
  DeleteProfileErrorCode,
  DeleteProfileToolResult,
  FocusProfileErrorCode,
  FocusProfileToolResult,
  HideProfileErrorCode,
  HideProfileToolResult,
  LaunchProfileErrorCode,
  LaunchProfileToolResult,
  ListProfilesLaunched,
  ProfileLifecycleToolName,
  ShowProfileErrorCode,
  ShowProfileToolResult,
  StopProfileErrorCode,
  StopProfileToolResult,
} from "./mcpProfileTools.ts";

// Every tab-scoped tool takes an optional tab (agent-control spec 2.13). With
// none, the call drives the active tab of the profile's last active window.
const tabProperty = {
  tab: {
    type: "string",
    description: "A tab id from list_tabs or new_tab. Omit it to drive the active tab of the last active window.",
  },
} as const;

const waitUntilProperty = {
  waitUntil: {
    type: "string",
    enum: ["commit", "domcontentloaded", "load", "networkidle"],
    description: "The load state to reach before the call returns. Default load.",
  },
} as const;

// go_back, go_forward and reload answer { url } after the load state
// (agent-input-gaps spec 2.4).
function historyTool(name: string, description: string): McpToolDefinition {
  return {
    name,
    description: `${description} Returns the committed url after the navigation reaches waitUntil.`,
    inputSchema: { type: "object", properties: { ...waitUntilProperty }, additionalProperties: false },
  };
}

// The tools that act on the whole profile, so they take no tab.
const profileWideTools = new Set([
  "list_profiles",
  "get_cookies",
  "set_cookies",
  "clear_cookies",
  "import_cookies",
  "export_cookies",
  "list_tabs",
  "new_tab",
  ...EXTENSION_TOOL_NAMES.filter((name) => !(EXTENSION_TAB_TOOL_NAMES as readonly string[]).includes(name)),
]);

const toolsWithoutProfile: readonly McpToolDefinition[] = [
  {
    name: "navigate",
    description:
      "Load a URL in the profile and return the committed url and the HTTP status of the main document. A navigation that does not commit fails with navigation_failed and its ERR_* name.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The absolute URL to load." },
        ...waitUntilProperty,
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  historyTool("go_back", "Go back one entry in the tab's session history, as the toolbar Back button does. No back entry fails with no_history."),
  historyTool("go_forward", "Go forward one entry in the tab's session history, as the toolbar Forward button does. No forward entry fails with no_history."),
  historyTool("reload", "Reload the current entry of the tab, as the toolbar Reload button does."),
  {
    name: "snapshot",
    description: "Return the accessibility tree and the visible elements with stable references. A node and its element carry the states checked, pressed, disabled, expanded and selected where they apply.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "screenshot",
    description:
      "Return a PNG screenshot of the viewport. ref clips it to one element. clip clips it to a rectangle in top-level viewport CSS pixels. frameId alone clips it to the box of that frame; with clip, to the overlap of both. ref goes alone, without clip or frameId. A clip outside the viewport fails with out_of_viewport.",
    inputSchema: {
      type: "object",
      properties: { ...refProperty, clip: boxSchema, ...frameIdProperty },
      additionalProperties: false,
    },
  },
  {
    name: "click",
    description:
      "Move the human mouse path to an element and click it. An element out of view is first scrolled into view by a human wheel; one that stays out of view fails with out_of_viewport.",
    inputSchema: {
      type: "object",
      properties: { ...refProperty },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  {
    name: "double_click",
    description: "Move the human mouse path to an element and double-click it.",
    inputSchema: {
      type: "object",
      properties: { ...refProperty },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  {
    name: "hover",
    description: "Move the human mouse path to an element and rest on it.",
    inputSchema: {
      type: "object",
      properties: { ...refProperty },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  {
    name: "mouse_move",
    description:
      "Move the mouse on a human path from its last point to a viewport point, with no click. x and y are CSS pixels of the top-level page viewport, the space of a snapshot box. A point outside the viewport fails with out_of_viewport. A touch profile fails with hover_not_supported_on_touch.",
    inputSchema: {
      type: "object",
      properties: { ...pointProperties },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
  {
    name: "click_at",
    description:
      "Move the mouse on a human path from its last point to a viewport point and click there. x and y are CSS pixels of the top-level page viewport, the space of a snapshot box. The click lands on whatever is at the point, a cross-origin frame included. A point outside the viewport fails with out_of_viewport. On a touch profile the click is a tap.",
    inputSchema: {
      type: "object",
      properties: { ...pointProperties, ...buttonProperty, ...modifiersProperty },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
  {
    name: "double_click_at",
    description:
      "Move the mouse on a human path from its last point to a viewport point and double-click there. x and y are CSS pixels of the top-level page viewport. The double click lands on whatever is at the point, a cross-origin frame included. A point outside the viewport fails with out_of_viewport. On a touch profile it is a double tap.",
    inputSchema: {
      type: "object",
      properties: { ...pointProperties, ...buttonProperty, ...modifiersProperty },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
  {
    name: "type",
    description: "Type text into the focused element with human dwell and flight timing.",
    inputSchema: {
      type: "object",
      properties: {
        ...refProperty,
        text: { type: "string", description: "The text to type." },
      },
      required: ["ref", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "press_key",
    description: "Press one key or one chord, such as Control+a, in the element with human timing. A focus click comes first when the element lacks focus.",
    inputSchema: {
      type: "object",
      properties: { ...refProperty, ...keyChordProperties },
      required: ["ref", "key"],
      additionalProperties: false,
    },
  },
  {
    name: "scroll",
    description:
      "Scroll by a human wheel or drag. With ref, the wheel turns over that element, so a scroll box on the page scrolls in place of the page.",
    inputSchema: {
      type: "object",
      properties: {
        ...refProperty,
        deltaX: { type: "number", description: "Horizontal scroll distance in pixels." },
        deltaY: { type: "number", description: "Vertical scroll distance in pixels." },
      },
      required: ["deltaX", "deltaY"],
      additionalProperties: false,
    },
  },
  {
    name: "wait_for",
    description: "Wait for text, an element or a network-idle state.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Wait until this text is present." },
        ref: { type: "string", description: "Wait until this element is present." },
        networkIdle: { type: "boolean", description: "Wait until the network is idle." },
        timeoutMs: { type: "number", description: "Give up after this many milliseconds." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "read_console",
    description: "Return the console messages for the agent to reason over.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "read_network",
    description: "Return the network requests for the agent to reason over.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "evaluate",
    description:
      "Run script in the page, or in one frame with frameId, a cross-origin frame included. The call is marked script, not input. The default isolated world shares the DOM and hides the call from the page; world main reads page globals, and the page can observe that call.",
    inputSchema: {
      type: "object",
      properties: {
        script: { type: "string", description: "The script to run in the page." },
        world: {
          type: "string",
          enum: ["isolated", "main"],
          description: "isolated (default) or main.",
        },
        ...frameIdProperty,
      },
      required: ["script"],
      additionalProperties: false,
    },
  },
  {
    name: "set_input_files",
    description:
      "Click the element that opens the page's file chooser with a human gesture, and answer the chooser with these files. The paths name files on the core's host. It covers a visible or hidden file input and showOpenFilePicker. No dialog opens.",
    inputSchema: {
      type: "object",
      properties: {
        ...refProperty,
        ...pathsProperty,
        timeoutMs: {
          type: "number",
          description: "How long to wait for the page to open the chooser. Default 5000.",
        },
      },
      required: ["ref", "paths"],
      additionalProperties: false,
    },
  },
  {
    name: "drop_files",
    description:
      "Drag these files from the window edge onto a drop zone on a human path, and drop them. The paths name files on the core's host. The page gets trusted drag events.",
    inputSchema: {
      type: "object",
      properties: { ...refProperty, ...pathsProperty },
      required: ["ref", "paths"],
      additionalProperties: false,
    },
  },
  {
    name: "get_cookies",
    description:
      "Return the profile's cookies, httpOnly included, read from the browser. A partitioned (CHIPS) cookie carries partitionKey { topLevelSite, hasCrossSiteAncestor }. The page sees nothing.",
    inputSchema: {
      type: "object",
      properties: {
        urls: {
          type: "array",
          items: { type: "string" },
          description: "Return only the cookies these URLs would send. Omit for every cookie.",
        },
      },
      additionalProperties: false,
    },
  },
  ...networkTools,
  ...downloadTools,
  ...pageTools,
  ...heldInputTools,
  ...cookieFileTools,
  ...locatorTools,
  ...captchaTools,
  ...extensionTools,
  {
    name: "list_profiles",
    description:
      "List the launched profiles only by default, with their id, name, launched state, focus state, engine kind, status name and tag names. launched false lists the profiles that do not run, and launched all lists both. search, tag and status narrow the list. An unknown tag or status name fails with invalid_argument. " +
      "cdp is the DevTools endpoint of a profile with Playwright and Puppeteer access on, or null. A profile that does not run has focused false and cdp null: start it with launch_profile.",
    inputSchema: {
      type: "object",
      properties: {
        search: {
          type: "string",
          description:
            "Words split on spaces. Each word must match one field: name, notes, a tag name, group, proxy host, device or exit country. Case-insensitive substring.",
        },
        tag: {
          anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
          description: "A tag id or an exact tag name, or an array of them. A profile with any of the tags matches.",
        },
        status: { type: "string", description: "A status id or an exact status name." },
        ...launchedProperty,
      },
      additionalProperties: false,
    },
  },
  ...profileLifecycleTools,
  ...backupTools,
  {
    name: "list_tabs",
    description:
      "List the profile's open tabs with their id, url, title, window, kind, whether each is the active tab of its window, whether it is pinned, and its zero-based index in the tab strip of its window. " +
      "With the extension switch of the profile on, the list also holds extension pages, extension windows, toolbar popups (popup-<n>) and side panels (panel-<n>), each with its extensionId. A toolbar popup and a side panel have pinned false and no index. A tab with its own proxy carries its label in proxy.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "new_tab",
    description:
      "Open a tab and return its id. By default it opens in a new window, so its page is visible and takes input while other agents drive other windows. window false opens it in the background of the last active window. With proxy, the tab gets its own proxy before its first request, as set_tab_proxy sets it.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The absolute URL to load. Omit it for a blank page (about:blank)." },
        window: { type: "boolean", description: "true (default) opens a new window; false opens a background tab." },
        proxy: proxyArgumentSchema,
      },
      additionalProperties: false,
    },
  },
  {
    name: "close_tab",
    description:
      "Close a tab, or an extension window, toolbar popup or side panel. The profile's only open tab cannot be closed (last_tab). The id of an extension surface fails with extension_automation_off while the extension switch is off.",
    inputSchema: {
      type: "object",
      properties: { ...tabProperty },
      required: ["tab"],
      additionalProperties: false,
    },
  },
  {
    name: "pin_tab",
    description:
      "Pin a tab, as the tab menu item Pin does: it moves to the end of the pinned tabs of its window. A pinned tab stays where it is. " +
      "Returns { tab }, the list_tabs entry after the change. A toolbar popup, a side panel or a tab of an extension window fails with not_normal_window.",
    inputSchema: { type: "object", properties: { ...tabProperty }, required: ["tab"], additionalProperties: false },
  },
  {
    name: "unpin_tab",
    description:
      "Unpin a tab, as the tab menu item Unpin does: it moves to the first place after the pinned tabs of its window. An unpinned tab stays where it is. " +
      "Returns { tab }, the list_tabs entry after the change. A toolbar popup, a side panel or a tab of an extension window fails with not_normal_window.",
    inputSchema: { type: "object", properties: { ...tabProperty }, required: ["tab"], additionalProperties: false },
  },
  {
    name: "move_tab",
    description:
      "Move a tab to another place in its window, to another window of the profile, or to a new window. Give index, window or both. " +
      "The index clamps: past the end means the end, a pinned tab stays among the pinned tabs and an unpinned tab after them. " +
      "A tab moved into an existing window lands in the background there; in a new window it is the only, active tab. The tab keeps its id, page and pinned state. " +
      "Moving the last tab of a window closes that window. Returns { tab } with its windowId and index after the move. " +
      "Fails with not_normal_window for an extension surface or a window that is not a normal window, no_such_window for a window id that names no open window, " +
      "and button_held or key_held for a move into another window while mouse_down or keyboard_down holds a button or a key on the tab.",
    inputSchema: {
      type: "object",
      properties: {
        ...tabProperty,
        index: {
          type: "integer",
          minimum: 0,
          description: "The zero-based place in the tab strip of the target window. Omit it to move the tab to the end of its zone.",
        },
        window: {
          type: "string",
          description: 'A windowId from list_tabs, or "new" for a new window. Omit it to move the tab inside its own window. With "new", index is ignored.',
        },
      },
      required: ["tab"],
      additionalProperties: false,
    },
  },
  ...proxyTools,
];

const toolsWithOwnScope: ReadonlySet<string> = new Set([
  "list_profiles",
  ...PROFILE_LIFECYCLE_TOOL_NAMES,
  ...EXTENSION_LIFECYCLE_TOOL_NAMES,
  ...BACKUP_TOOL_NAMES,
  ...PROXY_PROFILE_TOOL_NAMES,
]);

function withScope(tool: McpToolDefinition): McpToolDefinition {
  if (toolsWithOwnScope.has(tool.name)) return tool;
  const scope = profileWideTools.has(tool.name) ? profileProperty : { ...tabProperty, ...profileProperty };
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, ...scope } } };
}

export const mcpTools: readonly McpToolDefinition[] = toolsWithoutProfile.map(withScope);

export const mcpToolNames: readonly string[] = mcpTools.map((tool) => tool.name);
