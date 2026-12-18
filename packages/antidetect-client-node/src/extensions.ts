// The extension tools of extension-automation spec 2.4 to 2.8, written over one tool call.
// ProfileMembers and PageMembers call them, so Session, Tab and the fakes share this code. Each
// tool fails with ExtensionAutomationOff while the extension switch of the profile is off.

import { evaluateValue, field, withoutNone, type ToolDriver } from "./driver.ts";
import { frameIdOf, type Frame } from "./frame.ts";
import type {
  ExtensionBackgroundContext,
  ExtensionEntry,
  ExtensionMenuItem,
  ExtensionPrompt,
  ExtensionSiteAccess,
  ExtensionSurfaceKind,
  InstallExtensionToolResult,
  TabInfo,
} from "./types/results.ts";

// WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS of contracts/src/extensionAutomation.ts.
export const WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS = 30000;

// The extension tools that take no tab: the tools of mcpExtensionTools.ts that act on the profile.
export const EXTENSION_PROFILE_TOOLS: readonly string[] = [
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
];

/** The one member of a session or a tab that the extension tools need. */
type ToolRunner = Pick<ToolDriver, "_tool">;

export interface OpenExtensionPageOptions {
  path?: string;
  window?: boolean;
}

export interface WaitForExtensionSurfaceOptions {
  extension?: string;
  kind?: ExtensionSurfaceKind;
  timeoutMs?: number;
}

export interface ExtensionMenuOptions {
  frame?: Frame | string;
}

export async function listExtensions(driver: ToolRunner): Promise<ExtensionEntry[]> {
  return field<ExtensionEntry[]>(await driver._tool("list_extensions", {}), "extensions", "list_extensions");
}

export async function installExtension(driver: ToolRunner, source: string): Promise<InstallExtensionToolResult> {
  const result = await driver._tool("install_extension", { source });
  field(result, "entry", "install_extension");
  return result as InstallExtensionToolResult;
}

export async function setExtensionEnabled(driver: ToolRunner, extension: string, enabled: boolean): Promise<ExtensionEntry> {
  const result = await driver._tool("set_extension_enabled", { extension, enabled });
  field(result, "id", "set_extension_enabled");
  return result as ExtensionEntry;
}

export async function removeExtensionData(driver: ToolRunner, extension: string): Promise<string> {
  return field<string>(await driver._tool("remove_extension_data", { extension }), "removesAt", "remove_extension_data");
}

/** The popup id, or null when the extension got action.onClicked. */
export async function clickExtensionAction(driver: ToolRunner, extension: string, window?: string): Promise<string | null> {
  const result = await driver._tool("click_extension_action", withoutNone({ extension, window }));
  if (field(result, "outcome", "click_extension_action") === "clicked") return null;
  return field<string>(result, "tab", "click_extension_action");
}

export async function openExtensionPage(driver: ToolRunner, extension: string, options: OpenExtensionPageOptions): Promise<string> {
  const args = withoutNone({ extension, path: options.path, window: options.window ?? true });
  return field<string>(await driver._tool("open_extension_page", args), "tab", "open_extension_page");
}

export async function openExtensionSidePanel(driver: ToolRunner, extension: string, window?: string): Promise<string> {
  const result = await driver._tool("open_extension_side_panel", withoutNone({ extension, window }));
  return field<string>(result, "tab", "open_extension_side_panel");
}

export async function waitForExtensionSurface(driver: ToolRunner, options: WaitForExtensionSurfaceOptions): Promise<TabInfo> {
  const timeoutMs = options.timeoutMs ?? WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS;
  const args = withoutNone({ extension: options.extension, kind: options.kind, timeoutMs });
  const result = await driver._tool("wait_for_extension_surface", args, timeoutMs);
  field(result, "id", "wait_for_extension_surface");
  return result as TabInfo;
}

export async function evaluateExtensionBackground(
  driver: ToolRunner,
  extension: string,
  script: string,
  context: ExtensionBackgroundContext,
): Promise<unknown> {
  const result = await driver._tool("evaluate_extension_background", { extension, script, context });
  return evaluateValue("evaluate_extension_background", result);
}

export async function readExtensionPrompts(driver: ToolRunner): Promise<ExtensionPrompt[]> {
  return field<ExtensionPrompt[]>(await driver._tool("read_extension_prompts", {}), "prompts", "read_extension_prompts");
}

export async function answerExtensionPrompt(driver: ToolRunner, id: string, accept: boolean): Promise<boolean> {
  return field<boolean>(await driver._tool("answer_extension_prompt", { id, accept }), "accepted", "answer_extension_prompt");
}

export async function setExtensionSiteAccess(driver: ToolRunner, extension: string, access: ExtensionSiteAccess, url?: string): Promise<ExtensionSiteAccess> {
  const result = await driver._tool("set_extension_site_access", withoutNone({ extension, access, url }));
  return field<ExtensionSiteAccess>(result, "access", "set_extension_site_access");
}

export async function runExtensionCommand(driver: ToolRunner, extension: string, command: string): Promise<void> {
  await driver._tool("run_extension_command", { extension, command });
}

export async function extensionMenuItems(driver: ToolRunner, x: number, y: number, options: ExtensionMenuOptions): Promise<ExtensionMenuItem[]> {
  const result = await driver._tool("list_extension_menu_items", withoutNone({ x, y, frameId: frameIdOf(options.frame) }));
  return field<ExtensionMenuItem[]>(result, "items", "list_extension_menu_items");
}

export async function runExtensionMenuItem(
  driver: ToolRunner,
  x: number,
  y: number,
  extension: string,
  item: string,
  options: ExtensionMenuOptions,
): Promise<void> {
  await driver._tool("run_extension_menu_item", withoutNone({ x, y, extension, item, frameId: frameIdOf(options.frame) }));
}
