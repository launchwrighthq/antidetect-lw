import { describe, expect, it } from "vitest";
import {
  BACKUP_TOOL_NAMES,
  EXTENSION_LIFECYCLE_TOOL_NAMES,
  EXTENSION_TAB_TOOL_NAMES,
  LIST_PROFILES_LAUNCHED_VALUES,
  PROFILE_LIFECYCLE_TOOL_NAMES,
  PROXY_PROFILE_TOOL_NAMES,
  mcpTools,
  mcpToolNames,
} from "../src/mcpTools.ts";
import { ENGINE_METHODS, type EngineMethod } from "../src/engineIpc.ts";
import { EXTENSION_AUTOMATION_ERROR_CODES } from "../src/extensionAutomation.ts";

// The tools of extension-automation spec 2.4 to 2.8, in the order of mcpExtensionTools.ts.
const extensionToolNames = [
  "list_extensions",
  "install_extension",
  "set_extension_enabled",
  "remove_extension_data",
  "click_extension_action",
  "open_extension_page",
  "open_extension_side_panel",
  "wait_for_extension_surface",
  "evaluate_extension_background",
  "read_extension_prompts",
  "answer_extension_prompt",
  "set_extension_site_access",
  "run_extension_command",
  "list_extension_menu_items",
  "run_extension_menu_item",
];

const locatorToolNames = [
  "locator_click",
  "locator_dblclick",
  "locator_hover",
  "locator_hold",
  "locator_fill",
  "locator_type",
  "locator_press",
  "locator_focus",
  "locator_blur",
  "locator_check",
  "locator_uncheck",
  "locator_select_option",
  "locator_set_input_files",
  "locator_drag_to",
  "locator_screenshot",
  "locator_scroll_into_view",
  "locator_wait_for",
  "locator_query",
  "locator_evaluate",
];

