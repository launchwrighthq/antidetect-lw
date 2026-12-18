// The extension tools of extension-automation spec 2.4 to 2.8. The four
// lifecycle tools call the core port, also for a stopped profile. Every other
// tool calls one engine method, and the engine enforces the extension switch
// (D2). An engine without a method answers unknown_method, which the agent reads
// as engine_without_extension_automation (spec 2.2).

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  EXTENSION_BACKGROUND_CONTEXTS,
  EXTENSION_SITE_ACCESS,
  EXTENSION_SURFACE_KINDS,
  UNKNOWN_METHOD_CODE,
  WAIT_FOR_EXTENSION_SURFACE_POLL_MS,
  WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS,
  WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS_MAX,
  type EngineMethod,
  type EngineParams,
  type EngineResult,
  type ExtensionEntry,
  type ExtensionLifecycleToolName,
  type ExtensionSurfaceKind,
  type TabInfo,
} from "@antidetect/contracts";
import type { EngineController, ToolHandler } from "./engineController.ts";
import { Deadline, pollUntil } from "./polling.ts";
import {
  compact,
  optionalBoolean,
  optionalEnum,
  optionalInteger,
  optionalString,
  requireBoolean,
  requireNumber,
  requireString,
  type ToolArgs,
} from "./toolArgs.ts";
import { jsonResult, ToolArgumentError, ToolError } from "./toolResults.ts";

// The core implements this over the library and the profile rows of the
// Extensions screen. Each method throws extension_automation_off while the
// switch of the profile is off, read from profile_options for a stopped profile.
export interface ExtensionLifecyclePort {
  list(profileId: string): Promise<ExtensionEntry[]>;
  install(profileId: string, source: string): Promise<{ entry: ExtensionEntry; permissions: string[] }>;
  setEnabled(profileId: string, extensionId: string, enabled: boolean): Promise<ExtensionEntry>;
  removeData(profileId: string, extensionId: string): Promise<{ removesAt: "next_launch" }>;
}

export type ExtensionLifecycleToolHandler = (port: ExtensionLifecyclePort, profileId: string, args: ToolArgs) => Promise<CallToolResult>;

export const extensionLifecycleToolHandlers: Readonly<Record<ExtensionLifecycleToolName, ExtensionLifecycleToolHandler>> = {
  list_extensions: async (port, profileId) => jsonResult({ extensions: await port.list(profileId) }),
  install_extension: async (port, profileId, args) => jsonResult(await port.install(profileId, requireString(args, "source"))),
  set_extension_enabled: async (port, profileId, args) => {
    const extension = requireString(args, "extension");
    return jsonResult(await port.setEnabled(profileId, extension, requireBoolean(args, "enabled")));
  },
  remove_extension_data: async (port, profileId, args) => jsonResult(await port.removeData(profileId, requireString(args, "extension"))),
};

async function extensionCall<M extends EngineMethod>(controller: EngineController, method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
  try {
    return await controller.call(method, params);
  } catch (error) {
    if ((error as { code?: unknown }).code !== UNKNOWN_METHOD_CODE) throw error;
    throw new ToolError(
      "engine_without_extension_automation",
      `the browser engine of this profile has no ${method}; update the engine to drive extensions`,
    );
  }
}

// A relative path inside the extension root (spec 2.4).
function extensionPath(args: ToolArgs): string | undefined {
  const path = optionalString(args, "path");
  if (path === undefined) return undefined;
  if (path.startsWith("/") || path.includes("..") || path.includes(":") || path.includes("\\")) {
    throw new ToolError("invalid_extension_path", `path ${JSON.stringify(path)} must be relative to the extension root, with no "..", ":" or "\\"`);
  }
  return path;
}

function surfaceTimeout(args: ToolArgs): number {
  const timeoutMs = optionalInteger(args, "timeoutMs") ?? WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS;
  if (timeoutMs > WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS_MAX) {
    throw new ToolArgumentError(`timeoutMs must be at most ${WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS_MAX}; got ${timeoutMs}`);
  }
  return timeoutMs;
}

interface SurfaceFilter {
  extension: string | undefined;
  kind: ExtensionSurfaceKind | undefined;
}

