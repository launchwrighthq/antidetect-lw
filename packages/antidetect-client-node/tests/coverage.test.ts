// The tool coverage test of client-languages spec 2.4 and D6. Each tool and route of
// contracts/openapi/client-api.json maps to a Node client method, or the tool has a row with a
// reason in excluded-tools.json. A mapped tool must appear as a string literal in the client source.

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Capture, Client, Downloads, Locator, ResponseWait, Session, Tab } from "../src/index.ts";
import { Keyboard, Mouse, Touch } from "../src/input_devices.ts";

const DOCUMENT_FILE = new URL("../../../contracts/openapi/client-api.json", import.meta.url);
const EXCLUSIONS_FILE = new URL("./excluded-tools.json", import.meta.url);
const SOURCE_DIR = new URL("../src/", import.meta.url);
const TOOL_PREFIX = "/api/profiles/{id}/tools/";

interface ApiDocument {
  paths: Record<string, Record<string, unknown>>;
}

interface Exclusion {
  tool: string;
  reason: string;
}

const CLASSES: Record<string, { prototype: object }> = { Capture, Client, Downloads, Keyboard, Locator, Mouse, ResponseWait, Session, Tab, Touch };

/** The Node method that sends each tool, as Class.method. */
const TOOL_METHODS: Record<string, string> = {
  answer_extension_prompt: "Session.answerExtensionPrompt",
  arm_response_wait: "Session.expectResponse",
  captcha_state: "Session.captchaState",
  clear_cookies: "Session.clearCookies",
  clear_domain_proxy: "Session.clearDomainProxy",
  clear_tab_proxy: "Tab.clearProxy",
  click: "Session.click",
  click_at: "Session.clickAt",
  click_extension_action: "Session.clickExtensionAction",
  close_tab: "Tab.close",
  double_click: "Session.doubleClick",
  double_click_at: "Mouse.dblclick",
  drop_files: "Session.dropFiles",
  evaluate: "Session.evaluate",
  evaluate_extension_background: "Session.evaluateExtensionBackground",
  frame_events: "Session.frameEvents",
  get_cookies: "Session.getCookies",
  go_back: "Session.goBack",
  go_forward: "Session.goForward",
  hover: "Session.hover",
  install_extension: "Session.installExtension",
  keyboard_down: "Keyboard.down",
  keyboard_insert_text: "Keyboard.insertText",
  keyboard_press: "Keyboard.press",
  keyboard_type: "Keyboard.type",
  keyboard_up: "Keyboard.up",
  list_extension_menu_items: "Session.extensionMenuItems",
  list_extensions: "Session.extensions",
  list_frames: "Session.frames",
  list_proxies: "Session.listProxies",
  list_tabs: "Session.tabs",
  load_state: "Session.loadState",
  locator_blur: "Locator.blur",
  locator_check: "Locator.check",
  locator_click: "Locator.click",
  locator_dblclick: "Locator.doubleClick",
  locator_drag_to: "Locator.dragTo",
  locator_evaluate: "Locator.evaluate",
  locator_fill: "Locator.fill",
  locator_focus: "Locator.focus",
  locator_hold: "Locator.hold",
  locator_hover: "Locator.hover",
  locator_press: "Locator.press",
  locator_query: "Locator.count",
  locator_screenshot: "Locator.screenshot",
  locator_scroll_into_view: "Locator.scrollIntoView",
  locator_select_option: "Locator.selectOption",
  locator_set_input_files: "Locator.setInputFiles",
  locator_type: "Locator.type",
  locator_uncheck: "Locator.uncheck",
  locator_wait_for: "Locator.waitFor",
  mouse_down: "Mouse.down",
  mouse_drag: "Mouse.drag",
  mouse_move: "Session.mouseMove",
  mouse_press: "Mouse.press",
  mouse_up: "Mouse.up",
  move_tab: "Tab.move",
  navigate: "Session.navigate",
  new_tab: "Session.newTab",
  open_extension_page: "Session.openExtensionPage",
  open_extension_side_panel: "Session.openExtensionSidePanel",
  page_content: "Session.content",
  pin_tab: "Tab.pin",
  press_key: "Session.pressKey",
  read_captured_requests: "Capture.requests",
  read_console: "Session.readConsole",
  read_dialogs: "Session.dialogs",
  read_downloads: "Downloads.list",
  read_download_body: "Downloads.body",
  cancel_download: "Downloads.cancel",
  save_download: "Downloads.start",
  start_download: "Downloads.start",
  wait_for_download: "Downloads.waitFor",
  read_extension_prompts: "Session.readExtensionPrompts",
  read_network: "Session.readNetwork",
  read_response_body: "Capture.body",
  reload: "Session.reload",
  remove_extension_data: "Session.removeExtensionData",
  response_wait_outcome: "ResponseWait.run",
  run_extension_command: "Session.runExtensionCommand",
  run_extension_menu_item: "Session.runExtensionMenuItem",
  screenshot: "Session.screenshot",
  scroll: "Session.scroll",
  set_cookies: "Session.addCookies",
  set_dialog_policy: "Session.setDialogPolicy",
  set_domain_proxy: "Session.setDomainProxy",
  set_extension_enabled: "Session.setExtensionEnabled",
  set_extension_site_access: "Session.setExtensionSiteAccess",
  set_input_files: "Session.setInputFiles",
  set_tab_proxy: "Tab.setProxy",
  snapshot: "Session.snapshot",
  solve_captcha: "Session.solveCaptcha",
  start_network_capture: "Session.capture",
  stop_network_capture: "Capture.stop",
  touch_pinch: "Touch.pinch",
  touch_rotate: "Touch.rotate",
  type: "Session.type",
  unpin_tab: "Tab.unpin",
  wait_for: "Session.waitFor",
  wait_for_extension_surface: "Session.waitForExtensionSurface",
  wait_for_function: "Session.waitForFunction",
  wait_for_load_state: "Session.waitForLoadState",
  wait_for_url: "Session.waitForUrl",
};