function tool(name: string) {
  const found = mcpTools.find((entry) => entry.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

describe("mcpTools", () => {
  it("describes the cdp field of list_profiles (automation-port 2.9)", () => {
    expect(tool("list_profiles").description).toContain(
      "cdp is the DevTools endpoint of a profile with Playwright and Puppeteer access on, or null.",
    );
  });

  it("lists every tool of spec section 2.7 and browser-client spec 2.8", () => {
    expect(mcpToolNames).toEqual([
      "navigate",
      "go_back",
      "go_forward",
      "reload",
      "snapshot",
      "screenshot",
      "click",
      "double_click",
      "hover",
      "mouse_move",
      "click_at",
      "double_click_at",
      "type",
      "press_key",
      "scroll",
      "wait_for",
      "read_console",
      "read_network",
      "evaluate",
      "set_input_files",
      "drop_files",
      "get_cookies",
      "start_network_capture",
      "stop_network_capture",
      "read_captured_requests",
      "read_response_body",
      "arm_response_wait",
      "response_wait_outcome",
      "read_downloads",
      "start_download",
      "save_download",
      "wait_for_download",
      "read_download_body",
      "cancel_download",
      "list_frames",
      "frame_events",
      "load_state",
      "wait_for_load_state",
      "wait_for_url",
      "wait_for_function",
      "page_content",
      "set_cookies",
      "clear_cookies",
      "set_dialog_policy",
      "read_dialogs",
      "mouse_drag",
      "mouse_press",
      "keyboard_press",
      "keyboard_type",
      "mouse_down",
      "mouse_up",
      "keyboard_down",
      "keyboard_up",
      "keyboard_insert_text",
      "touch_pinch",
      "touch_rotate",
      "import_cookies",
      "export_cookies",
      ...locatorToolNames,
      "captcha_state",
      "solve_captcha",
      ...extensionToolNames,
      "list_profiles",
      "launch_profile",
      "stop_profile",
      "focus_profile",
      "show_profile",
      "hide_profile",
      "delete_profile",
      "backup_profile",
      "list_backups",
      "backup_job",
      "export_profile",
      "import_profile",
      "list_tabs",
      "new_tab",
      "close_tab",
      "pin_tab",
      "unpin_tab",
      "move_tab",
      "set_tab_proxy",
      "clear_tab_proxy",
      "set_domain_proxy",
      "clear_domain_proxy",
      "list_proxies",
    ]);
    expect(new Set(mcpToolNames).size).toBe(mcpToolNames.length);
  });

  it("gives every tool a closed object input schema", () => {
    for (const entry of mcpTools) {
      expect(entry.inputSchema.type).toBe("object");
      expect(entry.inputSchema.additionalProperties).toBe(false);
      for (const required of entry.inputSchema.required ?? []) {
        expect(entry.inputSchema.properties).toHaveProperty(required);
      }
    }
  });

  it("gives every tab-scoped tool an optional tab and the profile-wide tools none", () => {
    const profileWideTools = [
      "list_profiles",
      ...PROFILE_LIFECYCLE_TOOL_NAMES,
      ...BACKUP_TOOL_NAMES,
      "get_cookies",
      "set_cookies",
      "clear_cookies",
      "import_cookies",
      "export_cookies",
      "list_tabs",
      "new_tab",
      ...PROXY_PROFILE_TOOL_NAMES,
      ...extensionToolNames.filter((name) => !EXTENSION_TAB_TOOL_NAMES.includes(name as never)),
    ];
    for (const tool of mcpTools) {
      const profileWide = profileWideTools.includes(tool.name);
      expect(Object.hasOwn(tool.inputSchema.properties, "tab"), tool.name).toBe(!profileWide);
    }
    for (const name of ["close_tab", "pin_tab", "unpin_tab", "move_tab", "clear_tab_proxy"]) {
      expect(mcpTools.find((tool) => tool.name === name)?.inputSchema.required, name).toEqual(["tab"]);
    }
  });

  it("takes a proxy line or an object on new_tab, set_tab_proxy and set_domain_proxy (tab-and-domain-proxy spec 2.9)", () => {
    expect(tool("new_tab").inputSchema.required).toBeUndefined();
    expect(tool("set_tab_proxy").inputSchema.required).toEqual(["tab", "proxy"]);
    expect(tool("set_domain_proxy").inputSchema.required).toEqual(["domains", "proxy"]);
    for (const name of ["new_tab", "set_tab_proxy", "set_domain_proxy"]) {
      const { anyOf } = tool(name).inputSchema.properties["proxy"] as { anyOf: { type: string }[] };
      expect(anyOf.map((entry) => entry.type), name).toEqual(["string", "object", "object", "object"]);
    }
  });

  it("gives move_tab an integer index of 0 or more and a string window", () => {
    const { properties } = tool("move_tab").inputSchema;
    expect(properties["index"]).toMatchObject({ type: "integer", minimum: 0 });
    expect(properties["window"]).toMatchObject({ type: "string" });
  });

  it("closes every nested object schema", () => {
    const open: string[] = [];
    const visit = (node: unknown, path: string): void => {
      if (node === null || typeof node !== "object") return;
      const schema = node as Record<string, unknown>;
      if (schema.type === "object" && schema.additionalProperties !== false) open.push(path);
      for (const [key, child] of Object.entries(schema)) visit(child, `${path}.${key}`);
    };
    for (const entry of mcpTools) visit(entry.inputSchema, entry.name);
    expect(open).toEqual([]);
  });

  it("gives every tool a description of at least one sentence", () => {
    for (const entry of mcpTools) expect(entry.description, entry.name).toMatch(/\.$/);
  });

  it("gives every tool but list_profiles, the lifecycle tools, backup_job and import_profile an optional profile", () => {
    const ownScope: readonly string[] = ["list_profiles", ...PROFILE_LIFECYCLE_TOOL_NAMES, "backup_job", "import_profile"];
    for (const entry of mcpTools) {
      if (ownScope.includes(entry.name)) continue;
      expect(entry.inputSchema.properties).toHaveProperty("profile");
      expect(entry.inputSchema.required ?? []).not.toContain("profile");
    }
  });

  it("requires a ref on each element action", () => {
    for (const name of ["click", "double_click", "hover", "type", "press_key", "set_input_files", "drop_files"]) {
      expect(tool(name).inputSchema.required).toContain("ref");
    }
  });

  it("requires x and y on each coordinate action", () => {
    for (const name of ["mouse_move", "click_at", "double_click_at"]) {
      expect(tool(name).inputSchema.required).toEqual(["x", "y"]);
    }
  });

  it("gives the pointer tools of agent-input-gaps spec 2.2 a modifiers list of the four names, each once", () => {
    for (const name of ["click_at", "double_click_at", "locator_click", "locator_dblclick", "mouse_drag", "locator_drag_to"]) {
      expect(tool(name).inputSchema.properties["modifiers"], name).toMatchObject({
        type: "array",
        uniqueItems: true,
        items: { type: "string", enum: ["Control", "Alt", "Meta", "Shift"] },
      });
    }
  });

  it("lets the key tools take a chord in key and a modifiers list (spec 2.3)", () => {
    for (const name of ["keyboard_press", "press_key", "locator_press"]) {
      const schema = tool(name).inputSchema;
      expect(schema.required, name).toContain("key");
      expect((schema.properties["key"] as { description: string }).description, name).toContain("Control+a");
      expect(schema.properties["modifiers"], name).toMatchObject({ type: "array", uniqueItems: true });
    }
  });

  it("gives go_back, go_forward and reload an optional waitUntil and a tab (spec 2.4)", () => {
    for (const name of ["go_back", "go_forward", "reload"]) {
      const schema = tool(name).inputSchema;
      expect(Object.keys(schema.properties).sort(), name).toEqual(["profile", "tab", "waitUntil"]);
      expect(schema.properties["waitUntil"]).toEqual(tool("navigate").inputSchema.properties["waitUntil"]);
      expect(schema.required).toBeUndefined();
    }
    expect(tool("go_back").description).toContain("no_history");
  });

  it("holds with no upper limit on mouse_press and locator_hold (amendment A2)", () => {
    for (const name of ["mouse_press", "locator_hold"]) {
      const schema = tool(name).inputSchema;
      expect(schema.required, name).toContain("durationMs");
      expect(schema.properties["durationMs"], name).toEqual(expect.objectContaining({ type: "number", minimum: 1 }));
      expect(schema.properties["durationMs"], name).not.toHaveProperty("maximum");
    }
    expect(tool("locator_hold").inputSchema.properties).toHaveProperty("position");
  });

  it("lets mouse_drag take up to 20 waypoints in via (spec 2.7)", () => {
    expect(tool("mouse_drag").inputSchema.properties["via"]).toMatchObject({
      type: "array",
      maxItems: 20,
      items: { type: "object", required: ["x", "y"] },
    });
  });

  it("gives mouse_down and mouse_up an optional point and button (agent-input-gaps spec 2.8)", () => {
    for (const name of ["mouse_down", "mouse_up"]) {
      const schema = tool(name).inputSchema;
      expect(Object.keys(schema.properties).sort(), name).toEqual(["button", "profile", "tab", "x", "y"]);
      expect(schema.required, name).toBeUndefined();
    }
    expect(tool("mouse_down").description).toContain("button_held");
    expect(tool("mouse_up").description).toContain("button_not_held");
  });

  it("gives keyboard_down and keyboard_up one required key, and insert text up to 10000 characters (spec 2.9, 2.10)", () => {
    for (const name of ["keyboard_down", "keyboard_up"]) {
      expect(tool(name).inputSchema.required, name).toEqual(["key"]);
      expect(tool(name).inputSchema.properties).not.toHaveProperty("modifiers");
    }
    expect(tool("keyboard_down").description).toContain("300 s");
    expect(tool("keyboard_insert_text").inputSchema.properties["text"]).toMatchObject({ type: "string", minLength: 1, maxLength: 10000 });
    expect(tool("keyboard_insert_text").description).toContain("text_input_unavailable");
  });

  it("bounds the pinch scale to 0.2..5 and the rotation to -360..360 (spec 2.14)", () => {
    expect(tool("touch_pinch").inputSchema.required).toEqual(["x", "y", "scale"]);
    expect(tool("touch_pinch").inputSchema.properties["scale"]).toMatchObject({ type: "number", minimum: 0.2, maximum: 5 });
    expect(tool("touch_rotate").inputSchema.required).toEqual(["x", "y", "degrees"]);
    expect(tool("touch_rotate").inputSchema.properties["degrees"]).toMatchObject({ type: "number", minimum: -360, maximum: 360 });
    for (const name of ["touch_pinch", "touch_rotate"]) {
      expect(tool(name).inputSchema.properties["durationMs"], name).toMatchObject({ type: "number", minimum: 1 });
      expect(tool(name).description, name).toContain("touch_unavailable");
      expect(tool(name).description, name).toContain("out_of_viewport");
    }
  });

  it("gives every locator tool a required selector and the optional match narrowing", () => {
    for (const name of locatorToolNames) {
      const schema = tool(name).inputSchema;
      expect(schema.required?.[0], name).toBe("selector");
      for (const key of ["frameId", "nth", "hasText", "has"]) expect(schema.properties, name).toHaveProperty(key);
    }
  });

  it("lets every locator tool but locator_query wait with timeoutMs", () => {
    for (const name of locatorToolNames) {
      const hasTimeout = Object.hasOwn(tool(name).inputSchema.properties, "timeoutMs");
      expect(hasTimeout, name).toBe(name !== "locator_query");
    }
  });

  it("gives evaluate, screenshot, wait_for_function and page_content a frameId", () => {
    for (const name of ["evaluate", "screenshot", "wait_for_function", "page_content"]) {
      expect(tool(name).inputSchema.properties, name).toHaveProperty("frameId");
    }
    expect(tool("screenshot").inputSchema.properties).toHaveProperty("clip");
  });

  it("gives the cookie file tools the arguments of cookie-import-export spec 2.11", () => {
    const importSchema = tool("import_cookies").inputSchema;
    expect(importSchema.required).toEqual(["text"]);
    expect(Object.keys(importSchema.properties).sort()).toEqual(["dryRun", "format", "mode", "profile", "text"]);
    expect(importSchema.properties["format"]).toMatchObject({ enum: ["auto", "json", "netscape"] });
    expect(importSchema.properties["mode"]).toMatchObject({ enum: ["merge", "replace"] });
    const exportSchema = tool("export_cookies").inputSchema;
    expect(exportSchema.required).toEqual(["format"]);
    expect(Object.keys(exportSchema.properties).sort()).toEqual(["domains", "format", "profile"]);
    expect(exportSchema.properties["format"]).toMatchObject({ enum: ["json", "netscape"] });
  });

  it("lets set_cookies take a partitionKey and get_cookies name it", () => {
    const cookies = tool("set_cookies").inputSchema.properties["cookies"] as { items: { properties: Record<string, unknown> } };
    expect(cookies.items.properties["partitionKey"]).toMatchObject({
      type: "object",
      required: ["topLevelSite", "hasCrossSiteAncestor"],
      properties: { topLevelSite: { type: "string" }, hasCrossSiteAncestor: { type: "boolean" } },
    });
    expect(tool("get_cookies").description).toContain("partitionKey");
  });

  it("names the capture limits in start_network_capture", () => {
    const text = tool("start_network_capture").description;
    for (const bytes of ["1048576", "16777216", "65536", "67108864", "268435456", "2000"]) expect(text).toContain(bytes);
  });

  it("gives list_profiles the optional search, tag, status and launched filters and no profile or tab", () => {
    const schema = tool("list_profiles").inputSchema;
    expect(Object.keys(schema.properties).sort()).toEqual(["launched", "search", "status", "tag"]);
    expect(LIST_PROFILES_LAUNCHED_VALUES).toEqual([true, false, "all"]);
    expect(schema.properties["launched"]).toMatchObject({ enum: [true, false, "all"] });
    expect(schema.required).toBeUndefined();
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties["search"]).toMatchObject({ type: "string" });
    expect(schema.properties["status"]).toMatchObject({ type: "string" });
    expect(schema.properties["tag"]).toMatchObject({
      anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
    });
    const text = tool("list_profiles").description;
    for (const word of ["launched profiles only by default", "launched false", "launched all", "search", "tag", "status", "invalid_argument"]) {
      expect(text).toContain(word);
    }
  });

  it("gives each lifecycle tool one required profile and no tab (agent-windows-without-frames 2.4, agent-delete-profile)", () => {
    expect(PROFILE_LIFECYCLE_TOOL_NAMES).toEqual(["launch_profile", "stop_profile", "focus_profile", "show_profile", "hide_profile", "delete_profile"]);
    for (const name of PROFILE_LIFECYCLE_TOOL_NAMES) {
      const schema = tool(name).inputSchema;
      expect(schema.required, name).toEqual(["profile"]);
      expect(schema.properties["profile"], name).toMatchObject({ type: "string" });
    }
    expect(Object.keys(tool("stop_profile").inputSchema.properties)).toEqual(["profile"]);
    expect(Object.keys(tool("focus_profile").inputSchema.properties)).toEqual(["profile"]);
    expect(Object.keys(tool("show_profile").inputSchema.properties)).toEqual(["profile"]);
    expect(Object.keys(tool("hide_profile").inputSchema.properties)).toEqual(["profile"]);
    expect(tool("delete_profile").inputSchema.properties).toMatchObject({ profile: { type: "string" }, permanent: { type: "boolean" } });
    expect(tool("delete_profile").description).toContain("trash");
  });

  it("gives the backup tools their own optional profile and no tab (live-backup spec 2.6)", () => {
    expect(BACKUP_TOOL_NAMES).toEqual(["backup_profile", "list_backups", "backup_job", "export_profile", "import_profile"]);
    for (const name of ["backup_profile", "list_backups"]) {
      const schema = tool(name).inputSchema;
      expect(Object.keys(schema.properties), name).toEqual(["profile"]);
      expect(schema.required, name).toBeUndefined();
      expect(schema.properties["profile"], name).toMatchObject({ type: "string" });
    }
    const job = tool("backup_job").inputSchema;
    expect(Object.keys(job.properties)).toEqual(["job"]);
    expect(job.required).toEqual(["job"]);
    for (const word of ["profile_busy", "profile_ephemeral", "disk_full", "live_copy_torn"]) {
      expect(tool("backup_profile").description).toContain(word);
    }
    expect(tool("list_backups").description).toContain("No path and no key");
    expect(tool("backup_job").description).toContain("export_profile");
  });

  it("gives export_profile a profile and a required passphrase, and import_profile a path and no profile", () => {
    const exportSchema = tool("export_profile").inputSchema;
    expect(Object.keys(exportSchema.properties).sort()).toEqual(["includeSecrets", "passphrase", "profile"]);
    expect(exportSchema.required).toEqual(["passphrase"]);
    for (const code of ["passphrase_too_short", "profile_busy", "profile_ephemeral", "invalid_argument", "agents_not_allowed"]) {
      expect(tool("export_profile").description).toContain(code);
    }
    const importSchema = tool("import_profile").inputSchema;
    expect(Object.keys(importSchema.properties).sort()).toEqual(["onClash", "passphrase", "path", "preview", "recoveryKey"]);
    expect(importSchema.required).toEqual(["path"]);
    expect(importSchema.properties["onClash"]).toMatchObject({ enum: ["replace", "copy"] });
    for (const code of ["invalid_paths", "not_a_file", "invalid_argument", "profile_exists", "agents_not_allowed", "wrong_passphrase", "not_a_profile_file", "archive_damaged", "engine_too_old", "disk_full"]) {
      expect(tool("import_profile").description).toContain(code);
    }
  });

  it("gives launch_profile the display and startPages arguments and names the hidden display rule", () => {
    const schema = tool("launch_profile").inputSchema;
    expect(Object.keys(schema.properties).sort()).toEqual(["display", "profile", "startPages"]);
    expect(schema.properties["display"]).toMatchObject({ type: "string", enum: ["visible", "hidden"] });
    expect(schema.properties["startPages"]).toMatchObject({ type: "boolean" });
    const text = tool("launch_profile").description;
    for (const word of ["Leave display out", "Settings", "displayReason", "no person", "behind the active profile", "invalid_argument", "invalid_display", "already_running", "display_unavailable", "display_failed"]) {
      expect(text).toContain(word);
    }
  });

  it("tells an agent to leave display out, and names each error of show_profile and hide_profile (agent-display 2.2, 2.7)", () => {
    const display = tool("launch_profile").inputSchema.properties["display"] as { description: string };
    expect(display.description).toContain("only when the person asked");
    expect(display.description).not.toContain("default");
    for (const word of ["restarted", "hide_profile", "invalid_argument", "show_not_allowed", "not_launched", "display_unavailable", "display_failed"]) {
      expect(tool("show_profile").description, word).toContain(word);
    }
    for (const word of ["invalid_argument", "not_agent_session", "not_launched", "engine_too_old", "display_unavailable"]) {
      expect(tool("hide_profile").description, word).toContain(word);
    }
    expect(tool("launch_profile").description).toContain("starts off the desktop as a tab behind");
    expect(tool("show_profile").description).toContain("joins the group as a tab behind");
    expect(tool("hide_profile").description).toContain("its tab leaves the group, and its window stays off the desktop");
  });

  it("names not_launched in focus_profile and no error for a stopped profile in stop_profile", () => {
    expect(tool("focus_profile").description).toContain("not_launched");
    expect(tool("stop_profile").description).toContain("stops with no error");
  });
});

describe("extension tools (extension-automation spec 2.4 to 2.8)", () => {
  it("names extension_automation_off in every extension tool", () => {
    for (const name of extensionToolNames) expect(tool(name).description, name).toContain("extension_automation_off");
  });

  it("gives the lifecycle tools an optional profile that may be stopped and no tab", () => {
    expect(EXTENSION_LIFECYCLE_TOOL_NAMES).toEqual(extensionToolNames.slice(0, 4));
    for (const name of EXTENSION_LIFECYCLE_TOOL_NAMES) {
      const schema = tool(name).inputSchema;
      expect(schema.properties["profile"], name).toMatchObject({ type: "string" });
      expect((schema.properties["profile"] as { description: string }).description, name).toContain("stopped");
      expect(schema.required ?? [], name).not.toContain("profile");
    }
    expect(tool("install_extension").inputSchema.required).toEqual(["source"]);
    expect(tool("set_extension_enabled").inputSchema.required).toEqual(["extension", "enabled"]);
    expect(tool("remove_extension_data").inputSchema.required).toEqual(["extension"]);
  });

  it("gives the command and menu tools a tab and the menu tools a point and a frameId", () => {
    expect([...EXTENSION_TAB_TOOL_NAMES]).toEqual(["run_extension_command", "list_extension_menu_items", "run_extension_menu_item"]);
    expect(tool("list_extension_menu_items").inputSchema.required).toEqual(["x", "y"]);
    expect(tool("run_extension_menu_item").inputSchema.required).toEqual(["x", "y", "extension", "item"]);
    for (const name of ["list_extension_menu_items", "run_extension_menu_item"]) {
      expect(tool(name).inputSchema.properties, name).toHaveProperty("frameId");
    }
  });

  it("bounds wait_for_extension_surface to 120000 ms and filters by surface kind", () => {
    const schema = tool("wait_for_extension_surface").inputSchema;
    expect(schema.required).toBeUndefined();
    expect(schema.properties["timeoutMs"]).toMatchObject({ type: "integer", minimum: 0, maximum: 120_000 });
    expect(schema.properties["kind"]).toMatchObject({
      enum: ["extension_page", "extension_window", "extension_popup", "side_panel"],
    });
  });

  it("gives the enum arguments the values of spec 2.5 and 2.6", () => {
    expect(tool("evaluate_extension_background").inputSchema.properties["context"]).toMatchObject({ enum: ["worker", "offscreen"] });
    expect(tool("set_extension_site_access").inputSchema.properties["access"]).toMatchObject({
      enum: ["on_click", "on_site", "on_all_sites"],
    });
    expect(tool("open_extension_page").inputSchema.properties["window"]).toMatchObject({ type: "boolean" });
    expect(tool("click_extension_action").inputSchema.properties["window"]).toMatchObject({ type: "string" });
  });

  it("holds every error code of spec 2.13 once", () => {
    expect(EXTENSION_AUTOMATION_ERROR_CODES).toHaveLength(24);
    expect(new Set(EXTENSION_AUTOMATION_ERROR_CODES).size).toBe(EXTENSION_AUTOMATION_ERROR_CODES.length);
  });
});

describe("ENGINE_METHODS", () => {
  it("names every engine method once", () => {
    const expected: EngineMethod[] = [
      "launch",
      "navigate",
      "snapshot",
      "screenshot",
      "click",
      "hover",
      "type",
      "press",
      "scroll",
      "readConsole",
      "readNetwork",
      "evaluate",
      "readFingerprint",
      "close",
      "dispatchGesture",
      "armFileChooser",
      "fileChooserOutcome",
      "dropFiles",
      "getCookies",
      "listTabs",
      "newTab",
      "closeTab",
      "pinTab",
      "moveTab",
      "startNetworkCapture",
      "stopNetworkCapture",
      "readCapturedRequests",
      "readResponseBody",
      "armResponseWait",
      "responseWaitOutcome",
      "setDownloadPolicy",
      "clearDownloadPolicy",
      "startDownload",
      "readDownloads",
      "readDownloadBody",
      "waitForDownload",
      "cancelDownload",
      "listFrames",
      "readFrameEvents",
      "readLoadState",
      "waitForLoadState",
      "setCookies",
      "clearCookies",
      "setDialogPolicy",
      "readDialogs",
      "startInputCapture",
      "readInputEvents",
      "stopInputCapture",
      "goHistory",
      "getWindowBounds",
      "setWindowBounds",
      "setDesktopPresence",
      "activateWindow",
      "setOneWindow",
      "setProfileBarKeys",
      "readProfileBarKeys",
      "loadExtensions",
      "setExtensionAutomation",
      "listExtensions",
      "runExtensionAction",
      "openExtensionPage",
      "openExtensionSidePanel",
      "evaluateExtensionBackground",
      "readExtensionPrompts",
      "answerExtensionPrompt",
      "setExtensionSiteAccess",
      "runExtensionCommand",
      "listExtensionMenuItems",
      "runExtensionMenuItem",
      "unloadExtensions",
      "setExtensionPolicy",
      "setProxyRoutes",
      "setTabProxy",
      "readTabProxyRequests",
    ];
    expect([...ENGINE_METHODS].sort()).toEqual([...expected].sort());
    expect(new Set(ENGINE_METHODS).size).toBe(ENGINE_METHODS.length);
  });
});