function matchesSurface(tab: TabInfo, filter: SurfaceFilter): boolean {
  if (tab.kind === undefined || tab.kind === "tab") return false;
  if (filter.extension !== undefined && tab.extensionId !== filter.extension) return false;
  return filter.kind === undefined || tab.kind === filter.kind;
}

// listTabs hides every surface while the switch is off, so the wait first calls
// listExtensions, which the engine refuses with extension_automation_off.
async function waitForExtensionSurface(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const filter = { extension: optionalString(args, "extension"), kind: optionalEnum(args, "kind", EXTENSION_SURFACE_KINDS) };
  const deadline = new Deadline(surfaceTimeout(args));
  await extensionCall(controller, "listExtensions", {});
  const known = new Set((await controller.call("listTabs", {})).tabs.map((tab) => tab.id));
  const isNew = (tab: TabInfo): boolean => !known.has(tab.id) && matchesSurface(tab, filter);
  const read = async (): Promise<TabInfo | undefined> => (await controller.call("listTabs", {})).tabs.find(isNew);
  return jsonResult(await pollUntil(deadline, "wait_for_extension_surface", read, WAIT_FOR_EXTENSION_SURFACE_POLL_MS));
}

function siteAccessParams(args: ToolArgs): EngineParams<"setExtensionSiteAccess"> {
  const extension = requireString(args, "extension");
  const access = optionalEnum(args, "access", EXTENSION_SITE_ACCESS);
  if (access === undefined) throw new ToolArgumentError(`access must be one of ${EXTENSION_SITE_ACCESS.join(", ")}`);
  const url = optionalString(args, "url");
  if (access === "on_site" && url === undefined) throw new ToolError("invalid_url", "access on_site needs the url of the site");
  return compact({ extension, access, url });
}

function menuPoint(args: ToolArgs): EngineParams<"listExtensionMenuItems"> {
  return compact({ x: requireNumber(args, "x"), y: requireNumber(args, "y"), frameId: optionalString(args, "frameId") });
}

// run_extension_command and the menu tools get a controller bound to their tab.
export const extensionToolHandlers: Readonly<Record<string, ToolHandler>> = {
  click_extension_action: async (controller, args) => {
    const params = compact({ extension: requireString(args, "extension"), window: optionalString(args, "window") });
    return jsonResult(await extensionCall(controller, "runExtensionAction", params));
  },
  open_extension_page: async (controller, args) => {
    const extension = requireString(args, "extension");
    const params = compact({ extension, path: extensionPath(args), window: optionalBoolean(args, "window") });
    return jsonResult(await extensionCall(controller, "openExtensionPage", params));
  },
  open_extension_side_panel: async (controller, args) => {
    const params = compact({ extension: requireString(args, "extension"), window: optionalString(args, "window") });
    return jsonResult(await extensionCall(controller, "openExtensionSidePanel", params));
  },
  wait_for_extension_surface: waitForExtensionSurface,
  evaluate_extension_background: async (controller, args) => {
    const extension = requireString(args, "extension");
    const script = requireString(args, "script");
    const context = optionalEnum(args, "context", EXTENSION_BACKGROUND_CONTEXTS) ?? "worker";
    return jsonResult(await extensionCall(controller, "evaluateExtensionBackground", { extension, script, context }));
  },
  read_extension_prompts: async (controller) => jsonResult(await extensionCall(controller, "readExtensionPrompts", {})),
  answer_extension_prompt: async (controller, args) => {
    const params = { id: requireString(args, "id"), accept: requireBoolean(args, "accept") };
    return jsonResult(await extensionCall(controller, "answerExtensionPrompt", params));
  },
  set_extension_site_access: async (controller, args) => jsonResult(await extensionCall(controller, "setExtensionSiteAccess", siteAccessParams(args))),
  run_extension_command: async (controller, args) => {
    const params = { extension: requireString(args, "extension"), command: requireString(args, "command") };
    return jsonResult(await extensionCall(controller, "runExtensionCommand", params));
  },
  list_extension_menu_items: async (controller, args) => jsonResult(await extensionCall(controller, "listExtensionMenuItems", menuPoint(args))),
  run_extension_menu_item: async (controller, args) => {
    const params = { ...menuPoint(args), extension: requireString(args, "extension"), item: requireString(args, "item") };
    return jsonResult(await extensionCall(controller, "runExtensionMenuItem", params));
  },
};