/** The Node method of each route that is not a tool route. */
const ROUTE_METHODS: Record<string, string> = {
  "GET /api/health": "Client.health",
  "GET /api/devices": "Client.devices",
  "GET /api/profiles": "Client.profiles",
  "POST /api/profiles": "Client.createProfile",
  "DELETE /api/profiles/{id}": "Client.deleteProfile",
  "POST /api/profiles/{id}/launch": "Client.open",
  "POST /api/profiles/{id}/stop": "Session.close",
  "POST /api/profiles/{id}/show": "Session.show",
  "POST /api/profiles/{id}/hide": "Session.hide",
  "POST /api/profiles/{id}/cookies/import": "Client.importCookies",
  "POST /api/profiles/{id}/cookies/export": "Client.exportCookies",
  "POST /api/profiles/{id}/backups": "Session.backup",
  "GET /api/backups": "Session.listBackups",
  "GET /api/transfer-jobs/{id}": "Client.backupJob",
  "POST /api/profiles/{id}/export": "Session.export",
  "GET /api/transfer-jobs/{id}/file": "Session.export",
  "POST /api/profiles/import": "Client.importProfile",
};

const apiDocument = JSON.parse(readFileSync(DOCUMENT_FILE, "utf8")) as ApiDocument;
const exclusions = JSON.parse(readFileSync(EXCLUSIONS_FILE, "utf8")) as Exclusion[];
const excludedTools = new Set(exclusions.map((row) => row.tool));

function toolNames(document: ApiDocument): string[] {
  return Object.keys(document.paths).flatMap((path) => (path.startsWith(TOOL_PREFIX) ? [path.slice(TOOL_PREFIX.length)] : []));
}

function routeKeys(document: ApiDocument): string[] {
  return Object.entries(document.paths).flatMap(([path, operations]) =>
    path.startsWith(TOOL_PREFIX) ? [] : Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`),
  );
}

/** The tools of the document that no method covers and no row excludes. */
function uncoveredTools(document: ApiDocument): string[] {
  return toolNames(document).filter((tool) => !Object.hasOwn(TOOL_METHODS, tool) && !excludedTools.has(tool));
}

function hasMethod(target: string): boolean {
  const [className, method] = target.split(".") as [string, string];
  const owner = CLASSES[className];
  return owner !== undefined && method in owner.prototype;
}

function clientSource(): string {
  const files = readdirSync(SOURCE_DIR).filter((name) => name.endsWith(".ts") && !name.startsWith("fake_") && name !== "testing.ts");
  return files.map((name) => readFileSync(new URL(name, SOURCE_DIR), "utf8")).join("\n");
}

describe("tool coverage against the client API document", () => {
  it("covers or excludes every tool of the document", () => {
    expect(toolNames(apiDocument).length).toBeGreaterThan(50);
    expect(uncoveredTools(apiDocument)).toEqual([]);
  });

  it("fails on a tool that the client neither covers nor excludes", () => {
    const copy = { paths: { ...apiDocument.paths, [`${TOOL_PREFIX}test_only_tool`]: { post: {} } } };
    expect(uncoveredTools(copy)).toEqual(["test_only_tool"]);
  });

  it("maps each tool to a method that exists and a source that names the tool", () => {
    const source = clientSource();
    const broken = Object.entries(TOOL_METHODS).filter(([tool, target]) => !hasMethod(target) || !source.includes(`"${tool}"`));
    expect(broken).toEqual([]);
  });

  it("keeps no row for a tool the document lacks, and no exclusion for a covered tool", () => {
    const tools = new Set(toolNames(apiDocument));
    expect(Object.keys(TOOL_METHODS).filter((tool) => !tools.has(tool))).toEqual([]);
    expect(exclusions.filter((row) => !tools.has(row.tool) || Object.hasOwn(TOOL_METHODS, row.tool) || !row.reason.trim())).toEqual([]);
  });

  it("maps every other route to a method", () => {
    expect(routeKeys(apiDocument).filter((route) => !Object.hasOwn(ROUTE_METHODS, route))).toEqual([]);
    expect(Object.values(ROUTE_METHODS).filter((target) => !hasMethod(target))).toEqual([]);
  });
});
